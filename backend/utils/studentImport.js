// Importar alunos por planilha (fase 3, C20 / P4-S6: FUN-08, UXI-18; decisões D9 e D10 do
// desenho P4). Regras puras: a rota (routes/adminStudentImport.js) lê o arquivo, confere o
// escopo e grava; aqui ficam o mapeamento das colunas, a conferência de cada linha e o que
// a importação faria com ela.
//
// Como funciona:
// - A planilha (CSV ou XLSX) é lida só por parseTabularFile (contrato C4 do P4), com o
//   limite de sempre: 2 MB e 500 linhas com dados.
// - Cada coluna do arquivo vira um campo do cadastro (FIELDS). O cabeçalho sugere o campo
//   pelos sinônimos ('RA', 'Código', 'Email', 'Celular'...); a tela pode trocar. O nome e
//   pelo menos um entre e-mail e matrícula são obrigatórios no mapeamento.
// - A importação NUNCA altera um cadastro que já existe (D10): linha com e-mail ou
//   matrícula já cadastrados vira 'matricular' (só põe o aluno na turma, quando a pessoa
//   escolheu) ou 'ignorar'. Nome, telefone e o resto do cadastro ficam como estavam.
// - Ações por linha: 'criar' (aluno novo, Ativo, senha temporária e troca no primeiro
//   acesso), 'matricular', 'ignorar' (com o motivo) e 'erro' (com o motivo, em português,
//   com o número da linha da planilha).
// - Turma: a de destino escolhida na tela; com a coluna Turma preenchida, outra turma do
//   mesmo curso (precisa existir e estar no escopo da conta).
// - Duplicados no arquivo (mesmo e-mail ou mesma matrícula em duas linhas, ou o mesmo
//   aluno do cadastro achado por duas linhas) são erro na segunda linha.
// - Cadastro achado SÓ pela matrícula precisa do nome da planilha igual ao do cadastro, ou
//   com o mesmo primeiro nome e pelo menos duas palavras em comum (sameStudentName):
//   matrícula digitada errado não matricula outra pessoa. A
//   linha 'matricular' mostra o nome do cadastro achado ('Já cadastrado como ...'), para
//   quem confere ver quem vai entrar na turma.
// - Turma encerrada (B10, P2-S9) não recebe matrícula nova: a linha vira erro, com a mesma
//   frase do bulk-enroll (isClassClosed vem de quem chama; sem ele, toda turma está aberta).
// - Aluno sem e-mail (D23 do P4): só com 'Esta planilha tem alunos sem e-mail' ligado e
//   sempre com matrícula; o cadastro ganha o endereço interno na rota.
// Nada do arquivo é guardado: a rota simula e depois confirma com o sha256 (D9).
const crypto = require('node:crypto');
const { normalizeEmail, isValidEmail, isValidPhone, isAnonymizedStudent, isMergedStudent, studentInClass } = require('./students.js');
const { checkBirthDate, todayIso } = require('./birthDate.js');

const LIMITS = Object.freeze({
    nameMax: 120,
    emailMax: 254,
    matriculaMax: 40,
    phoneMax: 40,
});

// Campos que a planilha pode preencher, na ordem do modelo. Os sinônimos são comparados
// sem acento, sem caixa e sem pontuação (normalizeHeader).
const FIELDS = Object.freeze([
    { id: 'name', rotulo: 'Nome', obrigatorio: true, sinonimos: ['nome', 'nome completo', 'nome do aluno', 'nome da aluna', 'aluno', 'aluna', 'estudante', 'nome civil', 'nome do estudante'] },
    { id: 'nomeSocial', rotulo: 'Nome social', sinonimos: ['nome social', 'social'] },
    { id: 'email', rotulo: 'E-mail', sinonimos: ['email', 'e mail', 'correio', 'correio eletrônico', 'email do aluno', 'email do estudante', 'endereço de e-mail', 'login'] },
    { id: 'matricula', rotulo: 'Matrícula', sinonimos: ['matrícula', 'nº matrícula', 'número de matrícula', 'no matrícula', 'num matrícula', 'matrícula do aluno', 'ra', 'r a', 'registro acadêmico', 'registro do aluno', 'código', 'cod', 'código do aluno', 'código interno'] },
    { id: 'phone', rotulo: 'Telefone', sinonimos: ['telefone', 'telefone do aluno', 'celular', 'celular do aluno', 'fone', 'tel', 'whatsapp', 'contato'] },
    { id: 'guardianPhone', rotulo: 'Telefone do responsável', sinonimos: ['telefone do responsável', 'telefone responsável', 'celular do responsável', 'celular responsável', 'fone do responsável', 'fone responsável', 'contato do responsável', 'telefone dos pais', 'telefone do pai', 'telefone da mãe'] },
    { id: 'birthDate', rotulo: 'Data de nascimento', sinonimos: ['data de nascimento', 'nascimento', 'data nascimento', 'data de nasc', 'data nasc', 'dt nascimento', 'dt nasc', 'nasc'] },
    { id: 'turma', rotulo: 'Turma', sinonimos: ['turma', 'classe', 'sala', 'turma do aluno'] },
]);

// Modelo para baixar (GET /students/import/template): o cabeçalho e uma linha de exemplo.
// A linha de exemplo é reconhecida pelo e-mail e nunca é importada (quem esquece de
// apagá-la não cria a "Maria Exemplo").
const TEMPLATE_HEADER = Object.freeze(FIELDS.map(field => field.rotulo));
const TEMPLATE_EXAMPLE_EMAIL = 'maria.exemplo@exemplo.invalid';
function templateExampleRow(turma = '') {
    return ['Maria Exemplo da Silva', '', TEMPLATE_EXAMPLE_EMAIL, '2026001', '(11) 98765-4321', '(11) 91234-5678', '15/03/2010', turma];
}

// Cabeçalho comparável: sem acento, minúsculo, pontuação vira espaço ('E-mail' = 'email'
// = 'E mail'; 'Nº Matrícula' = 'n matricula').
function normalizeHeader(text) {
    return String(text === undefined || text === null ? '' : text)
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/º|°/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/^e mail\b/, 'email')
        .replace(/\be mail\b/g, 'email');
}

// Índice sinônimo -> campo de uma lista de campos (esta, ou a da importação de notas em
// gradeImport.js, que usa as mesmas regras de mapeamento).
const SYNONYM_INDEXES = new WeakMap();
function synonymIndex(fields) {
    if (SYNONYM_INDEXES.has(fields)) return SYNONYM_INDEXES.get(fields);
    const index = new Map();
    fields.forEach(field => {
        [field.id, field.rotulo, ...(field.sinonimos || [])].forEach(name => {
            const key = normalizeHeader(name);
            if (key && !index.has(key)) index.set(key, field.id);
        });
    });
    SYNONYM_INDEXES.set(fields, index);
    return index;
}

// Campo sugerido para um cabeçalho, ou '' (não importar).
function suggestField(header, fields = FIELDS) {
    const key = normalizeHeader(header);
    if (!key) return '';
    return synonymIndex(fields).get(key) || '';
}

// Mapeamento sugerido pelo cabeçalho: { '<índice da coluna>': campo }. Um campo vai para
// uma coluna só (a primeira que casa).
function suggestMapping(cabecalho, fields = FIELDS) {
    const used = new Set();
    const mapping = {};
    (Array.isArray(cabecalho) ? cabecalho : []).forEach((header, index) => {
        const field = suggestField(header, fields);
        if (field && !used.has(field)) {
            used.add(field);
            mapping[String(index)] = field;
        } else {
            mapping[String(index)] = '';
        }
    });
    return mapping;
}

// Mapeamento enviado pela tela (texto JSON ou objeto) => { ok, mapping } ou { ok: false,
// error }. Coluna fora do arquivo, campo desconhecido ou campo em duas colunas é recusado.
function parseMapping(raw, totalColunas, fields = FIELDS) {
    let value = raw;
    if (value === undefined || value === null || value === '') return { ok: true, mapping: null };
    if (typeof value === 'string') {
        try { value = JSON.parse(value); } catch (error) { return { ok: false, error: 'O mapeamento das colunas está em formato inválido.' }; }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'O mapeamento das colunas está em formato inválido.' };
    const mapping = {};
    const used = new Map();
    for (const [key, fieldRaw] of Object.entries(value)) {
        if (!/^\d{1,3}$/.test(key) || Number(key) >= Math.max(0, Number(totalColunas) || 0)) {
            return { ok: false, error: 'O mapeamento cita uma coluna que não está no arquivo. Envie o arquivo de novo.' };
        }
        const field = fieldRaw === null || fieldRaw === undefined ? '' : String(fieldRaw);
        if (field && !fields.some(item => item.id === field)) return { ok: false, error: `Campo desconhecido no mapeamento: ${field.slice(0, 40)}.` };
        if (field && used.has(field)) {
            const rotulo = fields.find(item => item.id === field).rotulo;
            return { ok: false, error: `O campo "${rotulo}" foi escolhido em duas colunas. Escolha uma só.` };
        }
        if (field) used.set(field, key);
        mapping[key] = field;
    }
    for (let index = 0; index < totalColunas; index += 1) {
        if (!Object.prototype.hasOwnProperty.call(mapping, String(index))) mapping[String(index)] = '';
    }
    return { ok: true, mapping };
}

// O que falta no mapeamento para importar (lista de frases; vazia = pode importar).
function mappingProblems(mapping) {
    const fields = new Set(Object.values(mapping || {}).filter(Boolean));
    const problems = [];
    if (!fields.has('name')) problems.push('Escolha a coluna do Nome.');
    if (!fields.has('email') && !fields.has('matricula')) problems.push('Escolha a coluna do E-mail ou a da Matrícula: sem uma delas não há como achar nem criar o aluno.');
    return problems;
}

// Data de nascimento da planilha: 'dd/mm/aaaa' (também com '-' ou '.' e dia ou mês de um
// dígito; o XLSX já chega assim), 'aaaa-mm-dd' ou vazia. Hora no fim (data e hora do
// Excel) é ignorada. Devolve { ok, value: 'AAAA-MM-DD' | '' } ou { ok: false, error }.
function parseBirthDateCell(text, { today = todayIso() } = {}) {
    const raw = String(text === undefined || text === null ? '' : text).trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?$/, '');
    if (!raw) return { ok: true, value: '' };
    let iso = '';
    let match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
    if (match) iso = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
    else if ((match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw))) iso = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
    if (!iso) return { ok: false, error: `Data de nascimento inválida (${raw.slice(0, 20)}): use dia/mês/ano, como 15/03/2010.` };
    const checked = checkBirthDate(iso, { today });
    if (!checked.ok) return { ok: false, error: checked.error };
    return { ok: true, value: checked.value };
}

function collapse(text) {
    return String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim();
}

// Nome comparável: sem acento, minúsculo, só letras e números, sem as partículas (de, da,
// dos...). Devolve a lista de palavras.
const NAME_PARTICLES = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'd']);
function nameTokens(text) {
    return String(text === undefined || text === null ? '' : text)
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(' ')
        .filter(word => word && !NAME_PARTICLES.has(word));
}

// O nome da planilha é do mesmo aluno do cadastro? Contra o nome civil ou o nome social
// do cadastro, sem acento, sem caixa e sem as partículas:
// - as mesmas palavras ('BRUNA antiga' e 'Bruna Antiga'; 'Alê' e o nome social 'Alê');
// - ou o mesmo primeiro nome e o nome mais curto, com pelo menos DUAS palavras, inteiro
//   dentro do outro ('Ana Souza' e 'Ana Paula de Souza').
// Uma palavra só não basta ('Silva' não confirma João Pedro Silva; 'Ana Beatriz Costa' não
// confirma o cadastro 'Ana'): com matrícula digitada errado, um sobrenome comum ou um nome
// curto poria outra pessoa na turma. Nome vazio não confirma nada.
function sameStudentName(sheetName, student) {
    const sheet = nameTokens(sheetName);
    if (!sheet.length || !student) return false;
    return [student.name, student.nomeSocial].some(candidate => {
        const record = nameTokens(candidate);
        if (!record.length) return false;
        const sheetSet = new Set(sheet);
        const recordSet = new Set(record);
        if (sheetSet.size === recordSet.size && sheet.every(word => recordSet.has(word))) return true;
        if (sheet[0] !== record[0]) return false;
        const [shorter, longerSet] = sheetSet.size <= recordSet.size ? [sheetSet, recordSet] : [recordSet, sheetSet];
        if (shorter.size < 2) return false;
        return [...shorter].every(word => longerSet.has(word));
    });
}

// Nome do cadastro achado, para a tela de conferência (o social quando há, como nas
// outras telas).
function recordDisplayName(student) {
    return collapse((student && (student.nomeSocial || student.name)) || '');
}

const CLOSED_CLASS_REFUSAL = 'foi encerrada e não recebe matrícula nova. Para matricular, reabra a turma em Turmas.';

function matriculaKey(value) {
    return String(value === undefined || value === null ? '' : value).replace(/\s+/g, '').toLowerCase();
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

// Turmas do curso por nome: exato primeiro, depois sem caixa e sem espaços repetidos.
function classResolver(classes, courseId) {
    const ofCourse = (Array.isArray(classes) ? classes : []).filter(cls => cls && String(cls.courseId || '') === String(courseId || '') && cls.name);
    return name => {
        const wanted = collapse(name);
        if (!wanted) return null;
        const exact = ofCourse.find(cls => cls.name === wanted);
        if (exact) return exact;
        const loose = ofCourse.filter(cls => collapse(cls.name).toLowerCase() === wanted.toLowerCase());
        return loose.length === 1 ? loose[0] : null;
    };
}

// Índices do cadastro: e-mail -> aluno e matrícula -> alunos (sem os anonimizados e os
// mesclados em outro, como o login por matrícula).
function studentIndexes(students) {
    const byEmail = new Map();
    const byMatricula = new Map();
    (Array.isArray(students) ? students : []).forEach(student => {
        if (!student || typeof student !== 'object') return;
        const email = normalizeEmail(student.email);
        if (email && !byEmail.has(email)) byEmail.set(email, student);
        if (isAnonymizedStudent(student) || isMergedStudent(student)) return;
        const key = matriculaKey(student.matricula);
        if (!key) return;
        if (!byMatricula.has(key)) byMatricula.set(key, []);
        byMatricula.get(key).push(student);
    });
    return { byEmail, byMatricula };
}

// Confere as linhas e diz o que a importação faria com cada uma.
// options: {
//   linhas: [{ numero, valores }] (de parseTabularFile), mapping,
//   students: a lista de agora, classes: db.memory.classes, courseId,
//   defaultClass: a turma de destino (objeto da lista de turmas) ou null,
//   semEmailPermitido, matricularExistentes,
//   canAccessClass(cls) e canAccessStudent(aluno): escopo da conta,
//   isClassClosed(cls): turma encerrada (academicCalendar.isClassClosed),
//   today: 'AAAA-MM-DD' (data de nascimento) }
// Devolve { linhas: [{ n, dados, acao, turma, mensagens, cadastro?, aluno? }], resumo }.
// `aluno` é o cadastro achado (matricular) e só vai para a rota, nunca para a resposta;
// `cadastro` ({ nome }) é o nome dele, só quando a conta alcança o aluno.
function analyzeImport(options) {
    const {
        linhas = [], mapping = {}, students = [], classes = [], courseId = '', defaultClass = null,
        semEmailPermitido = false, matricularExistentes = true,
        canAccessClass = () => true, canAccessStudent = () => true,
        isClassClosed = () => false,
        today = todayIso(),
    } = options || {};
    const resolveClass = classResolver(classes, courseId);
    const { byEmail, byMatricula } = studentIndexes(students);
    const seenEmail = new Map();
    const seenMatricula = new Map();
    const seenStudent = new Map();
    const result = [];

    for (const linha of linhas) {
        const n = linha.numero;
        const values = rowValues(linha.valores || [], mapping);
        const name = values.name || '';
        const nomeSocial = values.nomeSocial || '';
        const email = normalizeEmail(values.email);
        const matricula = values.matricula || '';
        const matKey = matriculaKey(matricula);
        const phone = values.phone || '';
        const guardianPhone = values.guardianPhone || '';
        const birthText = values.birthDate || '';
        const turmaText = values.turma || '';
        const dados = { nome: name, nomeSocial, email, matricula, telefone: phone, telefoneResponsavel: guardianPhone, nascimento: birthText, turma: turmaText };
        const row = { n, dados, acao: 'erro', turma: '', mensagens: [] };
        result.push(row);

        if (email === TEMPLATE_EXAMPLE_EMAIL) {
            row.acao = 'ignorar';
            row.mensagens.push('Linha de exemplo do modelo: não é importada.');
            continue;
        }

        // Turma da linha: a da coluna Turma (no mesmo curso) ou a de destino.
        let cls = null;
        if (turmaText) {
            cls = resolveClass(turmaText);
            if (!cls) { row.mensagens.push(`A turma "${turmaText.slice(0, 60)}" não existe neste curso.`); continue; }
        } else {
            cls = defaultClass;
            if (!cls) { row.mensagens.push('Falta a turma: preencha a coluna Turma ou escolha a turma de destino.'); continue; }
        }
        row.turma = cls.name;
        // A turma resolvida (curso, nome e turno) vai para o plano da conferência (D9), nunca
        // para a tela (publicRow não a leva).
        row.classe = { courseId: String(cls.courseId || ''), name: String(cls.name || ''), period: String(cls.period || '') };
        if (!canAccessClass(cls)) { row.mensagens.push(`A turma ${cls.name} não está atribuída a esta conta.`); continue; }
        if (isClassClosed(cls)) { row.mensagens.push(`A turma ${cls.name} ${CLOSED_CLASS_REFUSAL}`); continue; }

        // Conferência dos campos (vale para o aluno novo; do cadastro que já existe, só o
        // e-mail e a matrícula importam, porque nada dele muda).
        const fieldErrors = [];
        if (!name) fieldErrors.push('Falta o nome.');
        else if (name.length > LIMITS.nameMax) fieldErrors.push(`O nome passa de ${LIMITS.nameMax} caracteres.`);
        if (nomeSocial.length > LIMITS.nameMax) fieldErrors.push(`O nome social passa de ${LIMITS.nameMax} caracteres.`);
        if (matricula.length > LIMITS.matriculaMax) fieldErrors.push(`A matrícula passa de ${LIMITS.matriculaMax} caracteres.`);
        if (phone && (phone.length > LIMITS.phoneMax || !isValidPhone(phone))) fieldErrors.push(`Telefone inválido (${phone.slice(0, 20)}).`);
        if (guardianPhone && (guardianPhone.length > LIMITS.phoneMax || !isValidPhone(guardianPhone))) fieldErrors.push(`Telefone do responsável inválido (${guardianPhone.slice(0, 20)}).`);
        const birth = parseBirthDateCell(birthText, { today });
        if (!birth.ok) fieldErrors.push(birth.error);
        let emailError = '';
        if (email && (email.length > LIMITS.emailMax || !isValidEmail(email) || /@sem-email\.invalid$/i.test(email))) emailError = `E-mail inválido (${email.slice(0, 60)}).`;

        if (emailError) { row.mensagens.push(emailError); continue; }

        // Repetido no próprio arquivo.
        if (email && seenEmail.has(email)) { row.mensagens.push(`E-mail repetido na planilha (também na linha ${seenEmail.get(email)}).`); continue; }
        if (matKey && seenMatricula.has(matKey)) { row.mensagens.push(`Matrícula repetida na planilha (também na linha ${seenMatricula.get(matKey)}).`); continue; }
        if (email) seenEmail.set(email, n);
        if (matKey) seenMatricula.set(matKey, n);

        // Cadastro que já existe: pelo e-mail ou pela matrícula.
        const fromEmail = email ? byEmail.get(email) || null : null;
        const fromMatricula = matKey ? (byMatricula.get(matKey) || []) : [];
        if (fromEmail && fromMatricula.length && !fromMatricula.includes(fromEmail)) {
            row.mensagens.push('O e-mail é de um aluno cadastrado e a matrícula é de outro. Confira a linha.');
            continue;
        }
        if (!fromEmail && fromMatricula.length > 1) {
            row.mensagens.push('Esta matrícula está em mais de um cadastro. Preencha o e-mail do aluno para achar o certo.');
            continue;
        }
        const existing = fromEmail || (fromMatricula.length === 1 ? fromMatricula[0] : null);
        // Achado só pela matrícula, mas a linha traz outro e-mail: pode ser outra pessoa
        // (matrícula digitada errado). O cadastro sem e-mail é o mesmo aluno: continua sem.
        const placeholder = existing && /@sem-email\.invalid$/i.test(String(existing.email || ''));
        if (existing && !fromEmail && email && !placeholder) {
            row.mensagens.push('A matrícula é de outro aluno cadastrado, com outro e-mail. Confira a linha.');
            continue;
        }
        if (existing) {
            if (seenStudent.has(existing)) { row.mensagens.push(`O mesmo aluno já está na linha ${seenStudent.get(existing)} da planilha.`); continue; }
            seenStudent.set(existing, n);
            if (isAnonymizedStudent(existing)) { row.acao = 'ignorar'; row.mensagens.push('Cadastro anonimizado: não é matriculado.'); continue; }
            if (isMergedStudent(existing)) { row.acao = 'ignorar'; row.mensagens.push('Este e-mail é de um cadastro mesclado em outro: não é matriculado. Use o e-mail do cadastro que ficou.'); continue; }
            if (!canAccessStudent(existing)) {
                row.acao = 'ignorar';
                row.mensagens.push('Aluno já cadastrado fora das suas turmas: peça à secretaria ou ao administrador para matricular.');
                continue;
            }
            const recordName = recordDisplayName(existing);
            row.cadastro = { nome: recordName };
            // Achado só pela matrícula: o nome da planilha tem de ser do mesmo aluno (D10:
            // matrícula digitada errado não pode pôr outra pessoa na turma).
            if (!fromEmail) {
                if (!name) {
                    row.mensagens.push(`A matrícula ${matricula.slice(0, 40)} é de ${recordName} no cadastro, mas a linha está sem nome. Preencha o nome para confirmar que é o mesmo aluno.`);
                    continue;
                }
                if (!sameStudentName(name, existing)) {
                    row.mensagens.push(`A matrícula ${matricula.slice(0, 40)} é de ${recordName} no cadastro, e a planilha diz ${name.slice(0, 80)}. Confira a matrícula na planilha.`);
                    continue;
                }
            }
            if (studentInClass(existing, cls.name, cls.courseId)) { row.acao = 'ignorar'; row.mensagens.push(`Já cadastrado como ${recordName} e já matriculado nesta turma.`); continue; }
            if (!matricularExistentes) { row.acao = 'ignorar'; row.mensagens.push(`Já cadastrado como ${recordName} (a opção de matricular quem já existe está desligada).`); continue; }
            row.acao = 'matricular';
            row.aluno = existing;
            row.mensagens.push(`Já cadastrado como ${recordName}: só matricular na turma (o cadastro não muda).`);
            if (fromEmail && name && !sameStudentName(name, existing)) row.mensagens.push(`O nome na planilha (${name.slice(0, 80)}) é diferente do cadastro, que fica como está.`);
            // Achado pelo e-mail com outra matrícula na planilha: o cadastro fica com a dele,
            // e quem confere vê a diferença (pode ser a planilha de outra escola ou um erro).
            if (fromEmail && matKey && matriculaKey(existing.matricula) !== matKey) {
                row.mensagens.push(existing.matricula
                    ? `A matrícula na planilha (${matricula.slice(0, 40)}) é diferente da do cadastro (${String(existing.matricula).slice(0, 40)}), que fica como está.`
                    : `O cadastro não tem matrícula e continua sem (a da planilha, ${matricula.slice(0, 40)}, não entra).`);
            }
            if (placeholder && email) row.mensagens.push('O cadastro é de aluno sem e-mail e continua assim (o e-mail da planilha não entra).');
            if (existing.status && existing.status !== 'Ativo') row.mensagens.push(`Situação no cadastro: ${existing.status}.`);
            continue;
        }

        // Aluno novo.
        if (fieldErrors.length) { row.mensagens.push(...fieldErrors); continue; }
        if (!email) {
            if (!semEmailPermitido) { row.mensagens.push('Falta o e-mail. Se a planilha tem alunos sem e-mail, ligue "Esta planilha tem alunos sem e-mail".'); continue; }
            if (!matricula) { row.mensagens.push('Aluno sem e-mail precisa da matrícula (é com ela que ele entra).'); continue; }
        }
        row.acao = 'criar';
        row.campos = { name, nomeSocial, email, matricula, phone, guardianPhone, birthDate: birth.value };
        row.mensagens.push(email ? 'Aluno novo.' : 'Aluno novo, sem e-mail: entra pela matrícula.');
    }

    const resumo = { total: result.length, criar: 0, matricular: 0, ignorar: 0, erro: 0 };
    result.forEach(row => { resumo[row.acao] += 1; });
    return { linhas: result, resumo };
}

// O que a importação gravaria, linha a linha: 'n:criar:<turma>' ou
// 'n:matricular:<ref>:<turma>' (ref: um resumo do id do cadastro achado, para a troca de
// aluno também contar; turma: o curso, o nome e o turno da turma resolvida da linha). Entra
// na conferência (D9): a confirmação só grava quando o plano de agora é o mesmo que a tela
// mostrou. Linha que era erro ou ignorada e passou a criar ou matricular (turma reaberta,
// cadastro alterado entre os dois passos), ou cuja coluna Turma passou a apontar para outra
// turma (casamento aproximado que virou exato, turma apagada e criada de novo com outro
// turno), faz a confirmação pedir uma conferência nova (junção J3).
function classRefOf(row) {
    const cls = row && row.classe ? row.classe : { courseId: '', name: String((row && row.turma) || ''), period: '' };
    return JSON.stringify([cls.courseId, cls.name, cls.period]);
}
function writePlan(linhas) {
    return (Array.isArray(linhas) ? linhas : [])
        .filter(row => row && (row.acao === 'criar' || row.acao === 'matricular'))
        .map(row => {
            if (row.acao === 'criar') return `${row.n}:criar:${classRefOf(row)}`;
            const key = String((row.aluno && (row.aluno.id || normalizeEmail(row.aluno.email))) || '');
            const ref = crypto.createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 16);
            return `${row.n}:matricular:${ref}:${classRefOf(row)}`;
        });
}

// Linha da resposta (sem o cadastro achado nem os campos internos; do cadastro, só o nome
// mostrado, quando a conta alcança o aluno).
function publicRow(row) {
    const out = { n: row.n, dados: row.dados, acao: row.acao, turma: row.turma, mensagens: row.mensagens };
    if (row.cadastro && row.cadastro.nome) out.cadastro = { nome: row.cadastro.nome };
    return out;
}

module.exports = {
    LIMITS,
    FIELDS,
    TEMPLATE_HEADER,
    TEMPLATE_EXAMPLE_EMAIL,
    templateExampleRow,
    normalizeHeader,
    suggestField,
    suggestMapping,
    parseMapping,
    mappingProblems,
    parseBirthDateCell,
    sameStudentName,
    matriculaKey,
    nameTokens,
    analyzeImport,
    writePlan,
    publicRow,
};
