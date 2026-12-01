// Ciclo de vida do cadastro do aluno (H7c; FUN-03, CONF-09, decisão 4 do Alan).
//
// A escola guarda o histórico mesmo de quem saiu: o aluno é desligado primeiro (situação
// Inativo, Transferido, Evadido ou Concluído, pelo bulk-status, com quando, quem e por
// quê) e o cadastro encerrado aparece em Cadastros encerrados (/encerrados), onde o
// administrador decide caso a caso. Nada aqui roda sozinho: não existe tarefa por prazo.
//
// Dois modos, os dois só para cadastro encerrado e só pelo administrador:
// - 'anonymize' (POST /api/admin/students/anonymize): o aluno vira um pseudônimo
//   (e-mail 'anonimizado-<ref>@anonimizado.invalid', nome 'Aluno anonimizado <REF>',
//   situação 'Anonimizado', anonymizedRef/At/By). Ficam, com o pseudônimo, as notas, a
//   presença (sem justificativa escrita, arquivo, IP nem observação) e os certificados,
//   e a auditoria sem os dados pessoais. Sai o resto, como no apagar de vez. O e-mail
//   antigo fica livre para um cadastro novo. Nenhuma entrada liga o e-mail antigo ao
//   pseudônimo.
// - 'purge' (POST /api/admin/students/purge): a cascata de remoção de sempre (a que o
//   antigo delete-student fazia, que agora responde 410), com a auditoria anonimizada e
//   uma entrada student_purged sem dados pessoais. O certificado não sai (B16 / P4-S11,
//   D12): fica sem nome nem e-mail (handler 'certificates' de utils/certificates.js) e a
//   contagem dele vai em 'kept', não em 'removed'.
//
// Quem é dono de cada registro segue studentEmailOwnership (gradebook.js): todos os
// e-mails conhecidos do aluno, cada um no período em que foi dele, por campo exato
// (anonimizar ana@ não toca joana@).
//
// Teclas da prova (tabela própria, db.keystrokes): a busca (findByEmails) vem antes, e
// a remoção (deleteRows), as mudanças na memória e o db.save() são pedidos no mesmo
// trecho síncrono, então entram no mesmo ciclo de gravação, numa transação só (antes, no
// delete-student, as teclas saíam numa segunda transação depois da resposta da memória).
// Como o aluno está encerrado, a sessão dele já não vale e nenhum lote novo de teclas
// entra durante a espera.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');
const { logError } = require('./errorLog.js');
const { recordAudit } = require('./audit.js');
const {
    ANONYMIZED_STATUS,
    displayName,
    isAnonymizedStudent,
    isClosedStudentStatus,
    isMergedStudent,
    lastStatusChangeIndex,
    normalizeEmail,
    studentClassEntries,
    studentStatusSince,
} = require('./students.js');
const {
    anonymizeStudentAuditTrail,
    tidyScrubbedText,
    anonymizeStudentExamRecords,
    mergedStudentsOf,
    studentEmailOwnership,
} = require('./gradebook.js');
const { revokeStudentSession } = require('./authSessions.js');
const { newStudentId } = require('./studentIdentity.js');
const fileStore = require('./storage.js');
const studentData = require('./studentDataHandlers.js');
const { anonymizeReviewRequests } = require('./examReviewRequests.js');
const { anonymizeGradedAnswers } = require('./examScoring.js');

const ANONYMIZE_WORD = 'ANONIMIZAR';
const PURGE_WORD = 'APAGAR';
const REASON_MIN = 3;
const REASON_MAX = 500;
const ANONYMIZED_EMAIL_DOMAIN = 'anonimizado.invalid';
const ANONYMIZED_NAME_PREFIX = 'Aluno anonimizado';

// Campos do cadastro que continuam no aluno anonimizado: só o que não identifica a
// pessoa (turmas, datas e a própria marca da anonimização). Tudo o mais sai, inclusive
// campo que versões futuras criarem (data de nascimento, responsável, aceites com IP).
const KEPT_STUDENT_FIELDS = ['classes', 'studentClass', 'courseId', 'period', 'createdAt'];
// Campos pessoais que a entrega online copiava do cadastro para a nota.
const PERSONAL_SUBMISSION_FIELDS = ['studentName', 'studentMatricula', 'matricula', 'nomeSocial', 'name', 'email'];

class StudentLifecycleError extends Error {
    constructor(status, message, { code, field } = {}) {
        super(message);
        this.status = status;
        this.code = code;
        this.field = field;
    }
}

function lifecycleBody(err) {
    const body = { success: false, error: err.message };
    if (err.code) body.code = err.code;
    if (err.field) body.field = err.field;
    return body;
}

// Confere o pedido de anonimizar ou apagar: e-mail, palavra digitada e motivo.
// Devolve { email, reason } ou lança StudentLifecycleError (400).
function validateLifecycleRequest(body, word) {
    const input = body && typeof body === 'object' ? body : {};
    if (typeof input.email !== 'string' || !input.email.trim()) {
        throw new StudentLifecycleError(400, 'Informe o e-mail do aluno.', { field: 'email' });
    }
    if (typeof input.confirm !== 'string' || input.confirm.trim().toUpperCase() !== word) {
        throw new StudentLifecycleError(400, `Digite ${word} para confirmar.`, { code: 'confirm_required', field: 'confirm' });
    }
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
        throw new StudentLifecycleError(400, `Informe o motivo (de ${REASON_MIN} a ${REASON_MAX} caracteres).`, { code: 'reason_required', field: 'reason' });
    }
    return { email: normalizeEmail(input.email), reason };
}

function findStudent(memory, email) {
    return (memory.students || []).find(student => student && normalizeEmail(student.email) === email) || null;
}

// O cadastro pode passar por este modo? (404, 409 se não está encerrado, ou 409 se já
// está anonimizado, no anonimizar.)
function assertEligible(student, mode) {
    if (!student) throw new StudentLifecycleError(404, 'Aluno não encontrado.', { code: 'student_not_found' });
    if (mode === 'anonymize' && isAnonymizedStudent(student)) {
        throw new StudentLifecycleError(409, 'Este cadastro já está anonimizado.', { code: 'already_anonymized' });
    }
    if (!isClosedStudentStatus(student.status) && !isAnonymizedStudent(student)) {
        throw new StudentLifecycleError(409, 'Desligue o aluno antes (situação Inativo, Transferido, Evadido ou Concluído). Só cadastro encerrado pode ser anonimizado ou apagado.', { code: 'student_not_closed' });
    }
}

function pseudonymNameFromRef(ref) {
    return `${ANONYMIZED_NAME_PREFIX} ${String(ref).slice(0, 6).toUpperCase()}`;
}

function newPseudonym(memory) {
    for (;;) {
        const ref = crypto.randomBytes(6).toString('hex');
        const email = `anonimizado-${ref}@${ANONYMIZED_EMAIL_DOMAIN}`;
        if (!findStudent(memory, email)) {
            return { ref, email, name: pseudonymNameFromRef(ref) };
        }
    }
}

// O nome do pseudônimo a partir do e-mail dele ('Aluno anonimizado <REF>'), para o registro
// que ficou com o e-mail do pseudônimo sem o cadastro ao lado (ex.: backup de antes da
// anonimização restaurado: o cadastro volta com o e-mail original e a conversa não).
// Outro e-mail: ''.
function pseudonymNameFromEmail(email) {
    const match = /^anonimizado-([0-9a-f]{6,})@(.+)$/.exec(normalizeEmail(email));
    return match && match[2] === ANONYMIZED_EMAIL_DOMAIN ? pseudonymNameFromRef(match[1]) : '';
}

function actorEmail(actor) {
    return normalizeEmail(actor && typeof actor === 'object' ? actor.email : actor) || 'admin';
}

function escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Letras que o nome pode ter com ou sem acento (foldAccents do scrubReason).
const ACCENT_CLASSES = Object.freeze({ a: 'aàáâãäå', e: 'eèéêë', i: 'iìíîï', o: 'oòóôõö', u: 'uùúûü', c: 'cç', n: 'nñ', y: 'yýÿ' });

// Padrão do nome que casa com e sem acento ("Jose" acha "José" e o contrário), com espaço
// variável entre as partes e acento decomposto (NFD) no texto.
function accentInsensitivePattern(value) {
    const base = String(value).normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').toLowerCase();
    return Array.from(base).map(ch => {
        if (ch === ' ') return '\\s+';
        if (ACCENT_CLASSES[ch]) return `[${ACCENT_CLASSES[ch]}]\\p{M}*`;
        return /\p{L}/u.test(ch) ? `${escapeRegExp(ch)}\\p{M}*` : escapeRegExp(ch);
    }).join('');
}

// Tira do texto livre o e-mail, o nome e a matrícula do aluno (palavra inteira, sem
// diferenciar maiúscula), no lugar do nome fica `replacement`. foldAccents: o nome casa
// também escrito com outro acento ou sem acento (mensagens digitadas à mão). Texto sem
// nenhum termo volta como veio: a arrumação de espaços e parênteses vazios só vale para o
// que a troca deixou (a mensagem do professor que não cita o aluno não muda de forma).
// Bordas: o e-mail só casa inteiro (não dentro de outro e-mail, como "x.ana@escola" para
// "ana@escola"); o nome e a matrícula casam também colados a pontuação: "-Bruno" (item de
// lista), "@Ana", "...Ana", "Nota_Ana_final", "mat.MAT-a1" (J2, pendência do C13: antes,
// '-', '.', '_' e '@' antes do termo o deixavam no texto). A arrumação (parênteses vazios,
// espaço sobrando, "da" antes do substituto) só mexe em volta do que foi trocado: o resto
// da mensagem fica como o professor escreveu (recuo, espaços duplos).
const SCRUB_OPEN = '\u0001';
const SCRUB_CLOSE = '\u0002';
function scrubReason(text, { emails = [], names = [], matriculas = [], replacement = 'aluno', foldAccents = false } = {}) {
    const original = String(text || '');
    if (original.includes(SCRUB_OPEN) || original.includes(SCRUB_CLOSE)) return legacyScrubReason(original, { emails, names, matriculas, replacement, foldAccents });
    let out = original;
    const mark = to => `${SCRUB_OPEN}${to}${SCRUB_CLOSE}`;
    const strict = (value, to) => {
        out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}@._-])${escapeRegExp(value)}(?=$|[^\\p{L}\\p{N}@_-]|\\.(?![\\p{L}\\p{N}]))`, 'giu'), `$1${mark(to)}`);
    };
    const loose = (to, pattern) => {
        out = out.replace(new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}])${pattern}(?=$|[^\\p{L}\\p{M}\\p{N}])`, 'giu'), `$1${mark(to)}`);
    };
    emails.filter(Boolean).forEach(email => strict(email, replacement));
    names.map(name => String(name || '').trim()).filter(name => name.length >= 3)
        .sort((a, b) => b.length - a.length)
        .forEach(name => loose(replacement, foldAccents ? accentInsensitivePattern(name) : escapeRegExp(name)));
    matriculas.map(value => String(value || '').trim()).filter(value => value.length >= 3).forEach(value => loose('', escapeRegExp(value)));
    if (out === original) return original;
    return tidyAroundScrubbed(out, replacement, original);
}

// A arrumação de tidyScrubbedText, só em volta das trocas marcadas.
const CONTRACTIONS = { da: 'de', do: 'de', das: 'de', dos: 'de', na: 'em', no: 'em', nas: 'em', nos: 'em', pela: 'por', pelo: 'por', pelas: 'por', pelos: 'por' };
function tidyAroundScrubbed(marked, replacement, original) {
    const O = SCRUB_OPEN;
    const C = SCRUB_CLOSE;
    let out = marked;
    if (String(replacement || '').trim()) {
        out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}])(da|do|das|dos|na|no|nas|nos|pela|pelo|pelas|pelos)[ \\t]+(?=${O})`, 'giu'), (match, before, word) => {
            const target = CONTRACTIONS[word.toLowerCase()];
            const cased = word[0] === word[0].toUpperCase() ? target[0].toUpperCase() + target.slice(1) : target;
            return `${before}${cased} `;
        });
    }
    out = out
        // Parênteses ou colchetes que ficaram vazios com a troca.
        .replace(new RegExp(`\\([ \\t]*${O}${C}[ \\t]*\\)|\\[[ \\t]*${O}${C}[ \\t]*\\]`, 'g'), `${O}${C}`)
        // Espaço dos dois lados do que saiu (matrícula): fica um.
        .replace(new RegExp(`[ \\t]+${O}${C}[ \\t]+`, 'g'), ' ')
        // Espaço antes do que saiu e pontuação depois: some o espaço.
        .replace(new RegExp(`[ \\t]+${O}${C}(?=[,.;:!?)\\]])`, 'g'), '')
        // Espaços repetidos colados à troca.
        .replace(new RegExp(`[ \\t]{2,}(?=${O})`, 'g'), ' ')
        .replace(new RegExp(`(${C})[ \\t]{2,}`, 'g'), '$1 ')
        .replace(new RegExp(`${O}|${C}`, 'g'), '');
    // A troca no começo ou no fim não deixa espaço sobrando ali.
    if (!/^\s/.test(original)) out = out.replace(/^[ \t]+/, '');
    if (!/\s$/.test(original)) out = out.replace(/[ \t]+$/, '');
    return out;
}

// Texto que já traz os caracteres de controle usados como marca (nunca digitados): a troca
// de antes, com a arrumação do texto inteiro.
function legacyScrubReason(original, { emails, names, matriculas, replacement, foldAccents }) {
    let out = original;
    const edge = (to, pattern) => {
        out = out.replace(new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}])${pattern}(?=$|[^\\p{L}\\p{M}\\p{N}])`, 'giu'), `$1${to}`);
    };
    emails.filter(Boolean).forEach(email => edge(replacement, escapeRegExp(email)));
    names.map(name => String(name || '').trim()).filter(name => name.length >= 3)
        .sort((a, b) => b.length - a.length)
        .forEach(name => edge(replacement, foldAccents ? accentInsensitivePattern(name) : escapeRegExp(name)));
    matriculas.map(value => String(value || '').trim()).filter(value => value.length >= 3).forEach(value => edge('', escapeRegExp(value)));
    return out === original ? original : tidyScrubbedText(out, [replacement]);
}

function countBy(list, predicate) {
    return (Array.isArray(list) ? list : []).reduce((sum, item) => sum + (predicate(item) ? 1 : 0), 0);
}

// Cadastro do aluno anonimizado: só o que não identifica a pessoa.
// A data do desligamento (closedSince) e quem desligou ficam: Cadastros encerrados e a
// chamada de datas antigas continuam contando a partir dela. Sem data conhecida (aluno
// desligado antes da atualização, sem a mudança na auditoria), fica sem data: a chamada
// não passa a mostrar o anonimizado nas datas anteriores à anonimização. O motivo do
// desligamento sai (texto livre, pode citar a pessoa).
function anonymizedStudentRecord(student, pseudonym, { actor, at, closedSince }) {
    const record = {};
    KEPT_STUDENT_FIELDS.forEach(field => {
        if (student[field] !== undefined) record[field] = student[field];
    });
    return {
        ...record,
        name: pseudonym.name,
        nomeSocial: '',
        email: pseudonym.email,
        matricula: '',
        phone: '',
        guardianPhone: '',
        guardian: null,
        accessibility: null,
        unidade: '',
        status: ANONYMIZED_STATUS,
        password: '',
        statusChangedAt: closedSince || null,
        statusChangedBy: closedSince ? (student.statusChangedBy || '') : '',
        statusReason: '',
        anonymizedRef: pseudonym.ref,
        anonymizedAt: at,
        anonymizedBy: actor,
        updatedAt: at,
    };
}

// Pasta de documentos do aluno (alunos/<matrícula> - <nome>: atestados e documentos) para a
// lixeira de arquivos. Quando a pasta é dividida com um homônimo sem matrícula, só vão os
// arquivos ligados à presença deste aluno (files).
// asName (anonimizar): a lixeira mostra e guarda o item com o nome da pasta do pseudônimo,
// nunca com a matrícula e o nome de antes. Antes de ir para a lixeira, a pasta (ou os
// arquivos dele, na pasta dividida) passa para alunos/<pseudônimo>, e a entrada da lixeira
// (nome, origem e o nome guardado em disco) só tem o pseudônimo. Restaurar devolve a
// pasta com esse nome, sem ligação com a pessoa. No apagar de vez fica como sempre foi
// (a tela avisa que a pasta vai para a lixeira).
function moveStudentFolderToTrash(memory, student, files, { deletedBy, asName } = {}) {
    try {
        const folder = fileStore.studentFolderName(student);
        const dir = path.join(fileStore.ALUNOS_DIR, folder);
        const shared = (memory.students || []).some(other => other !== student && fileStore.studentFolderName(other).toLowerCase() === folder.toLowerCase());
        const base = path.resolve(dir);
        const targets = shared
            ? [...new Set(files)].filter(rel => fileStore.isInsideStudents(rel)).map(rel => path.resolve(fileStore.absFromData(rel)))
                .filter(target => target.startsWith(base + path.sep) && fs.existsSync(target))
            : [];
        if (!asName) {
            if (!shared) { if (fs.existsSync(dir)) fileStore.moveDirToTrash(dir, { deletedBy }); return; }
            targets.forEach(target => fileStore.moveToTrash(target, { deletedBy }));
            return;
        }
        if (shared ? !targets.length : !fs.existsSync(dir)) return;
        const neutral = freeStudentDir(asName);
        // Os arquivos ganham nome neutro (arquivo-1.pdf...) depois de chegar à pasta nova
        // (decisões §12, sobra do H7c): "atestado-natalia.pdf" identificava a pessoa.
        if (!shared) fs.renameSync(dir, neutral);
        else {
            targets.forEach(target => {
                const dest = path.join(neutral, path.relative(base, target));
                try {
                    fs.mkdirSync(path.dirname(dest), { recursive: true });
                    fs.renameSync(target, dest);
                } catch (e) { /* segue com os outros: o que não mudou de pasta fica onde estava */ }
            });
        }
        if (fs.existsSync(neutral)) {
            neutralizeFileNames(neutral);
            fileStore.moveDirToTrash(neutral, { deletedBy });
        }
    } catch (e) { /* a pasta é só cópia de documento: falha aqui não desfaz o resto */ }
}

// Renomeia os arquivos da pasta (e das subpastas, que ficam com o nome que têm) para
// arquivo-1.<ext>, arquivo-2.<ext>... na ordem do nome, mantendo a extensão. Falha num
// arquivo não para os outros.
function neutralizeFileNames(dir) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    entries.filter(entry => entry.isDirectory()).forEach(entry => neutralizeFileNames(path.join(dir, entry.name)));
    const files = entries.filter(entry => entry.isFile()).map(entry => entry.name).sort((a, b) => a.localeCompare(b));
    const taken = new Set(files.map(name => name.toLowerCase()));
    let counter = 0;
    files.forEach(name => {
        const ext = path.extname(name).replace(/[^A-Za-z0-9.]/g, '').toLowerCase();
        if (/^arquivo-\d+$/.test(path.basename(name, path.extname(name))) && path.extname(name) === ext) return;
        let next;
        do { counter += 1; next = `arquivo-${counter}${ext}`; } while (taken.has(next.toLowerCase()));
        try {
            fs.renameSync(path.join(dir, name), path.join(dir, next));
            taken.delete(name.toLowerCase());
            taken.add(next.toLowerCase());
        } catch (e) { /* segue com os outros */ }
    });
}

// alunos/<nome> que ainda não existe (o pseudônimo é único; o sufixo é só uma garantia).
function freeStudentDir(name) {
    const clean = fileStore.safeName(name) || 'aluno anonimizado';
    let target = path.join(fileStore.ALUNOS_DIR, clean);
    for (let i = 2; fs.existsSync(target); i++) target = path.join(fileStore.ALUNOS_DIR, `${clean} (${i})`);
    return target;
}

// Presença guardada do aluno anonimizado: as aulas, a origem, a data e a justificativa
// só com o tipo e o abono. Saem o texto e o arquivo da justificativa, a observação, o IP
// e o aparelho do acesso automático.
function anonymizedAttendance(record, pseudoEmail) {
    const next = { ...record, studentEmail: pseudoEmail };
    delete next.ip;
    delete next.userAgent;
    delete next.observacao;
    if (next.justificativa && typeof next.justificativa === 'object') {
        next.justificativa = { tipo: next.justificativa.tipo || '', abonado: next.justificativa.abonado === true };
    }
    if (next.loginAccess && typeof next.loginAccess === 'object') {
        const access = { ...next.loginAccess };
        delete access.ip;
        next.loginAccess = access;
    }
    return next;
}

// Texto livre do professor na entrega (fase 3, P3-S4a): o motivo da anulação por cola e
// do desfazer (integrity, com as anteriores), os comentários e motivos da correção
// (correcao) e o motivo das mudanças de nota (scoreHistory) podem citar o aluno ("a Ana
// colou"): o nome, o e-mail e a matrícula dele saem (scrub), o resto fica.
function scrubSubmissionTexts(next, scrub) {
    const text = value => (typeof value === 'string' && value ? scrub(value) : value);
    const scrubIntegrity = integrity => {
        if (!integrity || typeof integrity !== 'object' || Array.isArray(integrity)) return integrity;
        const out = { ...integrity, motivo: text(integrity.motivo) };
        if (integrity.motivoDesfeita !== undefined) out.motivoDesfeita = text(integrity.motivoDesfeita);
        if (Array.isArray(integrity.anteriores)) out.anteriores = integrity.anteriores.map(scrubIntegrity);
        if (out.motivo === undefined) delete out.motivo;
        return out;
    };
    if (next.integrity) next.integrity = scrubIntegrity(next.integrity);
    const correcao = next.correcao;
    if (correcao && typeof correcao === 'object' && !Array.isArray(correcao)) {
        const itens = correcao.itens && typeof correcao.itens === 'object' && !Array.isArray(correcao.itens)
            ? Object.fromEntries(Object.entries(correcao.itens).map(([number, item]) => {
                if (!item || typeof item !== 'object') return [number, item];
                const out = { ...item };
                if (typeof item.comentario === 'string') out.comentario = text(item.comentario);
                if (typeof item.motivo === 'string') out.motivo = text(item.motivo);
                return [number, out];
            }))
            : correcao.itens;
        next.correcao = { ...correcao, itens, ...(typeof correcao.comentarioGeral === 'string' ? { comentarioGeral: text(correcao.comentarioGeral) } : {}) };
        if (itens === undefined) delete next.correcao.itens;
    }
    if (Array.isArray(next.scoreHistory)) {
        next.scoreHistory = next.scoreHistory.map(entry => (entry && typeof entry === 'object' && typeof entry.reason === 'string' ? { ...entry, reason: text(entry.reason) } : entry));
    }
    return next;
}

// Entrega/nota do aluno anonimizado: prova, nota, acertos e respostas ficam; o cadastro
// que a entrega online copiava (telefone, matrícula, responsável...) sai. scrub tira o
// nome, o e-mail e a matrícula do texto livre do professor (scrubSubmissionTexts).
function anonymizedSubmission(submission, pseudonym, scrub = null) {
    const student = submission.student && typeof submission.student === 'object' ? submission.student : {};
    const next = { ...submission };
    PERSONAL_SUBMISSION_FIELDS.forEach(field => { delete next[field]; });
    if (scrub) scrubSubmissionTexts(next, scrub);
    // Pedidos de revisão da nota (P3-S5 / A19; contrato C7 do P3): o texto do pedido é do
    // aluno e sai; a resposta do professor fica sem o nome, o e-mail e a matrícula dele.
    if (Array.isArray(next.pedidosRevisao)) next.pedidosRevisao = anonymizeReviewRequests(next.pedidosRevisao, scrub);
    // Respostas escritas na prova (resposta curta e dissertativa; mesmo contrato C7): o
    // texto do aluno sai, os pontos e a correção ficam.
    if (Array.isArray(next.gradedAnswers)) next.gradedAnswers = anonymizeGradedAnswers(next.gradedAnswers);
    if (next.studentEmail !== undefined) next.studentEmail = pseudonym.email;
    next.student = {
        name: pseudonym.name,
        email: pseudonym.email,
        studentClass: student.studentClass || '',
        courseId: student.courseId || null,
    };
    if (student.period) next.student.period = student.period;
    return next;
}

// Contagens para a tela e para a entrada da auditoria (sem dado pessoal). Depois das de
// hoje, as das coleções novas (handlers com count de studentDataHandlers.js).
function recordCounts(memory, owned, aluno) {
    return {
        submissions: countBy(memory.submissions, item => item && item.student && owned(item, item.student.email)),
        attendance: countBy(memory.attendance, item => item && owned(item, item.studentEmail)),
        certificates: countBy(memory.certificates, item => item && owned(item, item.studentEmail)),
        ...(aluno ? studentData.countStudentData(memory, aluno) : {}),
    };
}

// Coleções que o apagar de vez não tira (só tira o dado pessoal delas): os certificados
// (B16 / P4-S11, D12). As contagens delas vão para 'kept'; o resto continua em 'removed'.
const KEPT_ON_PURGE = Object.freeze(['certificates']);
function splitPurgeCounts(counts) {
    const removed = {};
    const kept = {};
    Object.keys(counts).forEach(key => {
        if (KEPT_ON_PURGE.includes(key)) kept[key] = counts[key];
        else removed[key] = counts[key];
    });
    return { removed, kept };
}

// Cópia profunda da memória (só as coleções, sem funções) e a volta para ela: as chaves
// que mudaram recebem a cópia de antes, as que não existiam saem e as que não mudaram
// ficam como estão (mesmo objeto). A mesclagem de cadastros (utils/studentMerge.js, C22)
// usa as mesmas.
function snapshotMemory(memory) {
    return structuredClone(Object.fromEntries(Object.entries(memory).filter(([, value]) => typeof value !== 'function')));
}

function restoreMemory(memory, before) {
    Object.keys(memory).forEach(key => {
        if (typeof memory[key] === 'function') return;
        if (!Object.prototype.hasOwnProperty.call(before, key)) delete memory[key];
    });
    Object.keys(before).forEach(key => {
        if (!isDeepStrictEqual(memory[key], before[key])) memory[key] = before[key];
    });
}

// Cascata única (os dois modos). Síncrona: chamada já com as teclas encontradas.
function applyCascade(db, { mode, student, ownership, keystrokeRows, actor, reason, req, at, closedSince }) {
    const memory = db.memory;
    const { emails, owns } = ownership;
    const anonymize = mode === 'anonymize';
    const atIso = new Date(at).toISOString();
    // Registro do aluno: e-mail dele na data do registro (sem data: o e-mail atual).
    // Nos campos que a troca de e-mail renomeia ('renamed'), o e-mail atual é sempre
    // dele, mesmo em registro com data da época em que o e-mail era de outro aluno.
    const ownedRecord = (item, value, kind = 'renamed') => !!item && owns(value, item, kind);
    // O aluno para os handlers das coleções novas (cadastro como estava antes do passo).
    const aluno = studentData.studentContextFrom(student, ownership);
    const counts = recordCounts(memory, (item, value) => ownedRecord(item, value), aluno);
    // No apagar de vez, os certificados ficam (sem dado pessoal): saem de 'removed' e vão
    // para 'kept' na resposta e na auditoria (B16).
    const purgeCounts = splitPurgeCounts(counts);
    // Cópia da memória antes do passo, para voltar atrás se um handler falhar (só quando
    // há handler; sem handler, o passo é o de antes).
    const before = studentData.hasStudentDataHandlers(anonymize ? 'anonymize' : 'purge') ? snapshotMemory(memory) : null;
    const pseudonym = anonymize ? newPseudonym(memory) : null;
    const replacement = anonymize ? pseudonym.email : '';
    // Cadastros mesclados neste (C22 / P4-S4): o duplicado que saiu da mesclagem é a
    // mesma pessoa. Os registros com o e-mail dele já entram pela posse dos e-mails
    // (studentEmailOwnership junta os mesclados); o cadastro dele é anonimizado junto
    // (com pseudônimo próprio, porque o e-mail é a chave do cadastro) ou sai junto, e o
    // nome e a matrícula dele também saem dos textos.
    const mergedRecords = mergedStudentsOf((memory.students || []).filter(Boolean), student);
    const personNames = [student.name, student.nomeSocial, ...mergedRecords.flatMap(item => [item.name, item.nomeSocial])];
    const personMatriculas = [student.matricula, ...mergedRecords.map(item => item.matricula)];
    // O motivo digitado pode citar o aluno ("pedido da Ana Souza"): o nome, o e-mail e a
    // matrícula saem dele antes de ir para a auditoria.
    const cleanReason = scrubReason(reason, {
        emails,
        names: personNames,
        matriculas: personMatriculas,
        replacement: anonymize ? pseudonym.name : 'aluno',
    });

    const studentFiles = (memory.attendance || [])
        .filter(item => ownedRecord(item, item.studentEmail))
        .map(item => item.justificativa && item.justificativa.arquivo)
        .filter(Boolean);

    // Cadastro: anonimizado no lugar (mesma posição) ou fora da lista.
    const index = (memory.students || []).indexOf(student);
    if (anonymize) memory.students[index] = anonymizedStudentRecord(student, pseudonym, { actor, at, closedSince });
    else memory.students = memory.students.filter(item => item !== student);
    // Os mesclados nele (ver acima): anonimizados no lugar, continuando marcados como
    // mesclados (não voltam a ser editados nem reativados), ou fora da lista.
    // O cadastro anonimizado não leva o id de antes (o boot dá um novo, ensureStudentIds).
    // Com mesclados, o anonimizado e os mesclados ganham id novo já, e o mergedInto dos
    // mesclados aponta para o id novo (também em cadeia): o elo entre os anonimizados
    // continua, e apagar de vez o anonimizado depois leva junto os mesclados nele (C22,
    // rodada 3: o mergedInto ficava apontando para um id que não existia mais).
    const mergedReplacements = new Map();
    if (mergedRecords.length) {
        if (anonymize) {
            const taken = new Set((memory.students || []).map(item => item && item.id).filter(Boolean));
            const freshId = () => {
                const id = newStudentId(taken);
                taken.add(id);
                return id;
            };
            const renewed = new Map();
            const anonymizedSelf = memory.students[index];
            anonymizedSelf.id = freshId();
            if (student.id) renewed.set(student.id, anonymizedSelf.id);
            mergedRecords.forEach(item => {
                const position = memory.students.indexOf(item);
                if (position < 0) return;
                const record = {
                    ...anonymizedStudentRecord(item, newPseudonym(memory), { actor, at, closedSince: item.statusChangedAt || null }),
                    id: freshId(),
                    mergedInto: item.mergedInto,
                    mergedAt: item.mergedAt || null,
                };
                if (item.id) renewed.set(item.id, record.id);
                memory.students[position] = record;
                mergedReplacements.set(item, record);
            });
            mergedReplacements.forEach(record => {
                if (renewed.has(record.mergedInto)) record.mergedInto = renewed.get(record.mergedInto);
            });
        } else {
            memory.students = memory.students.filter(item => !mergedRecords.includes(item));
        }
    }

    // Notas: com o pseudônimo, ou fora.
    if (anonymize) {
        const scrubText = text => scrubReason(text, {
            emails,
            names: personNames,
            matriculas: personMatriculas,
            replacement: pseudonym.name,
        });
        memory.submissions = (memory.submissions || []).map(item => (item && item.student && ownedRecord(item, item.student.email) ? anonymizedSubmission(item, pseudonym, scrubText) : item));
    } else {
        memory.submissions = (memory.submissions || []).filter(item => !(item && item.student && ownedRecord(item, item.student.email)));
    }

    emails.forEach(known => {
        if (!owns(known, null, 'renamed')) return;
        ['progress', 'notes', 'annotations'].forEach(collection => {
            if (memory[collection]) delete memory[collection][known];
        });
        // A sessão sai pelo authSessions (e da tabela auth_sessions na gravação).
        revokeStudentSession(memory, known);
    });

    // O log de auditoria é mantido como histórico, mas sem ligação com a pessoa: as
    // entradas perdem o e-mail, o nome e a matrícula e as cópias das notas na lixeira
    // ficam só com prova e nota. No anonimizar, as entradas do aluno ficam com o
    // pseudônimo (a ficha do aluno anonimizado mostra a trilha dele).
    anonymizeStudentAuditTrail(memory, {
        emails,
        owns,
        names: personNames,
        matriculas: personMatriculas,
        replacementEmail: replacement,
        replacementName: anonymize ? pseudonym.name : undefined,
    }, { at: atIso });
    // Contestações de questão (com o texto livre do aluno), tempo extra e versão da prova.
    anonymizeStudentExamRecords(memory, { emails, owns }, { at: atIso });
    // Decisão do encerramento da aplicação (tentativas descartadas): o e-mail sai ou vira
    // o pseudônimo.
    (memory.examApplications || []).forEach(application => {
        if (!application) return;
        [application.finishResolution, ...(Array.isArray(application.previousFinishResolutions) ? application.previousFinishResolutions : [])]
            .forEach(resolution => (resolution && Array.isArray(resolution.discardedAttempts) ? resolution.discardedAttempts : []).forEach(item => {
                if (item && owns(item.studentEmail, null, 'renamed')) item.studentEmail = replacement;
            }));
    });

    // Presença: fica com o pseudônimo no anonimizar. O resto indexado pelo e-mail (acessos
    // aos módulos, observações, logs de prova e de login) sai nos dois. Login de professor
    // com o mesmo e-mail fica. O log de login não é renomeado na troca de e-mail: vale o
    // dono do e-mail na data. Os certificados nunca saem (B16 / P4-S11, D12): o handler
    // 'certificates' (utils/certificates.js) põe o pseudônimo no anonimizar e, no apagar de
    // vez, deixa o registro sem dado pessoal, para o código impresso continuar conferível.
    const loginKind = item => (item.role && item.role !== 'student' ? 'anyone' : 'student');
    if (anonymize) {
        memory.attendance = (memory.attendance || []).map(item => (ownedRecord(item, item && item.studentEmail) ? anonymizedAttendance(item, pseudonym.email) : item));
    }
    const removed = anonymize
        ? ['moduleAccess', 'pedagogicalObservations', 'proctoringLogs', 'loginLogs']
        : ['attendance', 'moduleAccess', 'pedagogicalObservations', 'proctoringLogs', 'loginLogs'];
    removed.forEach(collection => {
        if (!Array.isArray(memory[collection])) return;
        memory[collection] = memory[collection].filter(item => !(item && ownedRecord(item, item.studentEmail || item.email,
            collection === 'loginLogs' ? loginKind(item) : 'renamed')));
    });

    // Fórum: as respostas dele saem; a dúvida dele sai inteira, a não ser que outra
    // pessoa tenha respondido: aí fica sem nome, e-mail e texto, com as respostas dos
    // outros. No histórico da dúvida fica "aluno excluído".
    const replyKind = item => (item && (item.authorRole === 'Aluno' || item.role === 'Aluno') ? 'student' : 'anyone');
    if (Array.isArray(memory.forum)) {
        memory.forum.forEach(comment => {
            if (!comment) return;
            if (Array.isArray(comment.replies)) comment.replies = comment.replies.filter(reply => !(reply && ownedRecord(reply, reply.authorEmail, replyKind(reply))));
            (Array.isArray(comment.events) ? comment.events : []).forEach(event => {
                if (event && ownedRecord({ at: event.at }, event.by, replyKind(event))) { event.by = 'aluno excluído'; event.byName = 'Aluno excluído'; }
            });
            if (comment.deletedBy && ownedRecord(comment, comment.deletedBy, 'anyone')) comment.deletedBy = 'aluno excluído';
        });
        memory.forum = memory.forum.filter(comment => {
            if (!comment || !ownedRecord(comment, comment.studentEmail)) return true;
            if (!(comment.replies || []).length) return false;
            comment.studentEmail = '';
            comment.studentName = 'Aluno excluído';
            comment.text = 'Texto removido (aluno excluído).';
            comment.studentAnonymized = true;
            comment.anonymizedAt = atIso;
            return true;
        });
    }
    // Mensagens da prova e avisos só para ele saem; nos outros, sai das listas de leitura.
    if (Array.isArray(memory.broadcastMessages)) {
        memory.broadcastMessages = memory.broadcastMessages.filter(message => !(message && ownedRecord(message, message.targetEmail)));
        memory.broadcastMessages.forEach(message => {
            ['acknowledgedBy', 'deletedFor'].forEach(field => {
                if (message && Array.isArray(message[field])) message[field] = message[field].filter(value => !owns(value, null, 'renamed'));
            });
        });
    }
    if (Array.isArray(memory.announcements)) {
        memory.announcements = memory.announcements.filter(item => !(item && item.target === 'aluno' && ownedRecord(item, item.targetValue)));
        memory.announcements.forEach(item => {
            if (item && Array.isArray(item.readBy)) item.readBy = item.readBy.filter(value => !owns(value, null, 'renamed'));
        });
    }
    Object.keys(memory.studentExamState || {}).forEach(key => {
        const state = memory.studentExamState[key];
        if (state && owns(state.studentEmail, null, 'renamed')) delete memory.studentExamState[key];
    });
    (memory.classes || []).forEach(cls => {
        Object.keys((cls && cls.studentReleasedItems) || {}).forEach(key => {
            if (owns(key, null, 'renamed')) delete cls.studentReleasedItems[key];
        });
    });

    // Coleções novas da fase 3 (entregas, grupos, conversas...): cada uma pelo handler
    // dela, depois dos blocos de cima (utils/studentDataHandlers.js) e antes da pasta ir
    // para a lixeira. Handler que falha não deixa a memória pela metade: ela volta ao
    // que era antes do passo e o pedido é recusado (nada foi gravado nem movido).
    let diskEffects = [];
    if (before) {
        try {
            diskEffects = anonymize ? studentData.anonymizeStudentData(memory, aluno, pseudonym) : studentData.purgeStudentData(memory, aluno);
        } catch (error) {
            restoreMemory(memory, before);
            logError(`studentLifecycle: handler de coleção nova falhou (${mode})`, error);
            throw new StudentLifecycleError(500, anonymize
                ? 'Não foi possível anonimizar o cadastro: uma parte dos dados não pôde ser tratada. Nada foi alterado.'
                : 'Não foi possível apagar o cadastro: uma parte dos dados não pôde ser tratada. Nada foi alterado.', { code: 'student_data_handler_failed' });
        }
    }

    // Pasta do aluno vai para a lixeira de arquivos (no anonimizar, com o nome do
    // pseudônimo). Homônimo sem matrícula usa a mesma pasta (matrícula + nome): aí só os
    // arquivos ligados à presença deste aluno vão.
    moveStudentFolderToTrash(memory, student, studentFiles, {
        deletedBy: actor,
        asName: anonymize ? fileStore.studentFolderName(memory.students[index]) : undefined,
    });
    // A pasta de cada cadastro mesclado nele (os documentos de antes da mesclagem).
    mergedRecords.forEach(item => moveStudentFolderToTrash(memory, item, studentFiles, {
        deletedBy: actor,
        asName: anonymize && mergedReplacements.has(item) ? fileStore.studentFolderName(mergedReplacements.get(item)) : undefined,
    }));

    // Entrada da auditoria sem dado pessoal: no anonimizar, só o pseudônimo; no apagar,
    // nem isso (só as contagens e o motivo).
    if (anonymize) {
        recordAudit(memory, {
            req,
            actor,
            action: 'student_anonymized',
            category: 'student',
            studentEmail: pseudonym.email,
            reason: cleanReason,
            details: { ref: pseudonym.ref, kept: counts, ...(mergedRecords.length ? { mesclados: mergedRecords.length } : {}) },
        }, { timestamp: at });
    } else {
        recordAudit(memory, {
            req,
            actor,
            action: 'student_purged',
            category: 'student',
            reason: cleanReason,
            details: { removed: purgeCounts.removed, kept: purgeCounts.kept, wasAnonymized: isAnonymizedStudent(student), ...(mergedRecords.length ? { mesclados: mergedRecords.length } : {}) },
        }, { timestamp: at });
    }

    // Teclas da prova: no mesmo ciclo de gravação da memória (ver o começo do arquivo).
    const keystrokeIds = (keystrokeRows || [])
        .filter(item => ownedRecord(item, item.studentEmail))
        .map(item => item.id);
    const keystrokesDone = keystrokeIds.length ? db.keystrokes.deleteRows(keystrokeIds) : Promise.resolve({ deleted: 0 });
    // O passo deu certo (não volta mais atrás): o que os handlers pediram para a hora do
    // aceite (C10: a lista do que ainda vai ser regravado no pacote do curso excluído,
    // que a restauração do curso já respeita antes de o pacote ser regravado).
    diskEffects.forEach(effect => {
        try { effect.accepted(); } catch (error) { logError(`studentLifecycle: aceite de coleção nova falhou (${mode})`, error); }
    });
    const saved = db.save();
    const effectsDone = afterCommitEffects(db, saved, diskEffects, { mode, deletedBy: actor });
    return {
        pseudonym,
        counts: anonymize ? counts : purgeCounts.removed,
        kept: anonymize ? undefined : purgeCounts.kept,
        keystrokes: keystrokeIds.length,
        completion: Promise.all([effectsDone, keystrokesDone]),
    };
}

// O que os handlers deixaram para depois (arquivos das entregas de tarefa e do pacote de
// curso excluído para a lixeira, pacote regravado; C10): só depois de a gravação dar
// certo, uma vez. Se ela falhar, nada sai do lugar na hora (o banco no disco ainda aponta
// para os arquivos) e o pedido recebe o 503; mas a memória já está anonimizada e a
// regravação em segundo plano (ou a próxima gravação de qualquer rota) a leva ao disco:
// os efeitos rodam logo depois desse COMMIT (db.afterNextCommit). Antes, eles se perdiam,
// e a nova tentativa do administrador recebia 'já está anonimizado' com os arquivos fora
// da lixeira e o pacote do curso com os dados. Banco fechado (a memória nunca vai para o
// disco): os efeitos não rodam, e o disco continua igual ao banco. Falha num efeito não
// desfaz o passo (o registro já está sem dado pessoal e a lápide já foi gravada): fica no
// crash.log. Devolve a promessa da gravação (rejeita como ela).
function afterCommitEffects(db, saved, effects, { mode, deletedBy }) {
    if (!effects.length) return saved;
    let ran = false;
    const run = () => {
        if (ran) return;
        ran = true;
        effects.forEach(effect => {
            try {
                effect.afterSave({
                    deletedBy,
                    afterNextCommit: typeof db.afterNextCommit === 'function' ? db.afterNextCommit : null,
                    // Para o efeito gravar o que ele mesmo muda depois (C18: a linha da fila de
                    // regravação do pacote do curso excluído que deu certo sai do banco).
                    save: typeof db.save === 'function' ? options => db.save(options) : null,
                });
            } catch (error) { logError(`studentLifecycle: efeito em disco de coleção nova falhou (${mode})`, error); }
        });
    };
    return saved.then(run, error => {
        const closed = error && error.sqliteCode === 'CLOSED';
        let waiting = false;
        if (!closed && typeof db.afterNextCommit === 'function') {
            try { waiting = db.afterNextCommit(run) !== false; } catch (e) { waiting = false; }
        }
        if (!waiting) logError(`studentLifecycle: a gravação falhou e os arquivos das entregas ficaram no lugar (${mode}); o banco no disco ainda é o de antes`, error);
        throw error;
    });
}

// Anonimiza (mode 'anonymize') ou apaga de vez (mode 'purge') o cadastro encerrado.
// db: o módulo database.js (memória, teclas e gravação). Lança StudentLifecycleError
// nas recusas previstas. Devolve, depois do COMMIT, { email?, name?, counts, kept?, keystrokes }:
// no apagar de vez, counts é o que saiu e kept o que ficou sem dado pessoal (certificados).
async function runStudentLifecycle(db, { mode, email, actor, reason, req, now = Date.now } = {}) {
    if (mode !== 'anonymize' && mode !== 'purge') throw new TypeError('runStudentLifecycle: modo desconhecido.');
    const wanted = normalizeEmail(email);
    assertEligible(findStudent(db.memory, wanted), mode);
    // As teclas vêm do arquivo (assíncrono); durante a espera o cadastro pode ter mudado
    // (outra aba reativou, trocou o e-mail): tudo é conferido de novo depois.
    let ownership = studentEmailOwnership(db.memory, wanted);
    let keystrokeRows = await db.keystrokes.findByEmails(ownership.emails);
    const student = findStudent(db.memory, wanted);
    assertEligible(student, mode);
    const fresh = studentEmailOwnership(db.memory, wanted);
    if (fresh.emails.some(item => !ownership.emails.includes(item))) {
        keystrokeRows = await db.keystrokes.findByEmails(fresh.emails);
        assertEligible(findStudent(db.memory, wanted), mode);
    }
    ownership = studentEmailOwnership(db.memory, wanted);
    const current = findStudent(db.memory, wanted);
    const at = typeof now === 'function' ? now() : Number(now);
    const closedSince = studentStatusSince(current, lastStatusChangeIndex(db.memory.auditLogs));
    const result = applyCascade(db, {
        closedSince,
        mode,
        student: current,
        ownership,
        keystrokeRows,
        actor: actorEmail(actor),
        reason,
        req,
        at,
    });
    await result.completion;
    return {
        email: result.pseudonym ? result.pseudonym.email : undefined,
        name: result.pseudonym ? result.pseudonym.name : undefined,
        counts: result.counts,
        ...(result.kept ? { kept: result.kept } : {}),
        keystrokes: result.keystrokes,
        at,
    };
}

// Linhas de Cadastros encerrados: uma passada por coleção para as contagens.
// sinceOf(student) devolve a hora (ms) da mudança de situação ou null.
function closedStudentRows(memory, { sinceOf }) {
    const closed = (memory.students || []).filter(student => student && student.email && (isClosedStudentStatus(student.status) || isAnonymizedStudent(student)));
    const byEmail = new Map(closed.map(student => [normalizeEmail(student.email), { submissions: 0, attendance: 0, certificates: 0 }]));
    const bump = (email, field) => {
        const counts = byEmail.get(normalizeEmail(email));
        if (counts) counts[field] += 1;
    };
    (memory.submissions || []).forEach(item => { if (item && item.student) bump(item.student.email, 'submissions'); });
    (memory.attendance || []).forEach(item => { if (item) bump(item.studentEmail, 'attendance'); });
    (memory.certificates || []).forEach(item => { if (item) bump(item.studentEmail, 'certificates'); });
    // Contagens das coleções novas (handlers com count), por aluno encerrado, depois das
    // de hoje: com replaceCore, a do handler substitui a de hoje (como em recordCounts).
    if (studentData.hasStudentDataHandlers('count')) {
        closed.forEach(student => {
            const aluno = studentData.studentDataContext(memory, student);
            if (aluno) Object.assign(byEmail.get(normalizeEmail(student.email)), studentData.countStudentData(memory, aluno));
        });
    }
    // Mesclado em outro (C22): a tela diz em quem e não oferece Reativar.
    const byId = new Map((memory.students || []).filter(item => item && typeof item.id === 'string' && item.id).map(item => [item.id, item]));
    return closed.map(student => {
        const anonymized = isAnonymizedStudent(student);
        const mergedTarget = isMergedStudent(student) ? byId.get(student.mergedInto) || null : null;
        const merged = isMergedStudent(student) ? {
            mergedInto: student.mergedInto,
            mergedAt: Number(student.mergedAt) || null,
            mergedIntoName: mergedTarget && !anonymized && !isAnonymizedStudent(mergedTarget) ? displayName(mergedTarget) : '',
        } : {};
        return {
            ...merged,
            email: student.email,
            name: student.name || '',
            nomeSocial: anonymized ? '' : (student.nomeSocial || ''),
            matricula: anonymized ? '' : (student.matricula || ''),
            status: anonymized ? ANONYMIZED_STATUS : (student.status || ''),
            since: sinceOf(student),
            by: student.statusChangedBy || null,
            reason: student.statusReason || '',
            classes: studentClassEntries(student).map(entry => ({ name: entry.name, courseId: entry.courseId })),
            anonymizedAt: student.anonymizedAt || null,
            anonymized,
            counts: byEmail.get(normalizeEmail(student.email)),
        };
    }).sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity) || a.name.localeCompare(b.name, 'pt-BR'));
}

module.exports = {
    ANONYMIZE_WORD,
    PURGE_WORD,
    REASON_MIN,
    REASON_MAX,
    ANONYMIZED_EMAIL_DOMAIN,
    StudentLifecycleError,
    lifecycleBody,
    validateLifecycleRequest,
    runStudentLifecycle,
    closedStudentRows,
    scrubReason,
    pseudonymNameFromEmail,
    snapshotMemory,
    restoreMemory,
};
