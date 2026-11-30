// Importar notas de uma avaliação por planilha (fase 3, C21 / P4-S15: FUN-08; decisão D27
// do desenho P4). Regras puras: a rota (routes/adminGradeImport.js) lê o arquivo, confere o
// escopo e a avaliação e grava; aqui ficam o mapeamento das colunas, a leitura da nota e o
// que a importação faria com cada linha.
//
// Para que serve: a prova em papel (ou o trabalho, o seminário, a prática: as avaliações
// manuais 'man_*' do plano da turma) corrigida fora do sistema. O professor baixa a lista da
// turma (modelo com Nome, Matrícula, E-mail e Nota), preenche a coluna Nota no Excel e
// importa: cada linha com nota vira um lançamento rápido, como o "Lançar nota" faz um aluno
// por vez (POST /api/admin/submissions/create).
//
// Regras:
// - A planilha (CSV ou XLSX) é lida só por parseTabularFile (contrato C4 do P4), com o
//   limite de sempre: 2 MB e 500 linhas com dados. O mapeamento das colunas segue as regras
//   da importação de alunos (studentImport.suggestMapping/parseMapping), com os campos
//   daqui (Nome, E-mail, Matrícula e Nota).
// - Nota na escala escolhida: '0-10' (padrão, como o lançamento rápido: "7,5", "7.5", "10")
//   ou '0-100' ("75", "75%"). Gravada como no lançamento rápido, de 0 a 100 com uma casa da
//   nota de 0 a 10 (7,25 vira 7,3, com aviso). Acima do máximo é erro ("nota 11"); célula
//   vazia ou "-" deixa a linha de fora (aluno que faltou continua sem nota).
// - O aluno é achado pela matrícula ou pelo e-mail, e precisa estar matriculado na turma
//   escolhida (exatamente como o lançamento manual confere). Achado só pela matrícula, o
//   nome da planilha (quando a coluna existe e está preenchida) tem de ser do mesmo aluno
//   (sameClassmateName): matrícula digitada errado não dá a nota a outra pessoa.
// - Mesmo aluno em duas linhas: erro na segunda.
// - Quem já tem nota nesta avaliação fica como está (a linha é ignorada, com a nota que já
//   existe), a não ser com "Lançar como nova tentativa para quem já tem nota". Nenhuma nota
//   existente é mudada pela importação.
//   "Já tem nota" segue o quadro da turma (gradebook): as entregas do aluno nesta avaliação,
//   nesta turma e neste curso (registro antigo sem curso ou turma completado pelo cadastro,
//   como no quadro), em grupos de tentativas (submissionAttempts.attemptGroupKey): o do
//   lançamento manual (sem aplicação), que é o grupo onde a nota importada entra, e um por
//   aplicação da prova no sistema. A nota de cada grupo é a da regra da nota
//   (calculateAttemptResult, a única): arquivada e anulada com 'desconsiderar' não contam,
//   a nota inválida (vazia ou fora de 0 a 100) não é nota; a anulada com 'zero' conta 0 e
//   a que espera correção ainda não tem nota, e as duas seguram a linha, com a mensagem
//   dizendo o que são. Sem nada que conte, a nota entra como a tentativa seguinte do
//   grupo do lançamento manual sem pedir nada.
//   Com "nova tentativa": no grupo do lançamento manual vale a regra das tentativas da
//   avaliação (Melhor nota, por padrão), como no "Lançar nota"; a nota de uma aplicação no
//   sistema fica na coluna dela no quadro e a importada entra na coluna "lançamento
//   manual": uma não substitui a outra, e a mensagem diz isso.
// - Aluno que saiu da turma (situação Inativo, Transferido ou Evadido no cadastro) não
//   entra na lista para preencher e a linha dele fica de fora: a nota de quem saiu, se
//   for o caso, é lançada pelo "Lançar nota", um aluno por vez.
// Nada do arquivo é guardado: a rota simula e depois confirma com o sha256 e a conferência.
const crypto = require('node:crypto');
const { normalizeEmail, isValidEmail, isAnonymizedStudent, studentClassEntries } = require('./students.js');
const { matriculaKey, nameTokens, sameStudentName } = require('./studentImport.js');
const { calculateAttemptResult, integrityDecision } = require('./submissionAttempts.js');

const SCALES = Object.freeze(['0-10', '0-100']);
const SCALE_MAX = Object.freeze({ '0-10': 10, '0-100': 100 });

// Campos que a planilha de notas pode ter, na ordem do modelo. Os sinônimos são comparados
// sem acento, sem caixa e sem pontuação (studentImport.normalizeHeader).
const FIELDS = Object.freeze([
    { id: 'name', rotulo: 'Nome', sinonimos: ['nome', 'nome completo', 'nome do aluno', 'nome da aluna', 'aluno', 'aluna', 'estudante', 'nome do estudante', 'nome social'] },
    { id: 'matricula', rotulo: 'Matrícula', sinonimos: ['matrícula', 'nº matrícula', 'número de matrícula', 'no matrícula', 'num matrícula', 'matrícula do aluno', 'ra', 'r a', 'registro acadêmico', 'código', 'cod', 'código do aluno'] },
    { id: 'email', rotulo: 'E-mail', sinonimos: ['email', 'e mail', 'correio eletrônico', 'email do aluno', 'email do estudante', 'endereço de e-mail', 'login'] },
    { id: 'nota', rotulo: 'Nota', obrigatorio: true, sinonimos: ['nota', 'notas', 'nota final', 'nota da prova', 'nota da avaliação', 'nota do trabalho', 'média', 'resultado', 'pontuação', 'pontos', 'valor'] },
]);
const TEMPLATE_HEADER = Object.freeze(FIELDS.map(field => field.rotulo));

function collapse(text) {
    return String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim();
}

// O que falta no mapeamento para importar (lista de frases; vazia = pode importar).
function mappingProblems(mapping) {
    const fields = new Set(Object.values(mapping || {}).filter(Boolean));
    const problems = [];
    if (!fields.has('nota')) problems.push('Escolha a coluna da Nota.');
    if (!fields.has('email') && !fields.has('matricula')) problems.push('Escolha a coluna da Matrícula ou a do E-mail: sem uma delas não há como achar o aluno.');
    return problems;
}

// Nota como texto em pt-BR, de 0 a 10 com uma casa ("7,5").
function gradeText(score) {
    const value = Number(score);
    if (!Number.isFinite(value)) return '';
    return (Math.round(value) / 10).toFixed(1).replace('.', ',');
}

// Célula da nota na escala escolhida. Devolve { empty: true } (sem nota), { error } ou
// { score: 0 a 100 inteiro, rounded } (rounded: a nota tinha mais casas do que a gravada).
function parseGradeCell(text, escala = '0-10') {
    const original = collapse(text);
    let raw = original.replace(/\s+/g, '');
    if (!raw || /^[-–—]+$/.test(raw)) return { empty: true };
    const max = SCALE_MAX[escala] || 10;
    if (escala === '0-100' && raw.endsWith('%')) raw = raw.slice(0, -1);
    if (!/^\d{1,4}(?:[.,]\d+)?$/.test(raw)) {
        return { error: `Nota inválida (${original.slice(0, 20)}): use um número, como ${escala === '0-100' ? '75' : '7,5'}.` };
    }
    const value = Number(raw.replace(',', '.'));
    if (!Number.isFinite(value) || value < 0) return { error: `Nota inválida (${original.slice(0, 20)}).` };
    if (value > max) {
        return {
            error: escala === '0-100'
                ? `A nota ${original.slice(0, 20)} passa de 100.`
                : `A nota ${original.slice(0, 20)} passa de 10. Se a planilha usa notas de 0 a 100, escolha a escala "0 a 100".`,
        };
    }
    const exact = escala === '0-100' ? value : value * 10;
    const score = Math.round(Number(exact.toFixed(6)));
    return { score, rounded: Math.abs(score - exact) > 1e-6 };
}

// Valores da linha pelos campos do mapeamento.
function rowValues(valores, mapping) {
    const out = {};
    Object.entries(mapping || {}).forEach(([index, field]) => {
        if (!field) return;
        out[field] = collapse(valores[Number(index)]);
    });
    return out;
}

// O aluno está matriculado na turma (nome exato e curso), como o lançamento manual confere
// (submissions/create: matrícula sem curso vale para o curso do cadastro).
function enrolledInClass(student, cls) {
    if (!student || !cls) return false;
    const courseId = String(cls.courseId || '');
    return studentClassEntries(student).some(entry => entry.name === cls.name && (!entry.courseId || !courseId || entry.courseId === courseId));
}

// Índices do cadastro: e-mail -> aluno e matrícula -> alunos (sem os anonimizados).
function studentIndexes(students) {
    const byEmail = new Map();
    const byMatricula = new Map();
    (Array.isArray(students) ? students : []).forEach(student => {
        if (!student || typeof student !== 'object') return;
        const email = normalizeEmail(student.email);
        if (email && !byEmail.has(email)) byEmail.set(email, student);
        if (isAnonymizedStudent(student)) return;
        const key = matriculaKey(student.matricula);
        if (!key) return;
        if (!byMatricula.has(key)) byMatricula.set(key, []);
        byMatricula.get(key).push(student);
    });
    return { byEmail, byMatricula };
}

function displayName(student) {
    return collapse((student && (student.nomeSocial || student.name)) || '');
}

// O nome da planilha é do aluno achado na turma? As regras da importação de alunos
// (sameStudentName: as mesmas palavras, ou o mesmo primeiro nome com duas palavras em
// comum) e, porque a lista da chamada costuma trazer só o primeiro nome, uma palavra só
// igual ao primeiro nome civil ou social ('Dora' para Dora Sem Email). Matrícula digitada
// errado dá outro aluno da turma, e o nome de outro aluno não confirma.
function sameClassmateName(sheetName, student) {
    if (sameStudentName(sheetName, student)) return true;
    const sheet = nameTokens(sheetName);
    if (sheet.length !== 1 || !student) return false;
    return [student.name, student.nomeSocial].some(candidate => nameTokens(candidate)[0] === sheet[0]);
}

const POLICY_LABELS = { highest: 'Melhor nota', latest: 'Última tentativa', average: 'Média das consideradas', selected: 'Tentativa escolhida' };

// Situações do cadastro de quem saiu da turma: não entra na lista para preencher e não
// recebe nota pela planilha. 'Concluído' (terminou o curso) e 'Bloqueado' continuam.
const LEFT_CLASS_STATUSES = Object.freeze(['Inativo', 'Transferido', 'Evadido']);
function foldText(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}
const LEFT_CLASS_KEYS = new Set(LEFT_CLASS_STATUSES.map(foldText));
function hasLeftClass(student) {
    return !!student && LEFT_CLASS_KEYS.has(foldText(student.status));
}

// O que o aluno já tem num grupo de tentativas, pela regra da nota (calculateAttemptResult
// com todas as entregas do grupo: ela mesma deixa de fora a arquivada e a anulada com
// 'desconsiderar'). Devolve null sem entrega, ou { conta, nota (0 a 100 ou null), texto,
// policy }: conta diz se o grupo segura a linha (tem nota ou espera correção); texto
// completa "Já tem ..." ("nota 8,5", "nota 0,0 (tentativa anulada por integridade, conta
// zero)", "entrega aguardando correção (ainda sem nota)").
function existingResult(attempts) {
    if (!attempts.length) return null;
    const group = calculateAttemptResult(attempts);
    const policy = group.policy || 'highest';
    if (group.score === null || group.score === undefined) {
        return group.aguardandoCorrecao
            ? { conta: true, nota: null, policy, texto: 'entrega aguardando correção (ainda sem nota)' }
            : { conta: false, nota: null, policy, texto: '' };
    }
    const contributing = attempts.filter(item => group.contributingIds.includes(String(item.id)));
    const zeroed = contributing.length > 0 && contributing.every(item => integrityDecision(item) === 'zero');
    const unpublished = contributing.length > 0 && contributing.every(item => item.gradePublished !== true);
    const notes = [];
    if (zeroed) notes.push('tentativa anulada por integridade, conta zero');
    else if (unpublished) notes.push('ainda não publicada');
    if (group.aguardandoCorrecao) notes.push('outra entrega aguardando correção');
    return {
        conta: true,
        nota: group.score,
        policy,
        texto: `nota ${gradeText(group.score)}${notes.length ? ` (${notes.join('; ')})` : ''}`,
    };
}

// Registro antigo sem curso ou sem turma, quando a rota não manda o resolvedor do quadro
// (testes das regras): fica com os da turma escolhida.
function fillFromClass(cls) {
    return submission => {
        const student = (submission && submission.student) || {};
        if (student.courseId && student.studentClass) return submission;
        return { ...submission, student: { ...student, courseId: student.courseId || (cls && cls.courseId) || null, studentClass: student.studentClass || (cls && cls.name) || '' } };
    };
}

// As entregas do aluno nesta avaliação como o quadro da turma as agrupa: { manual: as do
// grupo do lançamento manual (sem aplicação; é onde a nota importada entra), aplicacoes:
// [as de cada aplicação da prova no sistema] }. Entrega de outra turma ou de outro curso
// (depois de completar o registro antigo) está em outro quadro e fica de fora.
function boardGroups(previous, cls, resolveSubmission) {
    const courseId = String((cls && cls.courseId) || '');
    const className = String((cls && cls.name) || '');
    const manual = [];
    const aplicacoes = new Map();
    previous.forEach(item => {
        const resolved = resolveSubmission(item) || item;
        const student = (resolved && resolved.student) || {};
        if (String(student.studentClass || '') !== className) return;
        if (courseId && String(student.courseId || '') !== courseId) return;
        const applicationId = resolved.applicationId ? String(resolved.applicationId) : '';
        if (!applicationId) { manual.push(item); return; }
        if (!aplicacoes.has(applicationId)) aplicacoes.set(applicationId, []);
        aplicacoes.get(applicationId).push(item);
    });
    return { manual, aplicacoes: [...aplicacoes.values()] };
}

// Confere as linhas e diz o que a importação faria com cada uma.
// options: {
//   linhas: [{ numero, valores }] (de parseTabularFile), mapping, escala,
//   students: a lista de agora, cls: a turma escolhida (registro de memory.classes),
//   novaTentativa: lançar como nova tentativa para quem já tem nota,
//   previousAttempts(aluno): as entregas que o aluno já tem nesta avaliação no curso
//     (previousLaunchAttempts do lançamento manual), resolveSubmission(entrega): cópia com
//     curso e turma completados como no quadro (gradebook.createResolvedGroupKey),
//     canAccessStudent(aluno): escopo da conta }
// Devolve { linhas: [{ n, dados, acao: 'lancar'|'ignorar'|'erro', mensagens, nota?,
// tentativa?, notaAnterior?, cadastro?, aluno?, anteriores? }], resumo }. `aluno` (o cadastro
// achado) e `anteriores` (as entregas do grupo do lançamento manual, de onde a nova entrega
// tira o número da tentativa e a regra) só vão para a rota, nunca para a resposta;
// `cadastro` ({ nome }) é o nome dele.
function analyzeGradeImport(options) {
    const {
        linhas = [], mapping = {}, escala = '0-10', students = [], cls = null, novaTentativa = false,
        previousAttempts = () => [], resolveSubmission = null, canAccessStudent = () => true,
    } = options || {};
    const resolve = typeof resolveSubmission === 'function' ? resolveSubmission : fillFromClass(cls);
    const { byEmail, byMatricula } = studentIndexes(students);
    const seenStudent = new Map();
    const hasNameColumn = Object.values(mapping || {}).includes('name');
    const result = [];

    for (const linha of linhas) {
        const n = linha.numero;
        const values = rowValues(linha.valores || [], mapping);
        const name = values.name || '';
        const email = normalizeEmail(values.email);
        const matricula = values.matricula || '';
        const matKey = matriculaKey(matricula);
        const notaText = values.nota || '';
        const dados = { nome: name, email, matricula, nota: notaText };
        const row = { n, dados, acao: 'erro', mensagens: [] };
        result.push(row);

        const grade = parseGradeCell(notaText, escala);
        if (grade.empty) {
            row.acao = 'ignorar';
            row.mensagens.push('Sem nota: a linha fica de fora (o aluno continua sem nota nesta avaliação).');
            continue;
        }
        if (grade.error) { row.mensagens.push(grade.error); continue; }
        row.nota = grade.score;

        if (!email && !matKey) { row.mensagens.push('Falta a matrícula ou o e-mail para achar o aluno.'); continue; }
        if (email && (!isValidEmail(email) || /@sem-email\.invalid$/i.test(email))) { row.mensagens.push(`E-mail inválido (${email.slice(0, 60)}).`); continue; }

        const fromEmail = email ? byEmail.get(email) || null : null;
        let fromMatricula = matKey ? (byMatricula.get(matKey) || []) : [];
        if (fromEmail && fromMatricula.length && !fromMatricula.includes(fromEmail)) {
            row.mensagens.push('O e-mail é de um aluno cadastrado e a matrícula é de outro. Confira a linha.');
            continue;
        }
        if (!fromEmail && fromMatricula.length > 1) {
            // Matrícula repetida no cadastro: vale o único da turma, se houver um só.
            const inClass = fromMatricula.filter(student => enrolledInClass(student, cls));
            if (inClass.length !== 1) {
                row.mensagens.push('Esta matrícula está em mais de um cadastro. Preencha o e-mail do aluno para achar o certo.');
                continue;
            }
            fromMatricula = inClass;
        }
        const student = fromEmail || (fromMatricula.length === 1 ? fromMatricula[0] : null);
        if (!student) {
            row.mensagens.push(email && matKey
                ? 'Nenhum aluno cadastrado com este e-mail ou esta matrícula.'
                : (email ? 'Nenhum aluno cadastrado com este e-mail.' : `Nenhum aluno cadastrado com a matrícula ${matricula.slice(0, 40)}.`));
            continue;
        }
        // Achado só pela matrícula, com outro e-mail na linha: pode ser outra pessoa.
        const placeholder = /@sem-email\.invalid$/i.test(String(student.email || ''));
        if (!fromEmail && email && !placeholder) { row.mensagens.push('A matrícula é de outro aluno cadastrado, com outro e-mail. Confira a linha.'); continue; }
        if (isAnonymizedStudent(student)) { row.mensagens.push('Cadastro anonimizado: não recebe nota.'); continue; }
        if (!enrolledInClass(student, cls) || !canAccessStudent(student)) {
            row.mensagens.push(`O aluno desta linha está cadastrado, mas não está matriculado na turma ${cls ? cls.name : ''}.`.replace(' .', '.'));
            continue;
        }
        const recordName = displayName(student);
        row.cadastro = { nome: recordName };
        if (!fromEmail && hasNameColumn && name && !sameClassmateName(name, student)) {
            row.mensagens.push(`A matrícula ${matricula.slice(0, 40)} é de ${recordName} nesta turma, e a planilha diz ${name.slice(0, 80)}. Confira a matrícula na planilha.`);
            continue;
        }
        if (seenStudent.has(student)) { row.mensagens.push(`O mesmo aluno já está na linha ${seenStudent.get(student)} da planilha.`); continue; }
        seenStudent.set(student, n);
        if (hasLeftClass(student)) {
            row.acao = 'ignorar';
            row.mensagens.push(`Situação no cadastro: ${student.status}. Quem saiu da turma fica de fora da importação; se precisar, lance a nota pelo "Lançar nota".`);
            continue;
        }

        const previous = (previousAttempts(student) || []).filter(Boolean);
        const groups = boardGroups(previous, cls, resolve);
        const manualResult = existingResult(groups.manual);
        const holdsManual = !!(manualResult && manualResult.conta);
        const appResults = groups.aplicacoes.map(existingResult).filter(item => item && item.conta);
        if ((holdsManual || appResults.length) && !novaTentativa) {
            const parts = [
                ...(holdsManual ? [manualResult.texto] : []),
                ...appResults.map(item => `${item.texto} na prova aplicada no sistema`),
            ];
            row.acao = 'ignorar';
            row.notaAnterior = holdsManual ? manualResult.nota : appResults[0].nota;
            row.mensagens.push(`Já tem ${parts.join(' e ')} nesta avaliação: fica como está. Para lançar esta nota também, marque "Lançar como nova tentativa".`);
            continue;
        }
        row.acao = 'lancar';
        row.aluno = student;
        row.anteriores = groups.manual;
        row.tentativa = Math.max(groups.manual.length, ...groups.manual.map(item => Number(item.attemptNumber) || 0)) + 1;
        row.mensagens.push(`Nota ${gradeText(grade.score)}.`);
        if (grade.rounded) row.mensagens.push(`A nota da planilha (${notaText.slice(0, 20)}) é gravada com uma casa: ${gradeText(grade.score)}.`);
        if (holdsManual) {
            row.notaAnterior = manualResult.nota;
            row.mensagens.push(`Já tem ${manualResult.texto}${appResults.length ? ' no lançamento manual' : ''}: entra como tentativa ${row.tentativa} (regra da avaliação: ${POLICY_LABELS[manualResult.policy] || POLICY_LABELS.highest}).`);
        } else if (groups.manual.length) {
            row.mensagens.push(`As entregas anteriores do lançamento manual não têm nota que conte (arquivadas, anuladas fora da conta ou sem nota válida): entra como tentativa ${row.tentativa}.`);
        }
        if (groups.aplicacoes.length > appResults.length) {
            row.mensagens.push('A entrega da prova aplicada no sistema não tem nota que conte (anulada fora da conta, arquivada ou sem nota válida): esta entra na coluna do lançamento manual.');
        }
        appResults.forEach(item => {
            if (row.notaAnterior === undefined) row.notaAnterior = item.nota;
            row.mensagens.push(`Já tem ${item.texto} na prova aplicada no sistema: essa nota fica na coluna da aplicação no quadro e esta entra numa coluna à parte (lançamento manual); uma não substitui a outra. Se a nota da aplicação não deve contar, anule aquela entrega com "Desconsiderar" antes de importar.`);
        });
        if (fromEmail && hasNameColumn && name && !sameClassmateName(name, student)) row.mensagens.push(`O nome na planilha (${name.slice(0, 80)}) é diferente do cadastro (${recordName}).`);
        if (fromEmail && matKey && matriculaKey(student.matricula) !== matKey) row.mensagens.push(`A matrícula na planilha (${matricula.slice(0, 40)}) é diferente da do cadastro${student.matricula ? ` (${String(student.matricula).slice(0, 40)})` : ''}: valeu o e-mail.`);
        if (student.status && student.status !== 'Ativo') row.mensagens.push(`Situação no cadastro: ${student.status}.`);
    }

    const resumo = { total: result.length, lancar: 0, ignorar: 0, erro: 0 };
    result.forEach(row => { resumo[row.acao] += 1; });
    return { linhas: result, resumo };
}

// O que a importação gravaria, linha a linha: 'n:<ref do aluno>:<nota>:<tentativa>'. Entra
// na conferência: a confirmação só grava quando o plano de agora é o mesmo que a tela
// mostrou (aluno que saiu da turma, nota lançada por outro caminho entre os dois passos).
function writePlan(linhas) {
    return (Array.isArray(linhas) ? linhas : [])
        .filter(row => row && row.acao === 'lancar')
        .map(row => {
            const key = String((row.aluno && (row.aluno.id || normalizeEmail(row.aluno.email))) || '');
            const ref = crypto.createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 16);
            return `${row.n}:${ref}:${row.nota}:${row.tentativa}`;
        });
}

// Linha da resposta (sem o cadastro achado).
function publicRow(row) {
    const out = { n: row.n, dados: row.dados, acao: row.acao, mensagens: row.mensagens };
    if (row.nota !== undefined) out.nota = row.nota;
    if (row.notaAnterior !== undefined) out.notaAnterior = row.notaAnterior;
    if (row.tentativa !== undefined) out.tentativa = row.tentativa;
    if (row.cadastro && row.cadastro.nome) out.cadastro = { nome: row.cadastro.nome };
    return out;
}

module.exports = {
    SCALES,
    FIELDS,
    TEMPLATE_HEADER,
    mappingProblems,
    gradeText,
    parseGradeCell,
    LEFT_CLASS_STATUSES,
    enrolledInClass,
    hasLeftClass,
    analyzeGradeImport,
    writePlan,
    publicRow,
};
