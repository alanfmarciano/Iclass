// Primeiros passos e assistente de primeiro uso (fase 3, A21 / P6-S7: UXI-04, OPS-09;
// D17 e D18 do desenho do P6).
//
// O cartão "Primeiros passos" do painel é calculado do próprio dado (nunca fica
// desatualizado): oito itens, cada um com feito/pendente, o texto curto e o lugar do painel
// onde se resolve. O cartão some quando tudo está feito ou quando o administrador clica em
// "Ocultar" (settings.setup.primeirosPassosOcultosEm). Só aparece:
// - completo para o administrador pleno (é a configuração da instalação: só ele vê os itens
//   de sistema, backup e Termos, e só ele oculta o cartão); os outros papéis do painel
//   recebem os itens das telas que abrem (A21 ajuste 1, contrato da rota no desenho);
// - numa instalação que nasceu vazia nesta versão (setup.origem 'instalacao-nova'). O banco
//   que já estava em uso ('migrada', como o do Alan) nunca vê o cartão nem o assistente,
//   nem depois de restaurar o backup dele numa instalação nova (setupState.mergeRestoredSetup).
//
// O assistente /bem-vindo aparece depois do primeiro acesso (setup.administradorEm) e
// enquanto setup.assistenteConcluidoEm não existir; "Pular o assistente" também grava
// assistenteConcluidoEm (com assistentePulado).
//
// Curso de exemplo (D18): o pacote exemplos/curso-exemplo.iclass-curso.zip, gerado por
// scripts/release/montar-exemplo.js no formato do pacote de curso (P4-S14), só existe se o
// pacote de release o levar (pergunta P-F3 ao Alan: enquanto ele não disser sim, não vai, e
// o botão "Carregar curso de exemplo" não aparece). ICLASS_EXEMPLO_CURSO aponta outro
// arquivo (testes e conferência).

const fs = require('fs');
const path = require('path');
const runtimePaths = require('../runtimePaths.js');
const { setupSettings } = require('./setupState.js');
const { latestPublished } = require('./legalDocuments.js');
const { isAnonymizedStudent } = require('./students.js');
const license = require('./license.js');

const EXAMPLE_COURSE_RELATIVE = path.join('exemplos', 'curso-exemplo.iclass-curso.zip');
// Nomes de fábrica da instituição (o seed da instalação limpa, o do modo demonstração e o
// padrão de utils/branding.js): enquanto o nome for um destes, o item "escola" fica pendente.
const DEFAULT_INSTITUTION_NAMES = Object.freeze(['Minha instituição', 'IClass'].map(name => foldName(name)));
const CHECKLIST_ITEM_IDS = Object.freeze(['escola', 'curso', 'turma', 'alunos', 'material', 'backup', 'termos', 'endereco']);
const WIZARD_STEPS = Object.freeze(['instituicao', 'curso', 'pessoas', 'sala']);

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function foldName(value) {
    return String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function list(value) {
    return Array.isArray(value) ? value.filter(Boolean) : [];
}

function activeCourse(course) {
    return isPlainObject(course) && course.deleted !== true && course.status !== 'deleted' && course.status !== 'inactive' && !course.deletedAt;
}

function storedSettings(memory) {
    return memory && isPlainObject(memory.config) && isPlainObject(memory.config.settings) ? memory.config.settings : {};
}

// O nome próprio da instituição: a marca do sistema (displayName) ou o nome de alguma
// escola, fora dos nomes de fábrica; null enquanto não há.
function institutionName(memory) {
    const branding = isPlainObject(memory && memory.branding) ? memory.branding : {};
    const brandName = [branding.displayName, branding.name, branding.institutionName].find(value => typeof value === 'string' && value.trim());
    if (brandName && !DEFAULT_INSTITUTION_NAMES.includes(foldName(brandName))) return brandName.trim();
    const school = list(memory && memory.schools).find(item => typeof item.name === 'string' && item.name.trim() && !DEFAULT_INSTITUTION_NAMES.includes(foldName(item.name)));
    return school ? school.name.trim() : null;
}

// A instituição já tem nome próprio.
function institutionNamed(memory) {
    return !!institutionName(memory);
}

function activeCourseIds(memory) {
    return new Set(list(memory && memory.courses).filter(activeCourse).map(course => String(course.id)));
}

function activeClasses(memory) {
    const courses = activeCourseIds(memory);
    return list(memory && memory.classes).filter(cls => courses.has(String(cls.courseId)));
}

// Algum aluno com cadastro em uso (não anonimizado).
function hasStudents(memory) {
    return list(memory && memory.students).some(student => student.email && !isAnonymizedStudent(student));
}

// Algum material à vista dos alunos: item liberado numa turma de curso ativo, ou item da
// biblioteca de um curso ativo que não está escondido.
function hasReleasedMaterial(memory) {
    if (activeClasses(memory).some(cls => isPlainObject(cls.releasedItems) && Object.values(cls.releasedItems).some(value => value === true))) return true;
    const courses = activeCourseIds(memory);
    return list(memory && memory.library).some(entry => courses.has(String(entry.courseId)) && entry.hidden !== true);
}

// Destino externo do backup configurado (settings.backup.destino, H4b). settings.js carrega
// o banco: a leitura é tardia para este módulo continuar puro nos testes.
function backupDestinationSet(memory) {
    const { backupSettings } = require('./settings.js');
    return !!backupSettings(storedSettings(memory)).destino;
}

function termsPublished(memory) {
    return !!latestPublished(memory, 'termos') && !!latestPublished(memory, 'privacidade');
}

function exampleCourseFile(env = process.env) {
    const custom = String(env.ICLASS_EXEMPLO_CURSO || '').trim();
    return custom ? path.resolve(custom) : path.join(runtimePaths.PROJECT_ROOT, EXAMPLE_COURSE_RELATIVE);
}

// O pacote do curso de exemplo está nesta instalação? (arquivo comum, não vazio)
function exampleCourseAvailable(file = exampleCourseFile()) {
    try {
        const stat = fs.statSync(file);
        return stat.isFile() && stat.size > 0;
    } catch (error) {
        return false;
    }
}

// Os oito itens, na ordem do cartão. network: { recommended } de utils/networkAddresses.js
// (o endereço que os alunos usam); sem ele, o item "endereco" fica pendente.
function checklistItems(memory, { network = null } = {}) {
    const classes = activeClasses(memory);
    const recommended = network && network.recommended;
    return [
        {
            id: 'escola',
            feito: institutionNamed(memory),
            titulo: 'Dê o nome da sua instituição',
            texto: 'O nome e a logo aparecem na tela de entrada, nos documentos impressos e nos certificados.',
            link: '/identidade',
            acao: 'Abrir Identidade',
            // Só quem grava o nome da instituição (POST /api/branding pede branding.manage);
            // schools.scope abre a Identidade da escola, mas não dá o nome que o item confere.
            permissao: 'branding.manage',
        },
        {
            id: 'curso',
            feito: activeCourseIds(memory).size > 0,
            titulo: 'Crie o primeiro curso',
            texto: 'O curso reúne os módulos, as apostilas e as avaliações.',
            link: '/turmas',
            acao: 'Abrir Turmas',
            permissao: 'page.classes',
        },
        {
            id: 'turma',
            feito: classes.length > 0,
            titulo: 'Crie a primeira turma',
            texto: 'Cada turma tem os seus alunos, a chamada e as provas.',
            link: '/turmas',
            acao: 'Abrir Turmas',
            permissao: 'page.classes',
        },
        {
            id: 'alunos',
            feito: hasStudents(memory),
            titulo: 'Cadastre os alunos',
            texto: 'Cadastre um por um ou deixe a turma aberta para os alunos se cadastrarem pelo celular.',
            link: '/alunos',
            acao: 'Abrir Alunos',
            permissao: 'page.students',
        },
        {
            id: 'material',
            feito: hasReleasedMaterial(memory),
            titulo: 'Libere o primeiro material',
            texto: 'Apostilas e arquivos liberados aparecem para os alunos da turma.',
            link: '/materiais',
            acao: 'Abrir Materiais',
            permissao: 'page.materials',
        },
        {
            id: 'backup',
            feito: backupDestinationSet(memory),
            titulo: 'Escolha onde guardar a cópia do backup',
            texto: 'Hoje o backup fica só neste computador. Um pendrive ou HD externo protege os dados se o computador quebrar.',
            link: '/sistema',
            acao: 'Abrir Sistema',
            sistema: true,
        },
        {
            id: 'termos',
            feito: termsPublished(memory),
            titulo: 'Publique os Termos de Uso e a Política de Privacidade',
            texto: 'Os alunos leem e aceitam os dois no primeiro acesso.',
            link: '/lgpd',
            acao: 'Abrir Privacidade',
            sistema: true,
        },
        {
            id: 'endereco',
            feito: !!(recommended && recommended.kind === 'rede'),
            titulo: 'Ligue este computador à rede da sala',
            texto: 'Os alunos entram pelo endereço da sala (ou pelo QR code), no mesmo Wi-Fi deste computador.',
            link: '/endereco',
            acao: 'Ver endereço da sala',
            permissao: 'page.dashboard',
        },
    ];
}

// GET /api/admin/setup/checklist. Devolve { itens, feitos, total, oculto, concluido,
// mostrar, podeOcultar, assistentePendente, licencaPendente, origem, cursoExemplo:
// { disponivel } }. licencaPendente (A21b / P6-S10): a instalação nova ainda não aceitou
// a licença de uso (o administrador foi criado pelo caminho antigo, com a senha temporária
// da admin@local, sem passar pelo /primeiro-acesso, ou a instalação nova foi levada a
// outro computador pelo restaurar da backup-cli, que traz o assistente concluído mas não a
// licença deste computador); o painel leva o administrador a /bem-vindo, que pede o aceite
// antes de tudo, mesmo com o assistente já concluído. Só o administrador pleno recebe true.
// - O administrador pleno recebe os oito itens, pode ocultar o cartão e é quem passa pelo
//   assistente e carrega o curso de exemplo.
// - Os outros papéis do painel (professor, Coordenação, Secretaria...) recebem os itens
//   que não são de sistema (backup e Termos ficam só com o administrador, contrato da rota
//   no desenho do P6) e, desses, só os da tela que a conta abre (canAccess(permissão)):
//   o professor não recebe "Dê o nome da sua instituição", que ele não resolve. Eles não
//   ocultam o cartão (o "Ocultar" do administrador vale para todos), não passam pelo
//   assistente e não carregam o curso de exemplo.
// Em todos os casos o cartão só aparece na instalação nova (setup.origem
// 'instalacao-nova'), enquanto houver item pendente e o administrador não o ocultou.
function setupChecklist(memory, { fullAdmin = false, canAccess = null, network = null, exampleAvailable = false } = {}) {
    const setup = setupSettings(memory);
    const novaInstalacao = setup.origem === 'instalacao-nova';
    const oculto = !!setup.primeirosPassosOcultosEm;
    const allowed = item => {
        if (fullAdmin) return true;
        if (item.sistema) return false;
        return typeof canAccess === 'function' && !!item.permissao && canAccess(item.permissao) === true;
    };
    const itens = checklistItems(memory, { network }).filter(allowed).map(({ permissao, sistema, ...item }) => item);
    const feitos = itens.filter(item => item.feito).length;
    const concluido = feitos === itens.length;
    return {
        itens,
        feitos,
        total: itens.length,
        oculto,
        concluido,
        mostrar: novaInstalacao && !oculto && !concluido && itens.length > 0,
        podeOcultar: !!fullAdmin,
        assistentePendente: !!fullAdmin && novaInstalacao && !!setup.administradorEm && !setup.assistenteConcluidoEm,
        licencaPendente: !!fullAdmin && novaInstalacao && license.licenseAcceptanceRequired(memory),
        origem: setup.origem,
        cursoExemplo: { disponivel: !!fullAdmin && !!exampleAvailable },
    };
}

// POST /api/admin/setup/wizard: aplica a ação em settings.setup (seção protegida) e diz o
// que mudou. { changed, action (de auditoria) | null, details }.
// - 'concluir' | 'pular': assistenteConcluidoEm (e assistentePulado) quando ainda não há; o
//   nome da instituição do passo 1 (a marca ou a escola, fora dos nomes de fábrica) vira o
//   "Licenciado para" de settings.install quando ainda não há (A21b / P6-S10);
// - 'aceitar-licenca' (A21b): o aceite da licença de uso, quando a instalação nova ainda não
//   aceitou (settings.install.licenca, ação eula_accepted); email é a conta que aceita. Com
//   o assistente já concluído (instalação nova restaurada noutro computador), o nome da
//   instituição já gravado vira o "Licenciado para" no aceite, quando ainda não há;
// - 'ocultar-primeiros-passos': primeirosPassosOcultosEm quando ainda não há;
// - 'mostrar-primeiros-passos': tira primeirosPassosOcultosEm.
// As ações que gravam settings.install devolvem saveSchemaMeta: true (a cópia em
// schemaMeta.instalacao vai na mesma gravação).
function applyWizardAction(memory, acao, { passosFeitos = [], now = Date.now(), email = null } = {}) {
    if (!isPlainObject(memory.config)) memory.config = {};
    if (!isPlainObject(memory.config.settings)) memory.config.settings = {};
    const settings = memory.config.settings;
    const current = isPlainObject(settings.setup) ? settings.setup : {};
    const state = setupSettings(memory);
    if (acao === 'concluir' || acao === 'pular') {
        if (state.assistenteConcluidoEm) return { changed: false, action: null };
        const pulado = acao === 'pular';
        const passos = WIZARD_STEPS.filter(step => passosFeitos.includes(step));
        settings.setup = { ...current, assistenteConcluidoEm: now, assistentePulado: pulado };
        const licenciadoPara = state.origem === 'instalacao-nova' ? license.setLicensedToIfMissing(memory, institutionName(memory)) : null;
        return {
            changed: true,
            action: 'setup_completed',
            details: { passosFeitos: passos, pulado, ...(licenciadoPara ? { licenciadoPara } : {}) },
            saveSchemaMeta: !!licenciadoPara,
        };
    }
    if (acao === 'aceitar-licenca') {
        if (!license.licenseAcceptanceRequired(memory)) return { changed: false, action: null };
        const accepted = license.recordLicenseAcceptance(memory, { email, now });
        if (!accepted.changed) return { changed: false, action: null };
        // Com o assistente já concluído, o nome da instituição que já existe vira o "Licenciado
        // para" no aceite, quando ainda não há (A21b, ajuste 1): a instalação nova levada a
        // outro computador pelo restaurar da backup-cli chega com o assistente concluído (do
        // backup) e sem a licença, que é deste computador. Com o assistente ainda por fazer,
        // quem grava é o concluir ou o pular (o passo 1 ainda pode trocar o nome).
        const licenciadoPara = fillLicensedToFromInstitution(memory);
        return {
            changed: true,
            action: 'eula_accepted',
            details: { versao: accepted.versao, origem: 'assistente', ...(licenciadoPara ? { licenciadoPara } : {}) },
            saveSchemaMeta: true,
        };
    }
    if (acao === 'ocultar-primeiros-passos') {
        if (state.primeirosPassosOcultosEm) return { changed: false, action: null };
        settings.setup = { ...current, primeirosPassosOcultosEm: now };
        return { changed: true, action: 'setup_checklist_dismissed', details: undefined };
    }
    if (acao === 'mostrar-primeiros-passos') {
        if (!state.primeirosPassosOcultosEm && current.primeirosPassosOcultosEm === undefined) return { changed: false, action: null };
        const next = { ...current };
        delete next.primeirosPassosOcultosEm;
        settings.setup = next;
        return { changed: true, action: 'setup_checklist_restored', details: undefined };
    }
    return { changed: false, action: null };
}

// O "Licenciado para" a partir do nome que a instituição já tem (A21b, ajustes 1 e 2:
// CRIT-12). Só na instalação nova (setup.origem 'instalacao-nova': o banco do Alan, 'migrada',
// nunca é tocado), com a licença já aceita, o assistente já concluído ou pulado, o campo
// ainda vazio e a instituição com nome próprio (fora dos nomes de fábrica). Quem chama:
// - o aceite da licença com o assistente já concluído (applyWizardAction 'aceitar-licenca');
// - salvar o nome em Identidade (POST /api/branding) ou numa escola (Escolas: criar e
//   editar): o assistente pulado sem nome, com o nome dado depois pelos Primeiros passos;
// - a restauração (gancho 'protectedConfig' de database.js): a instalação nova que passou
//   pelo /primeiro-acesso (licença aceita, sem nome) e recebeu o backup de outro computador
//   pela backup-cli, com o assistente concluído e o nome da instituição.
// Nunca troca um "Licenciado para" que já existe (a licença foi dada a uma instituição).
// Grava a seção e a cópia em schemaMeta.instalacao (quem chama grava 'config' e
// 'schemaMeta'). Devolve o nome gravado ou null.
function fillLicensedToFromInstitution(memory) {
    const state = setupSettings(memory);
    if (state.origem !== 'instalacao-nova' || !state.assistenteConcluidoEm) return null;
    if (!license.acceptedLicense(memory)) return null;
    return license.setLicensedToIfMissing(memory, institutionName(memory));
}

// Código do curso de exemplo: curso_exemplo, curso_exemplo_2, ... (sem repetir um curso
// existente nem um excluído que está em Cursos excluídos).
function exampleCourseIds(max = 9) {
    return Array.from({ length: max }, (unused, index) => (index === 0 ? 'curso_exemplo' : `curso_exemplo_${index + 1}`));
}

module.exports = {
    CHECKLIST_ITEM_IDS,
    DEFAULT_INSTITUTION_NAMES,
    EXAMPLE_COURSE_RELATIVE,
    WIZARD_STEPS,
    applyWizardAction,
    checklistItems,
    exampleCourseAvailable,
    exampleCourseFile,
    exampleCourseIds,
    fillLicensedToFromInstitution,
    institutionName,
    institutionNamed,
    setupChecklist,
};
