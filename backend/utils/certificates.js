// Certificado no servidor (fase 3, B16 / P4-S11, FUN-07; decisões D11 a D14 do P4).
//
// Antes, "Emitir certificado" gravava só um código gerado com um sorteio fraco do JavaScript, sem documento, sem
// conferir requisito e sem validação; apagar o aluno levava o certificado junto. Agora:
// - código novo 'IC-XXXX-XXXX-XXXX': 12 caracteres Crockford base32 (sem I, L, O e U) de
//   crypto.randomBytes, 60 bits, em 3 grupos de 4 (D11). O código antigo 'CERT-...' continua
//   valendo e conferível; normalizeCertificateCode aceita o que a pessoa digitou (minúscula,
//   sem hífen, O no lugar de 0, I/L no lugar de 1);
// - fotografia (D11): o certificado novo (schemaVersion 2) guarda o que foi impresso: nome
//   impresso (nome social quando há), curso, turma, carga horária, datas, escola, cidade,
//   título, o texto já montado com as variáveis, rodapé, orientação, logo, assinatura e
//   responsável, e o sha256 do modelo usado (modeloHash). A 2ª via sai igual mesmo que o
//   cadastro, o curso ou a Identidade visual mudem;
// - modelo (Identidade visual, cascata Curso → Escola → Sistema, utils/branding.js):
//   certTitle, certText (com {nome}, {curso}, {cargaHoraria}, {dataInicio}, {dataConclusao},
//   {turma}, {escola} e {cidade}), certOrientation ('paisagem' ou 'retrato'), certLogoUrl e
//   certFooter; assinatura, responsável e cidade vêm dos dados da Escola;
// - configuração do curso (course.certificado, opcional; ausente vale o padrão):
//   { habilitado: true, cargaHoraria: null (soma das cargas das disciplinas, quando há),
//   exigirAprovacao: true, exigirFrequencia: true };
// - requisitos (D13, certificateEligibility): matrícula na turma do curso (atual ou no
//   histórico); com critérios de avaliação no curso, situação final 'aprovado' (P2,
//   studentReport.buildStudentGradesSummary); sem critérios (regra antiga), cadastro
//   Concluído, turma encerrada ou matrícula que terminou como concluída; frequência maior
//   ou igual à mínima do curso (75% sem critérios) quando há aula lançada. Quem não cumpre
//   só recebe com "Emitir mesmo assim" e justificativa de 3 a 500 caracteres, que vai para
//   o certificado e para a auditoria;
// - o certificado nunca some (D12): anonimizar troca o e-mail e o nome impresso pelo
//   pseudônimo; apagar de vez mantém o registro sem dado pessoal (studentEmail vazio, nome
//   'Cadastro apagado', sem o texto impresso). O código impresso no papel continua
//   conferível: a validação pública responde "válido", com o curso e a data, e sem o nome.
//   Isso é o handler 'certificates' de utils/studentDataHandlers.js (registrado aqui; o
//   bloco de hoje de studentLifecycle.applyCascade deixou de mexer nos certificados);
// - validação pública (D14): só nome impresso, curso, carga horária, data de conclusão,
//   escola e situação; nunca e-mail, motivo do cancelamento nem quem emitiu.
//
// Certificado antigo (sem schemaVersion): continua como está (nada o reescreve no boot) e
// aparece como "formato antigo"; generateDocumentForOldCertificate cria a fotografia na
// hora, com os dados de hoje, quando alguém pede o documento dele (o código fica o mesmo).
//
// As rotas ficam em routes/adminCertificates.js (painel), routes/public.js (validação) e
// routes/studentAcademic.js (Meus certificados). Puro: módulos pesados (relatório de notas,
// configurações, endereço da sala) entram na hora do uso, sem ciclo com database.js.
const crypto = require('crypto');
const studentData = require('./studentDataHandlers.js');
const {
    normalizeEmail,
    classEntryName,
    classEntryCourseId,
    isAnonymizedStudent,
} = require('./students.js');
const academicCalendar = require('./academicCalendar.js');
const { effectiveBrandingFor } = require('./branding.js');
const { encodeQr } = require('./qrCode.js');

const SCHEMA_VERSION = 2;
const STATUS_ISSUED = 'Emitido';
const STATUS_REVOKED = 'Cancelado';
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_PREFIX = 'IC-';
const CODE_PATTERN = /^IC-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
// Código antigo ('CERT-' + 4 hex + '-' + Date.now em base 36; o seed e os testes usam
// outros textos depois do 'CERT-'): qualquer código gravado assim continua conferível.
const OLD_CODE_PATTERN = /^CERT-[0-9A-Z][0-9A-Z-]{0,39}$/;
const ID_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ANONYMIZED_EMAIL = /@anonimizado\.invalid$/i;

const LIMITS = Object.freeze({
    cargaHorariaMax: 10000,
    justificativaMin: 3,
    justificativaMax: 500,
    reasonMin: 3,
    reasonMax: 500,
    textoMax: 3000,
    titleMax: 80,
    templateMax: 2000,
    batchMax: 200,
});

const DEFAULT_TITLE = 'Certificado';
const DEFAULT_TEXT = 'Certificamos que {nome} concluiu o curso {curso}, com carga horária de {cargaHoraria} horas, em {dataConclusao}.';
// Sem carga horária conhecida, o texto padrão não fala dela (nada de "carga horária de horas").
const DEFAULT_TEXT_WITHOUT_HOURS = 'Certificamos que {nome} concluiu o curso {curso} em {dataConclusao}.';
const ORIENTATIONS = Object.freeze(['paisagem', 'retrato']);
const DEFAULT_ORIENTATION = 'paisagem';
const TEMPLATE_VARIABLES = Object.freeze(['nome', 'curso', 'cargaHoraria', 'dataInicio', 'dataConclusao', 'turma', 'escola', 'cidade']);
const VALIDATION_HINT = 'Confira na rede da escola ou com a secretaria.';
const PURGED_NAME = 'Cadastro apagado';
// Texto livre da equipe sobre o aluno (justificativa do "emitir mesmo assim" e motivo do
// cancelamento) no apagar de vez: sai inteiro, no certificado e nas entradas dele na
// auditoria. A troca só do nome (scrubReason) deixava o primeiro nome, o sobrenome e o que
// foi escrito sobre o aluno (ex.: saúde) no registro que fica para sempre (D12).
const PURGED_TEXT = 'Removido com o cadastro.';
const STUDENT_REVOKED_TEXT = 'Cancelado pela escola.';
const OLD_ROUTE_REASON = 'Motivo não informado (tela antiga)';

const COURSE_CONFIG_DEFAULTS = Object.freeze({ habilitado: true, cargaHoraria: null, exigirAprovacao: true, exigirFrequencia: true });

function text(value) {
    return String(value === undefined || value === null ? '' : value).trim();
}

function list(value) {
    return Array.isArray(value) ? value.filter(Boolean) : [];
}

function fold(value) {
    return text(value).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function validDate(value) {
    return DATE_RE.test(text(value)) && academicCalendar.isValidDate(text(value)) ? text(value) : null;
}

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function failure(status, error, extra = {}) {
    return { ok: false, status, error, ...extra };
}

function lazySettings() {
    return require('./settings.js');
}

function schoolTimeZone() {
    try { return lazySettings().getSettings().timezone || null; } catch (error) { return null; }
}

function schoolToday() {
    try { return lazySettings().today(); } catch (error) { return new Date().toISOString().slice(0, 10); }
}

// Data da escola (AAAA-MM-DD) de um instante (número em ms ou texto ISO de dado antigo).
function schoolDate(value) {
    const ms = typeof value === 'number' ? value : Date.parse(value);
    if (!Number.isFinite(ms)) return null;
    try {
        return require('./schoolTime.js').schoolDateOf(ms) || new Date(ms).toISOString().slice(0, 10);
    } catch (error) {
        return new Date(ms).toISOString().slice(0, 10);
    }
}

// 'AAAA-MM-DD' -> 'DD/MM/AAAA' (o que vai impresso).
function formatDateBr(value) {
    const date = validDate(value);
    if (!date) return '';
    const [y, m, d] = date.split('-');
    return `${d}/${m}/${y}`;
}

// ------------------------------------------------------------ código
function randomCodeBody() {
    const bytes = crypto.randomBytes(12);
    let out = '';
    // 256 é múltiplo de 32: cada byte & 31 é uniforme (5 bits de cada um, 60 no total).
    for (let index = 0; index < bytes.length; index++) out += CODE_ALPHABET[bytes[index] & 31];
    return out;
}

function formatCode(body) {
    return `${CODE_PREFIX}${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

// Código novo que nenhum certificado guardado tem (sorteio de novo na colisão).
function newCertificateCode(memory) {
    const taken = new Set(list(memory && memory.certificates).map(item => text(item.code).toUpperCase()));
    for (let attempt = 0; attempt < 50; attempt++) {
        const code = formatCode(randomCodeBody());
        if (!taken.has(code)) return code;
    }
    throw new Error('Não foi possível gerar um código de certificado único.');
}

function newCertificateId(now = Date.now()) {
    return `cert_${now}_${crypto.randomBytes(3).toString('hex')}`;
}

function newBatchId(now = Date.now()) {
    return `lote_${now}_${crypto.randomBytes(3).toString('hex')}`;
}

// O código como a pessoa digitou (ou leu do papel) -> o código guardado, ou null quando
// não tem o formato de nenhum dos dois. Novo: sem diferenciar maiúscula, com ou sem
// hífens e espaços, O lido como 0 e I/L como 1 (Crockford). Antigo: maiúsculas, sem
// espaços.
function normalizeCertificateCode(value) {
    if (typeof value !== 'string') return null;
    const compact = value.normalize('NFKC').toUpperCase().replace(/\s+/g, '');
    if (!compact || compact.length > 60) return null;
    if (compact.startsWith('CERT-')) return OLD_CODE_PATTERN.test(compact) ? compact : null;
    if (!compact.startsWith('IC')) return null;
    const body = compact.slice(2).replace(/-/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
    if (body.length !== 12 || [...body].some(char => !CODE_ALPHABET.includes(char))) return null;
    return formatCode(body);
}

function isNewFormat(cert) {
    return !!cert && Number(cert.schemaVersion) >= SCHEMA_VERSION;
}

function findCertificateByCode(memory, code) {
    const wanted = normalizeCertificateCode(code);
    if (!wanted) return null;
    return list(memory && memory.certificates).find(item => text(item.code).toUpperCase() === wanted) || null;
}

function findCertificateById(memory, id) {
    const wanted = typeof id === 'string' ? id.trim() : '';
    if (!wanted || !ID_PATTERN.test(wanted)) return null;
    return list(memory && memory.certificates).find(item => item.id === wanted) || null;
}

// ------------------------------------------------------------ configuração do curso
// course.certificado como vale hoje (ausente ou campo fora do formato: o padrão).
function courseCertificateConfig(course) {
    const raw = course && isPlainObject(course.certificado) ? course.certificado : {};
    const hours = raw.cargaHoraria;
    return {
        habilitado: typeof raw.habilitado === 'boolean' ? raw.habilitado : COURSE_CONFIG_DEFAULTS.habilitado,
        cargaHoraria: Number.isInteger(hours) && hours >= 0 && hours <= LIMITS.cargaHorariaMax ? hours : null,
        exigirAprovacao: typeof raw.exigirAprovacao === 'boolean' ? raw.exigirAprovacao : COURSE_CONFIG_DEFAULTS.exigirAprovacao,
        exigirFrequencia: typeof raw.exigirFrequencia === 'boolean' ? raw.exigirFrequencia : COURSE_CONFIG_DEFAULTS.exigirFrequencia,
    };
}

// Entrada da tela ou do pacote de curso -> { value } (só os campos do formato) ou
// { error, field }. null apaga a configuração (volta ao padrão).
function parseCourseCertificateConfig(value) {
    if (value === null) return { value: null };
    if (!isPlainObject(value)) return { error: 'Configuração do certificado do curso inválida.', field: 'certificado' };
    const out = {};
    for (const key of ['habilitado', 'exigirAprovacao', 'exigirFrequencia']) {
        if (value[key] === undefined) continue;
        if (typeof value[key] !== 'boolean') return { error: `O campo "${key}" do certificado precisa ser sim ou não.`, field: `certificado.${key}` };
        out[key] = value[key];
    }
    if (value.cargaHoraria !== undefined) {
        const hours = typeof value.cargaHoraria === 'string' && value.cargaHoraria.trim() === '' ? null : value.cargaHoraria;
        const number = typeof hours === 'string' && /^\d{1,6}$/.test(hours.trim()) ? Number(hours.trim()) : hours;
        if (number !== null && (!Number.isInteger(number) || number < 0 || number > LIMITS.cargaHorariaMax)) {
            return { error: `A carga horária do certificado vai de 0 a ${LIMITS.cargaHorariaMax.toLocaleString('pt-BR')} horas.`, field: 'certificado.cargaHoraria' };
        }
        out.cargaHoraria = number;
    }
    return { value: out };
}

// Carga horária padrão do curso: a da configuração; sem ela, a soma das cargas das
// disciplinas (quando alguma tem); sem nenhuma, null.
function defaultCourseHours(course) {
    const config = courseCertificateConfig(course);
    if (config.cargaHoraria !== null) return config.cargaHoraria;
    const hours = list(course && course.disciplinas).map(item => item.cargaHoraria).filter(value => Number.isInteger(value) && value > 0);
    if (!hours.length) return null;
    const total = hours.reduce((sum, value) => sum + value, 0);
    return total <= LIMITS.cargaHorariaMax ? total : null;
}

// ------------------------------------------------------------ modelo
function orientationOf(value) {
    const candidate = text(value).toLowerCase();
    return ORIENTATIONS.includes(candidate) ? candidate : DEFAULT_ORIENTATION;
}

// Modelo efetivo do curso (Identidade visual em cascata e dados da Escola) e a escola.
function certificateTemplate(memory, courseId) {
    const { effective, school } = effectiveBrandingFor(memory, { courseId: text(courseId) });
    const info = (school && isPlainObject(school.info)) ? school.info : {};
    const brandedText = text(effective.certText);
    return {
        titulo: text(effective.certTitle).slice(0, LIMITS.titleMax) || DEFAULT_TITLE,
        texto: brandedText.slice(0, LIMITS.templateMax) || null,
        orientacao: orientationOf(effective.certOrientation),
        rodape: text(effective.certFooter),
        logoUrl: text(effective.certLogoUrl) || text(effective.logoLightUrl),
        assinaturaUrl: text(info.signatureUrl),
        responsavel: text(info.directorName),
        cargoResponsavel: text(info.directorRole),
        escola: text(info.tradeName) || text(school && school.name) || text(effective.displayName),
        schoolId: (school && school.id) || effective.schoolId || null,
        cidade: text(info.cityState),
    };
}

// Texto efetivo do modelo para uma carga horária (o padrão escolhe a frase sem horas).
function templateTextFor(template, cargaHoraria) {
    if (template.texto) return template.texto;
    return cargaHoraria === null || cargaHoraria === undefined ? DEFAULT_TEXT_WITHOUT_HOURS : DEFAULT_TEXT;
}

function templateHash(template, texto) {
    const payload = JSON.stringify([template.titulo, texto, template.orientacao, template.rodape, template.logoUrl, template.assinaturaUrl, template.responsavel, template.cargoResponsavel]);
    return crypto.createHash('sha256').update(payload).digest('hex');
}

// Variáveis que o texto usa ({nome}...), só as conhecidas.
function templateVariablesUsed(texto) {
    const used = new Set();
    String(texto || '').replace(/\{([A-Za-z]+)\}/g, (match, name) => { if (TEMPLATE_VARIABLES.includes(name)) used.add(name); return match; });
    return [...used];
}

// Monta o texto: troca cada variável conhecida pelo valor (datas em DD/MM/AAAA); variável
// desconhecida fica como foi escrita. Espaços repetidos viram um.
function renderCertificateText(texto, values) {
    const out = String(texto || '').replace(/\{([A-Za-z]+)\}/g, (match, name) => {
        if (!TEMPLATE_VARIABLES.includes(name)) return match;
        const value = values[name];
        if (value === null || value === undefined) return '';
        if (name === 'dataInicio' || name === 'dataConclusao') return formatDateBr(value);
        if (name === 'cargaHoraria') return Number(value).toLocaleString('pt-BR');
        return String(value);
    });
    return out.replace(/[ \t]{2,}/g, ' ').trim().slice(0, LIMITS.textoMax);
}

// Variável do modelo que sai em branco porque falta o dado (a escola sem cidade, por
// exemplo): a emissão não para (o dado é da escola, não do pedido), mas avisa, para o
// texto impresso não sair "em , 30/11/2026" sem ninguém saber. {cargaHoraria} e
// {dataInicio} sem valor recusam a emissão (buildSnapshot); nome, curso e conclusão
// sempre têm valor.
const EMPTY_VARIABLE_HINTS = Object.freeze({
    turma: 'a turma não tem nome',
    escola: 'a escola não tem o nome cadastrado',
    cidade: 'a escola não tem a cidade cadastrada (Cidade/UF, em Escolas)',
});
function templateWarnings(texto, values) {
    return templateVariablesUsed(texto)
        .filter(name => EMPTY_VARIABLE_HINTS[name] && !text(values && values[name]))
        .map(name => `O texto do certificado usa {${name}}, mas ${EMPTY_VARIABLE_HINTS[name]}: esse trecho sai em branco. Preencha o dado ou tire a variável do texto na Identidade visual.`);
}

// ------------------------------------------------------------ aluno e matrícula
function printedName(student) {
    return text(student && student.nomeSocial) || text(student && student.name);
}

function rawClassEntries(student) {
    if (!student) return [];
    if (Array.isArray(student.classes) && student.classes.length) return student.classes;
    return student.studentClass ? [student.studentClass] : [];
}

// Matrícula do aluno na turma: a atual (entrada em classes) ou a do histórico
// (historicoMatriculas, B10), a mais recente. null quando nunca esteve na turma.
function enrollmentIn(student, cls) {
    if (!student || !cls) return null;
    const name = text(cls.name);
    const courseId = text(cls.courseId);
    const fallbackCourse = text(student.courseId);
    const current = rawClassEntries(student).find(entry => {
        if (classEntryName(entry) !== name) return false;
        const entryCourse = classEntryCourseId(entry) || fallbackCourse;
        return !entryCourse || !courseId || entryCourse === courseId;
    });
    if (current) {
        return { atual: true, desde: validDate(current && typeof current === 'object' ? current.desde : null), ate: null, motivo: null };
    }
    const history = list(student.historicoMatriculas)
        .filter(item => text(item.name) === name && (!text(item.courseId) || !courseId || text(item.courseId) === courseId) && validDate(item.ate))
        .sort((a, b) => (a.ate < b.ate ? 1 : a.ate > b.ate ? -1 : 0));
    if (!history.length) return null;
    const last = history[0];
    return { atual: false, desde: validDate(last.desde), ate: validDate(last.ate), motivo: text(last.motivo) || 'removido' };
}

// Alunos da turma para a tela de certificados: matrícula atual ou no histórico, sem
// anonimizado (o certificado dele continua, mas não há a quem emitir).
function classCertificateStudents(memory, cls) {
    return list(memory && memory.students).filter(student => !isAnonymizedStudent(student) && enrollmentIn(student, cls));
}

const ENDED_REASONS = Object.freeze({
    removido: 'saiu da turma',
    mudou_de_turma: 'mudou de turma',
    transferido: 'foi transferido',
    evadido: 'evadiu',
    desligado: 'foi desligado',
});

// ------------------------------------------------------------ requisitos (D13)
// { elegivel, motivos, regraAntiga, situacao, situacaoRotulo, frequencia,
//   frequenciaMinima, habilitado, matricula } do aluno na turma. Adaptador para o P2:
// a situação e a frequência vêm de buildStudentGradesSummary, a mesma conta do boletim.
function certificateEligibility(memory, { student, course, cls, hoje = null } = {}) {
    const motivos = [];
    const config = courseCertificateConfig(course);
    const matricula = enrollmentIn(student, cls);
    if (!matricula) {
        return { elegivel: false, motivos: ['O aluno não está matriculado nesta turma.'], regraAntiga: null, situacao: null, situacaoRotulo: null, frequencia: null, frequenciaMinima: null, habilitado: config.habilitado, matricula: null };
    }
    const { buildStudentGradesSummary } = require('./studentReport.js');
    const { CRITERIOS_PADRAO } = require('./gradingRules.js');
    const summary = buildStudentGradesSummary(memory, { email: normalizeEmail(student.email), course, cls, hoje: hoje || schoolToday() });
    if (!config.habilitado) motivos.push('Este curso está configurado para não emitir certificado.');
    if (!matricula.atual && ENDED_REASONS[matricula.motivo]) {
        motivos.push(`A matrícula nesta turma terminou em ${formatDateBr(matricula.ate)}: o aluno ${ENDED_REASONS[matricula.motivo]}.`);
    }
    if (config.exigirAprovacao) {
        if (!summary.regraAntiga) {
            if (summary.situacao !== 'aprovado') {
                motivos.push(`A situação final na turma não é "Aprovado" (hoje: ${summary.situacaoRotulo || 'sem situação'}).`);
            }
        } else {
            const concluded = fold(student.status) === 'concluido'
                || academicCalendar.isClassClosed(cls)
                || (!matricula.atual && (matricula.motivo === 'concluido' || matricula.motivo === 'turma_encerrada'));
            if (!concluded) motivos.push('O curso ainda não foi concluído: a turma não foi encerrada e o cadastro não está como "Concluído".');
        }
    }
    const frequenciaMinima = Number.isFinite(summary.frequenciaMinima) ? summary.frequenciaMinima : CRITERIOS_PADRAO.frequenciaMinima;
    const frequencia = Number.isFinite(summary.frequencia) ? summary.frequencia : null;
    if (config.exigirFrequencia && frequencia !== null && frequencia < frequenciaMinima) {
        motivos.push(`Frequência de ${frequencia}%, abaixo da mínima de ${frequenciaMinima}%.`);
    }
    return {
        elegivel: motivos.length === 0,
        motivos,
        regraAntiga: !!summary.regraAntiga,
        situacao: summary.situacao || null,
        situacaoRotulo: summary.situacaoRotulo || null,
        frequencia,
        frequenciaMinima,
        habilitado: config.habilitado,
        matricula,
    };
}

// ------------------------------------------------------------ dono
// O certificado é do aluno: pelo id (certificado novo) ou pelo e-mail, com a mesma regra
// de dono da anonimização e de Meus dados (studentEmailOwnership, gradebook.js).
function certificateOwnedBy(cert, { student, owns }) {
    if (!cert) return false;
    if (student && student.id && cert.studentId && cert.studentId === student.id) return true;
    return typeof owns === 'function' ? !!owns(cert.studentEmail, cert, 'renamed') : normalizeEmail(cert.studentEmail) === normalizeEmail(student && student.email);
}

function ownershipFor(memory, student) {
    const { studentEmailOwnership } = require('./gradebook.js');
    return studentEmailOwnership(memory, normalizeEmail(student && student.email));
}

function studentCertificates(memory, student) {
    if (!student) return [];
    const ownership = ownershipFor(memory, student);
    return list(memory && memory.certificates).filter(cert => certificateOwnedBy(cert, { student, owns: ownership.owns }));
}

// Certificado Emitido do aluno no mesmo curso e turma (o antigo, sem turma, conta para
// qualquer turma do curso).
// Chave de colisão da mesclagem de cadastros (C22): certificado não cancelado, por curso
// e turma (o mesmo par que issuedDuplicate recusa na emissão). Cancelado não colide.
function certificateMergeKey(cert) {
    if (!isPlainObject(cert) || cert.status === STATUS_REVOKED) return null;
    return `${text(cert.courseId)}::${text(cert.studentClass)}`;
}

function issuedDuplicate(memory, student, cls) {
    return studentCertificates(memory, student).find(cert => cert.status !== STATUS_REVOKED
        && text(cert.courseId) === text(cls.courseId)
        && (!text(cert.studentClass) || text(cert.studentClass) === text(cls.name))) || null;
}

// ------------------------------------------------------------ emitir
// Datas e carga horária do certificado a partir do pedido e dos padrões da matrícula.
function resolveIssueData(memory, { course, cls, matricula, input, hoje }) {
    const today = validDate(hoje) || schoolToday();
    const closedOn = academicCalendar.isClassClosed(cls) ? validDate(academicCalendar.classClosureDate(cls)) : null;
    const term = academicCalendar.termForClass(memory, cls);
    const defaultEnd = (matricula && !matricula.atual && matricula.ate) || closedOn || today;
    const defaultStart = (matricula && matricula.desde) || (term && validDate(term.inicio)) || validDate(cls && cls.desde) || null;
    const has = key => input && input[key] !== undefined;
    const dataConclusao = has('dataConclusao') && input.dataConclusao !== null && input.dataConclusao !== '' ? validDate(input.dataConclusao) : defaultEnd;
    if (!dataConclusao) return failure(400, 'Data de conclusão inválida. Use o formato AAAA-MM-DD.', { field: 'dataConclusao' });
    if (dataConclusao > today) return failure(400, 'A data de conclusão não pode ser depois de hoje.', { field: 'dataConclusao' });
    let dataInicio = defaultStart;
    if (has('dataInicio')) {
        if (input.dataInicio === null || input.dataInicio === '') dataInicio = null;
        else {
            dataInicio = validDate(input.dataInicio);
            if (!dataInicio) return failure(400, 'Data de início inválida. Use o formato AAAA-MM-DD.', { field: 'dataInicio' });
        }
    }
    if (dataInicio && dataInicio > dataConclusao) {
        if (has('dataInicio')) return failure(400, 'A data de início precisa ser antes da data de conclusão.', { field: 'dataInicio' });
        dataInicio = null;
    }
    let cargaHoraria = defaultCourseHours(course);
    if (has('cargaHoraria')) {
        const hours = input.cargaHoraria;
        if (hours === null || hours === '') cargaHoraria = null;
        else if (!Number.isInteger(hours) || hours < 0 || hours > LIMITS.cargaHorariaMax) {
            return failure(400, `A carga horária vai de 0 a ${LIMITS.cargaHorariaMax.toLocaleString('pt-BR')} horas.`, { field: 'cargaHoraria' });
        } else cargaHoraria = hours;
    }
    return { ok: true, dataConclusao, dataInicio, cargaHoraria };
}

// Fotografia do que vai impresso (D11) para o aluno, o curso e a turma.
function buildSnapshot(memory, { student, course, cls, dataInicio, dataConclusao, cargaHoraria }) {
    const template = certificateTemplate(memory, course.id);
    const texto = templateTextFor(template, cargaHoraria);
    const used = templateVariablesUsed(texto);
    const values = {
        nome: printedName(student),
        curso: text(course.name) || text(course.id),
        cargaHoraria,
        dataInicio,
        dataConclusao,
        turma: text(cls && cls.name),
        escola: template.escola,
        cidade: template.cidade,
    };
    if (used.includes('cargaHoraria') && cargaHoraria === null) {
        return failure(400, 'Informe a carga horária: o texto do certificado usa {cargaHoraria}.', { field: 'cargaHoraria' });
    }
    if (used.includes('dataInicio') && !dataInicio) {
        return failure(400, 'Informe a data de início: o texto do certificado usa {dataInicio}.', { field: 'dataInicio' });
    }
    return {
        ok: true,
        avisos: templateWarnings(texto, values),
        snapshot: {
            nomeImpresso: values.nome,
            courseName: values.curso,
            studentClass: values.turma,
            cargaHoraria,
            dataInicio,
            dataConclusao,
            schoolId: template.schoolId,
            escola: template.escola,
            cidade: template.cidade,
            titulo: template.titulo,
            textoImpresso: renderCertificateText(texto, values),
            rodapeImpresso: template.rodape,
            orientacao: template.orientacao,
            logoUrl: template.logoUrl,
            assinaturaUrl: template.assinaturaUrl,
            responsavel: template.responsavel,
            cargoResponsavel: template.cargoResponsavel,
            modeloHash: templateHash(template, texto),
        },
    };
}

// Confere, sem gravar nada, se o certificado deste aluno sairia com estas datas, esta
// carga horária e o modelo de hoje (o mesmo caminho de issueCertificate depois dos
// requisitos). O lote usa na simulação, para não prometer o que o 'confirmar' recusa.
function checkIssueData(memory, { student, course, cls, matricula = null, input = {}, hoje = null } = {}) {
    const data = resolveIssueData(memory, { course, cls, matricula, input, hoje });
    if (!data.ok) return data;
    const built = buildSnapshot(memory, { student: student || {}, course, cls, ...data });
    return built.ok ? { ok: true } : built;
}

// O que está errado no próprio pedido do lote (vale para todos os alunos): data de
// conclusão inválida ou depois de hoje, data de início inválida ou depois da conclusão
// digitada, carga horária fora do limite. Recusa o lote inteiro, em 'simular' e em
// 'confirmar'. O que depende da matrícula de cada um (conclusão padrão) fica para
// checkIssueData, aluno por aluno.
function checkBatchInput(memory, { course, cls, input = {}, hoje = null } = {}) {
    const has = key => input[key] !== undefined && input[key] !== null && input[key] !== '';
    const data = resolveIssueData(memory, { course, cls, matricula: null, input, hoje });
    if (data.ok) return { ok: true };
    const field = data.field;
    if (!field || !has(field)) return { ok: true };
    if (field === 'dataInicio' && validDate(input.dataInicio) && !has('dataConclusao')) return { ok: true };
    return data;
}

function actorEmailOf(actor) {
    if (actor && typeof actor === 'object') return normalizeEmail(actor.email) || 'admin';
    return normalizeEmail(actor) || text(actor) || 'admin';
}

// Emite um certificado (o mesmo emissor para a tela nova, o lote e a rota antiga). Só
// mexe na memória (a rota grava e registra a auditoria). input: { dataInicio,
// dataConclusao, cargaHoraria, ignorarRequisitos, justificativa }. Devolve
// { ok: true, certificate, eligibility } ou { ok: false, status, error, code, field, motivos }.
function issueCertificate(memory, { student, course, cls, input = {}, actor, loteId = null, now = Date.now(), hoje = null } = {}) {
    if (!student) return failure(404, 'Aluno não encontrado.', { code: 'student_not_found' });
    if (isAnonymizedStudent(student)) return failure(409, 'Cadastro anonimizado não recebe certificado.', { code: 'student_anonymized' });
    if (!course || !cls) return failure(404, 'Turma não encontrada.', { field: 'studentClass' });
    const today = validDate(hoje) || schoolToday();
    const eligibility = certificateEligibility(memory, { student, course, cls, hoje: today });
    if (!eligibility.matricula) return failure(400, 'O aluno não está matriculado nesta turma.', { code: 'not_enrolled', field: 'studentClass' });
    if (!eligibility.habilitado) return failure(409, 'Este curso está configurado para não emitir certificado.', { code: 'certificates_disabled' });
    const duplicate = issuedDuplicate(memory, student, cls);
    if (duplicate) {
        return failure(409, `O aluno já tem certificado emitido deste curso nesta turma (${duplicate.code}). Para emitir outro, cancele o anterior.`, { code: 'already_issued', certificateId: duplicate.id });
    }
    const override = input.ignorarRequisitos === true;
    const justificativa = text(input.justificativa);
    if (!eligibility.elegivel && !override) {
        return failure(422, `O aluno ainda não cumpre os requisitos do certificado: ${eligibility.motivos.join(' ')}`, { code: 'not_eligible', motivos: eligibility.motivos });
    }
    if (!eligibility.elegivel && (justificativa.length < LIMITS.justificativaMin || justificativa.length > LIMITS.justificativaMax)) {
        return failure(400, `Para emitir mesmo assim, escreva a justificativa (de ${LIMITS.justificativaMin} a ${LIMITS.justificativaMax} caracteres).`, { field: 'justificativa', code: 'justification_required', motivos: eligibility.motivos });
    }
    const data = resolveIssueData(memory, { course, cls, matricula: eligibility.matricula, input, hoje: today });
    if (!data.ok) return data;
    const built = buildSnapshot(memory, { student, course, cls, ...data });
    if (!built.ok) return built;
    const certificate = {
        id: newCertificateId(now),
        schemaVersion: SCHEMA_VERSION,
        code: newCertificateCode(memory),
        status: STATUS_ISSUED,
        studentEmail: normalizeEmail(student.email),
        studentId: typeof student.id === 'string' && student.id ? student.id : null,
        courseId: text(course.id),
        ...built.snapshot,
        elegibilidade: {
            elegivel: eligibility.elegivel,
            motivos: [...eligibility.motivos],
            ignorada: !eligibility.elegivel,
            justificativa: !eligibility.elegivel ? justificativa : '',
        },
        loteId: loteId || null,
        issuedAt: now,
        issuedBy: actorEmailOf(actor),
    };
    if (!Array.isArray(memory.certificates)) memory.certificates = [];
    memory.certificates.push(certificate);
    return { ok: true, certificate, eligibility, avisos: built.avisos };
}

// Cancela (com motivo; a rota antiga manda OLD_ROUTE_REASON). Devolve { ok, certificate,
// previousStatus } ou a recusa.
function revokeCertificate(cert, { actor, reason, now = Date.now() } = {}) {
    if (!cert) return failure(404, 'Certificado não encontrado.', { code: 'certificate_not_found' });
    if (cert.status === STATUS_REVOKED) return failure(409, 'Este certificado já foi cancelado.', { code: 'already_revoked' });
    const motivo = text(reason);
    if (motivo.length < LIMITS.reasonMin || motivo.length > LIMITS.reasonMax) {
        return failure(400, `Escreva o motivo do cancelamento (de ${LIMITS.reasonMin} a ${LIMITS.reasonMax} caracteres).`, { field: 'reason' });
    }
    const previousStatus = cert.status || STATUS_ISSUED;
    cert.status = STATUS_REVOKED;
    cert.revokedAt = now;
    cert.revokedBy = actorEmailOf(actor);
    cert.revokeReason = motivo;
    return { ok: true, certificate: cert, previousStatus };
}

// Certificado antigo (sem fotografia) pedido para imprimir: a fotografia sai na hora, com
// os dados de hoje (a tela avisa). O código, a situação e a emissão ficam como estavam.
function generateDocumentForOldCertificate(memory, cert, { actor, now = Date.now() } = {}) {
    if (!cert) return failure(404, 'Certificado não encontrado.', { code: 'certificate_not_found' });
    if (isNewFormat(cert)) return failure(409, 'Este certificado já tem documento.', { code: 'already_has_document' });
    if (cert.status === STATUS_REVOKED) return failure(409, 'Certificado cancelado não gera documento.', { code: 'certificate_revoked' });
    if (cert.cadastroApagado || !normalizeEmail(cert.studentEmail) || ANONYMIZED_EMAIL.test(text(cert.studentEmail))) {
        return failure(409, 'O cadastro deste aluno foi apagado ou anonimizado: não há nome para imprimir.', { code: 'holder_removed' });
    }
    const { findStudentByEmail } = require('./studentIdentity.js');
    const student = findStudentByEmail(memory, cert.studentEmail);
    if (!student) return failure(409, 'O aluno deste certificado não está mais no cadastro.', { code: 'holder_removed' });
    const course = list(memory.courses).find(item => text(item.id) === text(cert.courseId)) || { id: text(cert.courseId), name: text(cert.courseName) };
    const entry = list(memory.classes).find(cls => text(cls.courseId) === text(course.id) && enrollmentIn(student, cls));
    const cargaHoraria = defaultCourseHours(course);
    const dataConclusao = schoolDate(cert.issuedAt) || schoolToday();
    const matricula = entry ? enrollmentIn(student, entry) : null;
    const dataInicio = matricula && matricula.desde && matricula.desde <= dataConclusao ? matricula.desde : null;
    const built = buildSnapshot(memory, { student, course: { ...course, name: text(cert.courseName) || text(course.name) }, cls: entry || { name: '' }, dataInicio, dataConclusao, cargaHoraria });
    if (!built.ok) return built;
    Object.assign(cert, {
        schemaVersion: SCHEMA_VERSION,
        studentId: typeof student.id === 'string' && student.id ? student.id : null,
        ...built.snapshot,
        courseName: text(cert.courseName) || built.snapshot.courseName,
        documentoGeradoDepois: true,
        documentoGeradoEm: now,
        documentoGeradoPor: actorEmailOf(actor),
    });
    return { ok: true, certificate: cert };
}

// ------------------------------------------------------------ visões
function courseNameOf(memory, cert) {
    const course = list(memory && memory.courses).find(item => text(item.id) === text(cert.courseId));
    return text(cert.courseName) || text(course && course.name) || text(cert.courseId);
}

// Quem é o titular hoje: 'ativo', 'anonimizado' ou 'apagado' (a validação não mostra o
// nome nos dois últimos).
function holderState(cert) {
    if (cert.cadastroApagado === true || !normalizeEmail(cert.studentEmail)) return 'apagado';
    if (ANONYMIZED_EMAIL.test(text(cert.studentEmail))) return 'anonimizado';
    return 'ativo';
}

function holderName(memory, cert) {
    if (holderState(cert) !== 'ativo') return null;
    if (isNewFormat(cert)) return text(cert.nomeImpresso) || null;
    const { findStudentByEmail } = require('./studentIdentity.js');
    const student = findStudentByEmail(memory, cert.studentEmail);
    return student && !isAnonymizedStudent(student) ? (printedName(student) || null) : null;
}

function schoolNameOf(memory, cert) {
    if (isNewFormat(cert) && text(cert.escola)) return text(cert.escola);
    return certificateTemplate(memory, cert.courseId).escola || null;
}

// Validação pública (D14): sem e-mail, sem quem emitiu e sem o motivo do cancelamento.
function publicCertificateView(memory, cert) {
    const state = holderState(cert);
    return {
        valido: cert.status !== STATUS_REVOKED,
        situacao: cert.status === STATUS_REVOKED ? STATUS_REVOKED : STATUS_ISSUED,
        codigo: text(cert.code),
        nome: holderName(memory, cert),
        nomeDisponivel: state === 'ativo',
        curso: courseNameOf(memory, cert),
        cargaHoraria: Number.isInteger(cert.cargaHoraria) ? cert.cargaHoraria : null,
        dataConclusao: validDate(cert.dataConclusao),
        escola: schoolNameOf(memory, cert),
        emitidoEm: schoolDate(cert.issuedAt),
        formatoAntigo: !isNewFormat(cert),
    };
}

// O aluno vê os dele (Emitido e Cancelado, com o motivo genérico).
function studentCertificateView(memory, cert) {
    const revoked = cert.status === STATUS_REVOKED;
    return {
        id: cert.id,
        codigo: text(cert.code),
        situacao: revoked ? STATUS_REVOKED : STATUS_ISSUED,
        curso: courseNameOf(memory, cert),
        turma: text(cert.studentClass) || null,
        cargaHoraria: Number.isInteger(cert.cargaHoraria) ? cert.cargaHoraria : null,
        dataInicio: validDate(cert.dataInicio),
        dataConclusao: validDate(cert.dataConclusao),
        emitidoEm: schoolDate(cert.issuedAt),
        formatoAntigo: !isNewFormat(cert),
        temDocumento: !revoked && isNewFormat(cert) && holderState(cert) === 'ativo',
        ...(revoked ? { motivoCancelamento: STUDENT_REVOKED_TEXT } : {}),
    };
}

// Linha do painel (ficha e tela da turma).
function adminCertificateView(memory, cert) {
    const revoked = cert.status === STATUS_REVOKED;
    const state = holderState(cert);
    return {
        id: cert.id,
        codigo: text(cert.code),
        situacao: revoked ? STATUS_REVOKED : STATUS_ISSUED,
        courseId: text(cert.courseId),
        curso: courseNameOf(memory, cert),
        turma: text(cert.studentClass) || null,
        nome: isNewFormat(cert) ? (text(cert.nomeImpresso) || null) : holderName(memory, cert),
        studentId: cert.studentId || null,
        cargaHoraria: Number.isInteger(cert.cargaHoraria) ? cert.cargaHoraria : null,
        dataInicio: validDate(cert.dataInicio),
        dataConclusao: validDate(cert.dataConclusao),
        emitidoEm: schoolDate(cert.issuedAt),
        emitidoPor: text(cert.issuedBy) || null,
        loteId: cert.loteId || null,
        formatoAntigo: !isNewFormat(cert),
        temDocumento: !revoked && isNewFormat(cert) && state === 'ativo',
        titular: state,
        elegibilidade: isPlainObject(cert.elegibilidade) ? cert.elegibilidade : null,
        ...(revoked ? { canceladoEm: cert.revokedAt || null, canceladoPor: text(cert.revokedBy) || null, motivoCancelamento: text(cert.revokeReason) || null } : {}),
        // O do cadastro mesclado que tinha outro do mesmo curso e turma (merge, abaixo).
        ...(cert.archived === true ? { arquivadoNaMesclagem: true } : {}),
    };
}

// QR code em SVG (a mesma figura de web/src/components/ui/QrCode.jsx: margem de 4
// módulos, preto sobre branco), para a impressão não depender da tela.
const QR_MARGIN = 4;
function qrSvg(rows) {
    const modules = Array.isArray(rows) ? rows.length : 0;
    if (!modules) return null;
    const total = modules + QR_MARGIN * 2;
    let d = '';
    rows.forEach((row, y) => {
        const line = String(row);
        let x = 0;
        while (x < line.length) {
            if (line[x] !== '1') { x += 1; continue; }
            let end = x;
            while (end < line.length && line[end] === '1') end += 1;
            d += `M${x + QR_MARGIN} ${y + QR_MARGIN}h${end - x}v1h-${end - x}z`;
            x = end;
        }
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR code da validação do certificado"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${d}" fill="#000000"/></svg>`;
}

// Endereço de validação: o endereço da sala (roomAddress, contrato C10 do P4; o nome
// iclass.local entra quando o mDNS estiver 'ativo') + /validar/<código>.
function validationInfo(cert, address) {
    const base = address && address.studentUrl ? String(address.studentUrl).replace(/\/+$/, '') : null;
    const nameBase = address && address.mdnsState === 'ativo' && address.nameUrl ? String(address.nameUrl).replace(/\/+$/, '') : null;
    const code = text(cert.code);
    return {
        codigo: code,
        url: base ? `${base}/validar/${encodeURIComponent(code)}` : null,
        endereco: base,
        nomeUrl: nameBase ? `${nameBase}/validar` : null,
        texto: VALIDATION_HINT,
    };
}

// Documento para imprimir (painel e aluno): a fotografia, o modelo guardado, a validação
// e o QR. null quando não há documento (formato antigo, cancelado ou titular removido).
function certificateDocument(memory, cert, { address = null } = {}) {
    if (!cert || !isNewFormat(cert) || cert.status === STATUS_REVOKED || holderState(cert) !== 'ativo') return null;
    const validation = validationInfo(cert, address);
    let qr = null;
    if (validation.url) {
        try {
            const encoded = encodeQr(validation.url);
            qr = { version: encoded.version, size: encoded.size, rows: encoded.rows };
        } catch (error) {
            qr = null;
        }
    }
    const current = certificateTemplate(memory, cert.courseId);
    const currentHash = templateHash(current, templateTextFor(current, Number.isInteger(cert.cargaHoraria) ? cert.cargaHoraria : null));
    return {
        certificado: {
            id: cert.id,
            codigo: text(cert.code),
            situacao: STATUS_ISSUED,
            nome: text(cert.nomeImpresso),
            curso: courseNameOf(memory, cert),
            turma: text(cert.studentClass) || null,
            cargaHoraria: Number.isInteger(cert.cargaHoraria) ? cert.cargaHoraria : null,
            dataInicio: validDate(cert.dataInicio),
            dataConclusao: validDate(cert.dataConclusao),
            emitidoEm: schoolDate(cert.issuedAt),
            escola: text(cert.escola) || null,
            cidade: text(cert.cidade) || null,
            documentoGeradoDepois: cert.documentoGeradoDepois === true,
        },
        modelo: {
            titulo: text(cert.titulo) || DEFAULT_TITLE,
            orientacao: orientationOf(cert.orientacao),
            texto: text(cert.textoImpresso),
            rodape: text(cert.rodapeImpresso),
            logoUrl: text(cert.logoUrl),
            assinaturaUrl: text(cert.assinaturaUrl),
            responsavel: text(cert.responsavel),
            cargoResponsavel: text(cert.cargoResponsavel),
            modeloAtualDiferente: !!cert.modeloHash && cert.modeloHash !== currentHash,
        },
        validacao: validation,
        qr,
        qrSvg: qr ? qrSvg(qr.rows) : null,
        // Fuso da escola (settings.timezone) para a data do rodapé "Gerado por ... em"
        // (printDocument, C5 do P4): a impressão não usa o fuso do navegador.
        fuso: schoolTimeZone(),
    };
}

// Padrões que a tela mostra antes de emitir (turma): datas, carga horária, modelo.
function issueDefaults(memory, { course, cls, hoje = null }) {
    const template = certificateTemplate(memory, course.id);
    const cargaHoraria = defaultCourseHours(course);
    const texto = templateTextFor(template, cargaHoraria);
    const closedOn = academicCalendar.isClassClosed(cls) ? validDate(academicCalendar.classClosureDate(cls)) : null;
    const term = academicCalendar.termForClass(memory, cls);
    return {
        dataConclusao: closedOn || validDate(hoje) || schoolToday(),
        dataInicio: (term && validDate(term.inicio)) || validDate(cls && cls.desde) || null,
        cargaHoraria,
        turmaEncerrada: academicCalendar.isClassClosed(cls),
        modelo: {
            titulo: template.titulo,
            texto,
            orientacao: template.orientacao,
            variaveis: templateVariablesUsed(texto),
            avisos: templateWarnings(texto, { turma: text(cls && cls.name), escola: template.escola, cidade: template.cidade }),
        },
    };
}

// ------------------------------------------------------------ ciclo de vida (handler)
function scrubWith(textValue, { names, emails, matriculas, replacement }) {
    if (typeof textValue !== 'string' || !textValue) return textValue;
    const { scrubReason } = require('./studentLifecycle.js');
    return scrubReason(textValue, { emails, names, matriculas, replacement, foldAccents: true });
}

function ownedByAluno(cert, aluno) {
    if (!cert || !aluno) return false;
    if (aluno.id && cert.studentId && cert.studentId === aluno.id) return true;
    return typeof aluno.owns === 'function' && !!aluno.owns(cert.studentEmail, cert, 'renamed');
}

// Nome impresso, nomes e matrículas do cadastro e dos cadastros mesclados nele (aluno.names
// e aluno.matriculas do contexto; C22, rodada 3).
function scrubTargets(cert, aluno) {
    const student = (aluno && aluno.student) || {};
    return {
        names: [cert.nomeImpresso, ...(Array.isArray(aluno && aluno.names) ? aluno.names : [student.name, student.nomeSocial])],
        emails: (aluno && aluno.emails) || [],
        matriculas: Array.isArray(aluno && aluno.matriculas) ? [...aluno.matriculas] : [student.matricula],
    };
}

// Elegibilidade sem a justificativa escrita pela equipe (apagar de vez).
function withoutFreeText(elegibilidade) {
    if (!isPlainObject(elegibilidade) || !text(elegibilidade.justificativa)) return elegibilidade;
    return { ...elegibilidade, justificativa: PURGED_TEXT };
}

// Entradas da auditoria dos certificados do aluno apagado: a justificativa (detalhes de
// certificate_issued) e o motivo (certificate_revoked) viram PURGED_TEXT. O resto da
// entrada (código, turma, lote, motivos calculados, situação) fica.
const CERTIFICATE_AUDIT_ACTIONS = Object.freeze(['certificate_issued', 'certificate_revoked']);
function purgeCertificateAuditTexts(memory, certificateIds) {
    if (!certificateIds.size || !Array.isArray(memory.auditLogs)) return 0;
    let changed = 0;
    memory.auditLogs.forEach((entry, index) => {
        if (!entry || !CERTIFICATE_AUDIT_ACTIONS.includes(entry.action)) return;
        const details = isPlainObject(entry.details) ? entry.details : null;
        if (!details || !certificateIds.has(details.certificateId)) return;
        const next = { ...entry };
        if (text(entry.reason)) next.reason = PURGED_TEXT;
        if (isPlainObject(details.elegibilidade) && text(details.elegibilidade.justificativa)) {
            next.details = { ...details, elegibilidade: withoutFreeText(details.elegibilidade) };
        }
        if (next.reason === entry.reason && next.details === entry.details) return;
        memory.auditLogs[index] = next;
        changed += 1;
    });
    return changed;
}

// Registro do certificado na ficha do aluno (GET /api/admin/student/academic, permissão
// page.students) para quem NÃO tem students.certificates (professor, Coordenação,
// Professor auxiliar): o registro vai com o mesmo formato, mas sem o texto interno da
// escola (justificativa do "emitir mesmo assim", que pode ter dado de saúde, e motivo do
// cancelamento) nem o hash do modelo e quem gerou o documento. Quem tem
// students.certificates (administrador e Secretaria) recebe o registro inteiro.
const STAFF_HIDDEN = Object.freeze(['modeloHash', 'documentoGeradoPor', 'revokeReason']);
function certificateRecordWithoutInternalText(item) {
    if (!isPlainObject(item)) return item;
    const copy = { ...item };
    STAFF_HIDDEN.forEach(key => { delete copy[key]; });
    if (isPlainObject(copy.elegibilidade)) {
        const { justificativa, ...elegibilidade } = copy.elegibilidade;
        copy.elegibilidade = elegibilidade;
    }
    return copy;
}

// Registro do certificado na cópia de Meus dados do aluno (exportSection abaixo).
const STUDENT_EXPORT_HIDDEN = Object.freeze(['modeloHash', 'documentoGeradoPor']);
function studentExportRecord(item) {
    const copy = { ...item };
    STUDENT_EXPORT_HIDDEN.forEach(key => { delete copy[key]; });
    if (isPlainObject(copy.elegibilidade)) {
        const { justificativa, ...elegibilidade } = copy.elegibilidade;
        copy.elegibilidade = elegibilidade;
    }
    if (copy.revokeReason) copy.revokeReason = STUDENT_REVOKED_TEXT;
    return copy;
}

studentData.registerStudentDataHandler({
    collection: 'certificates',
    label: 'Certificados',
    replaceCore: true,
    // Anonimizar: o certificado fica com o pseudônimo. O antigo (sem fotografia) fica
    // exatamente como o bloco de hoje deixava (só o e-mail troca); o novo troca também o
    // nome impresso e tira o nome do texto impresso, da justificativa e do motivo.
    anonymize(memory, aluno, pseudonimo) {
        if (!Array.isArray(memory.certificates)) return undefined;
        memory.certificates = memory.certificates.map(item => {
            if (!ownedByAluno(item, aluno)) return item;
            if (!isNewFormat(item)) return { ...item, studentEmail: pseudonimo.email };
            const targets = { ...scrubTargets(item, aluno), replacement: pseudonimo.name };
            const next = { ...item, studentEmail: pseudonimo.email, studentId: null, nomeImpresso: pseudonimo.name };
            next.textoImpresso = scrubWith(item.textoImpresso, targets);
            if (isPlainObject(item.elegibilidade)) next.elegibilidade = { ...item.elegibilidade, justificativa: scrubWith(item.elegibilidade.justificativa, targets) };
            if (item.revokeReason) next.revokeReason = scrubWith(item.revokeReason, targets);
            return next;
        });
        return undefined;
    },
    // Apagar de vez: o registro fica sem dado pessoal (D12), e o código continua conferível.
    // O texto livre da equipe (justificativa e motivo do cancelamento) não passa pelo
    // scrub do nome: vira PURGED_TEXT, aqui e nas entradas certificate_issued e
    // certificate_revoked destes certificados na auditoria (achadas pelo certificateId,
    // porque a trilha do aluno já ficou sem o e-mail dele antes dos handlers).
    purge(memory, aluno) {
        if (!Array.isArray(memory.certificates)) return undefined;
        // Instante em ms, como toda data dos registros (nomes_e_formatos.datas do plano).
        const at = Date.now();
        const purgedIds = new Set();
        memory.certificates = memory.certificates.map(item => {
            if (!ownedByAluno(item, aluno)) return item;
            if (item.id) purgedIds.add(item.id);
            const next = { ...item, studentEmail: '', cadastroApagado: true, cadastroApagadoEm: at };
            if (isNewFormat(item)) {
                next.studentId = null;
                next.nomeImpresso = PURGED_NAME;
                next.textoImpresso = null;
            }
            if (isPlainObject(item.elegibilidade)) next.elegibilidade = withoutFreeText(item.elegibilidade);
            if (text(item.revokeReason)) next.revokeReason = PURGED_TEXT;
            return next;
        });
        purgeCertificateAuditTexts(memory, purgedIds);
        return undefined;
    },
    // Meus dados: a versão do administrador é a de hoje (o registro inteiro, menos senha e
    // sessão; undefined deixa a seção de hoje). A do aluno sai dos mesmos registros (a
    // mesma posse dos e-mails da seção de hoje), sem o que é só da escola (desenho P4,
    // lgpd_meus_dados_anonimizacao): o hash do modelo, a justificativa do "emitir mesmo
    // assim" e quem gerou o documento depois; o motivo do cancelamento vira o texto que a
    // rota do aluno mostra ('Cancelado pela escola.'). O certificado antigo, que não tem
    // nenhum desses campos, sai exatamente como antes.
    exportSection(memory, aluno, audience) {
        if (audience !== 'aluno') return undefined;
        const { cleanExportRecord } = require('./studentDataExport.js');
        return list(memory && memory.certificates)
            .filter(item => typeof aluno.owns === 'function' && aluno.owns(item.studentEmail, item, 'renamed'))
            .map(item => cleanExportRecord(studentExportRecord(item), 'aluno'));
    },
    // Mesclar cadastros (P4-S4): os certificados do 'sai' passam para o 'fica'. Regra de
    // colisão do registro (certificateMergeKey; coleção sem versões): o certificado válido
    // do 'sai' do mesmo curso e turma de um do 'fica' fica arquivado (archived,
    // archivedAt) com mergedFrom, mas não é cancelado: o papel impresso continua
    // conferível pelo código (D12). A ficha mostra que ele veio do cadastro mesclado
    // (adminCertificateView.arquivadoNaMesclagem), e a prévia avisa, para a escola decidir
    // se cancela. mergedFrom sem o e-mail do 'sai' (sairia junto com ele). Antes da
    // rodada 3 do C22 o arquivamento era desligado e só o mergedFrom marcava a colisão.
    merge(memory, fica, sai) {
        if (!Array.isArray(memory.certificates)) return;
        const { records } = studentData.mergeOwnedRecords(memory.certificates, {
            isFica: record => ownedByAluno(record, fica),
            isSai: record => ownedByAluno(record, sai),
            keyOf: certificateMergeKey,
            reassign: record => {
                record.studentEmail = fica.email;
                if (isNewFormat(record) || record.studentId) record.studentId = fica.id || null;
            },
            origin: { studentId: sai.id },
        });
        memory.certificates = records;
    },
    // Religar depois de restaurar backup: só o certificado novo que já guarda um id de
    // aluno (o antigo, sem studentId, não é reescrito em boot nenhum).
    relink(memory, idsPorEmail) {
        const withId = list(memory && memory.certificates).filter(item => typeof item.studentId === 'string' && item.studentId);
        return studentData.relinkRecordsByEmail(memory, withId, idsPorEmail);
    },
});

module.exports = {
    certificateMergeKey,
    SCHEMA_VERSION,
    STATUS_ISSUED,
    STATUS_REVOKED,
    CODE_ALPHABET,
    CODE_PATTERN,
    OLD_CODE_PATTERN,
    LIMITS,
    DEFAULT_TITLE,
    DEFAULT_TEXT,
    DEFAULT_TEXT_WITHOUT_HOURS,
    ORIENTATIONS,
    TEMPLATE_VARIABLES,
    VALIDATION_HINT,
    PURGED_NAME,
    PURGED_TEXT,
    STUDENT_REVOKED_TEXT,
    OLD_ROUTE_REASON,
    COURSE_CONFIG_DEFAULTS,
    newCertificateCode,
    newBatchId,
    normalizeCertificateCode,
    isNewFormat,
    findCertificateByCode,
    findCertificateById,
    courseCertificateConfig,
    parseCourseCertificateConfig,
    defaultCourseHours,
    certificateTemplate,
    renderCertificateText,
    templateVariablesUsed,
    templateWarnings,
    enrollmentIn,
    classCertificateStudents,
    certificateEligibility,
    certificateOwnedBy,
    studentCertificates,
    issueCertificate,
    checkIssueData,
    checkBatchInput,
    revokeCertificate,
    generateDocumentForOldCertificate,
    publicCertificateView,
    studentCertificateView,
    adminCertificateView,
    certificateRecordWithoutInternalText,
    certificateDocument,
    issueDefaults,
    holderState,
    qrSvg,
    formatDateBr,
};
