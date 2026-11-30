// Licença de uso do IClass e avisos de terceiros (fase 3, A21b / P6-S10: OPS-21, CRIT-12;
// D21 do desenho do P6). Sem trava nem chave: a instalação nova aceita a licença no
// primeiro acesso, a instituição do assistente vira o "Licenciado para" e os textos ficam
// abertos a qualquer um em /licencas (página do React) e /iclass-licencas.txt.
//
// settings.install (seção protegida, contrato C5) ganha, além de id e criadaEm (A1):
// - licenciadoPara: o nome da instituição informado no assistente de primeiro uso;
// - licenca: { versao, aceitaEm (ms), aceitaPor (e-mail da conta), sha256 (do texto
//   aceito, com fim de linha LF) }.
// As instalações que já estavam em uso (setup.origem 'migrada', como a do Alan) não pedem
// o aceite. A cópia em schemaMeta.instalacao (normalização '2026-11-p6-instalacao-sempre')
// também guarda os dois campos (null quando ainda não há), para a versão 281029f não os
// apagar ao salvar Configurações nem trocá-los pelos de outro backup: quem grava os campos
// usa as funções daqui, que atualizam a seção e a cópia juntas (e grava 'config' e
// 'schemaMeta').
//
// Textos: LICENSE.txt e THIRD_PARTY_NOTICES.txt na pasta do programa. O pacote de release
// leva os dois (scripts/release/montar-pacote.js). Na pasta do git (modo desenvolvimento)
// os avisos saem do mesmo gerador do pacote (scripts/release/licencas.js, npm run
// licencas), uma vez por processo; sem ele, o texto diz como gerar.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const runtimePaths = require('../runtimePaths.js');

const LICENSE_FILE_NAME = 'LICENSE.txt';
const NOTICES_FILE_NAME = 'THIRD_PARTY_NOTICES.txt';
// Campos da licença em settings.install (e na cópia em schemaMeta.instalacao).
const INSTALL_LICENSE_FIELDS = Object.freeze(['licenciadoPara', 'licenca']);
const LICENSED_TO_MIN = 2;
const LICENSED_TO_MAX = 120;
const VERSION_LINE = /^\s*Vers[aã]o desta licen[cç]a:\s*([^\s(]+)/im;
const NOTICES_MISSING_TEXT = 'Os avisos de terceiros não estão nesta pasta do IClass. Na pasta de desenvolvimento, gere o arquivo com: npm run licencas';

let noticesCache = null;

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalizeText(text) {
    return String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function sha256(text) {
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

// A versão declarada na linha "Versão desta licença: N" do LICENSE.txt. Sem a linha (texto
// trocado à mão), um código tirado do conteúdo, para o aceite continuar dizendo qual texto foi.
function licenseVersion(text) {
    const normalized = normalizeText(text);
    const match = VERSION_LINE.exec(normalized);
    return match ? match[1].replace(/[.,;]+$/, '') : `texto-${sha256(normalized).slice(0, 8)}`;
}

// { texto, versao, sha256, disponivel } da licença desta pasta do programa.
function licenseInfo({ root = runtimePaths.PROJECT_ROOT } = {}) {
    let texto = '';
    try {
        texto = normalizeText(fs.readFileSync(path.join(root, LICENSE_FILE_NAME), 'utf8'));
    } catch (err) {
        texto = '';
    }
    if (!texto.trim()) return { texto: '', versao: null, sha256: null, disponivel: false };
    return { texto, versao: licenseVersion(texto), sha256: sha256(texto), disponivel: true };
}

// Avisos de terceiros: o arquivo do pacote (ou o que npm run licencas gravou); senão, na
// pasta do git, o gerador do pacote (uma vez por processo, uns 30 ms, com sucesso ou não);
// senão, o aviso de como gerar. { texto, disponivel, origem: 'arquivo'|'gerado'|null }.
function thirdPartyNotices({ root = runtimePaths.PROJECT_ROOT, generate = null } = {}) {
    try {
        const text = normalizeText(fs.readFileSync(path.join(root, NOTICES_FILE_NAME), 'utf8'));
        if (text.trim()) return { texto: text, disponivel: true, origem: 'arquivo' };
    } catch (err) { /* sem o arquivo: tenta gerar */ }
    const cacheable = root === runtimePaths.PROJECT_ROOT && typeof generate !== 'function';
    if (cacheable && noticesCache) return noticesCache;
    let result = { texto: NOTICES_MISSING_TEXT, disponivel: false, origem: null };
    try {
        const generator = typeof generate === 'function' ? generate : defaultNoticesGenerator(root);
        const text = generator ? normalizeText(generator()) : '';
        if (text.trim()) result = { texto: text, disponivel: true, origem: 'gerado' };
    } catch (err) {
        result = { texto: NOTICES_MISSING_TEXT, disponivel: false, origem: null };
    }
    // Guarda também a falha (uma vez por processo): a rota é pública e, sem a guarda, cada
    // pedido varreria node_modules de novo. Depois do npm run licencas o arquivo gravado é
    // lido antes do cache, então gerar o arquivo continua valendo sem reiniciar.
    if (cacheable) noticesCache = result;
    return result;
}

// O gerador de scripts/release/licencas.js existe só na pasta do git (o pacote não leva
// scripts/, mas leva o THIRD_PARTY_NOTICES.txt pronto).
function defaultNoticesGenerator(root) {
    const script = path.join(root, 'scripts', 'release', 'licencas.js');
    if (!fs.existsSync(script)) return null;
    return () => require(script).noticesFor().text;
}

// O texto de /iclass-licencas.txt: a licença do IClass e, depois, os avisos de terceiros.
function licensesText(options = {}) {
    const license = licenseInfo(options);
    const notices = thirdPartyNotices(options);
    const rule = '#'.repeat(78);
    return [
        'LICENÇAS DO ICLASS',
        '',
        'Este arquivo traz a licença de uso do IClass e, depois dela, os avisos das bibliotecas de',
        'código aberto que ele usa.',
        '',
        rule,
        '',
        license.disponivel ? license.texto.trim() : 'O arquivo LICENSE.txt não está nesta pasta do IClass.',
        '',
        rule,
        '',
        notices.texto.trim(),
        '',
    ].join('\n');
}

function settingsOf(memory) {
    if (!isPlainObject(memory.config)) memory.config = {};
    if (!isPlainObject(memory.config.settings)) memory.config.settings = {};
    return memory.config.settings;
}

function installOf(memory) {
    const settings = settingsOf(memory);
    if (!isPlainObject(settings.install)) settings.install = {};
    return settings.install;
}

// A cópia em schemaMeta.instalacao acompanha a seção: id e criadaEm são da normalização de
// todo boot (migrations/index.js ensureInstallIdentity); aqui só os campos da licença, com
// null para "ainda não há" (a chave presente diz que a cópia vale).
function mirrorLicenseFields(memory) {
    const install = installOf(memory);
    if (!isPlainObject(memory.schemaMeta)) memory.schemaMeta = { aplicadas: [], atualizacoes: [] };
    const current = isPlainObject(memory.schemaMeta.instalacao) ? memory.schemaMeta.instalacao : {};
    const next = { ...current };
    if (typeof install.id === 'string' && install.id.trim() && next.id === undefined) next.id = install.id;
    if (Number.isFinite(install.criadaEm) && next.criadaEm === undefined) next.criadaEm = install.criadaEm;
    INSTALL_LICENSE_FIELDS.forEach(key => {
        next[key] = install[key] === undefined || install[key] === null ? null : structuredClone(install[key]);
    });
    memory.schemaMeta.instalacao = next;
}

// Leitura tolerante de settings.install.licenca: { versao, aceitaEm, aceitaPor } ou null.
function acceptedLicense(memory) {
    const settings = memory && isPlainObject(memory.config) && isPlainObject(memory.config.settings) ? memory.config.settings : {};
    const install = isPlainObject(settings.install) ? settings.install : {};
    const licenca = isPlainObject(install.licenca) ? install.licenca : null;
    if (!licenca || !Number.isFinite(licenca.aceitaEm) || licenca.aceitaEm <= 0) return null;
    return {
        versao: typeof licenca.versao === 'string' && licenca.versao ? licenca.versao : null,
        aceitaEm: licenca.aceitaEm,
        aceitaPor: typeof licenca.aceitaPor === 'string' && licenca.aceitaPor ? licenca.aceitaPor : null,
    };
}

// A instalação ainda precisa aceitar a licença? Só a instalação nova (setup.origem não é
// 'migrada') que ainda não aceitou. O banco que já estava em uso nunca é perguntado.
function licenseAcceptanceRequired(memory) {
    const settings = memory && isPlainObject(memory.config) && isPlainObject(memory.config.settings) ? memory.config.settings : {};
    const setup = isPlainObject(settings.setup) ? settings.setup : {};
    if (setup.origem === 'migrada') return false;
    return !acceptedLicense(memory);
}

// Grava o aceite em settings.install.licenca (e na cópia). Já aceita: nada muda (o aceite
// é da instalação, uma vez). Devolve { changed, versao }.
function recordLicenseAcceptance(memory, { email, now = Date.now(), license = licenseInfo() } = {}) {
    if (acceptedLicense(memory)) return { changed: false, versao: acceptedLicense(memory).versao };
    const install = installOf(memory);
    install.licenca = {
        versao: license.versao || 'desconhecida',
        aceitaEm: now,
        aceitaPor: String(email || '').trim().toLowerCase() || null,
        ...(license.sha256 ? { sha256: license.sha256 } : {}),
    };
    mirrorLicenseFields(memory);
    return { changed: true, versao: install.licenca.versao };
}

// Nome curto e limpo para o "Licenciado para" (2 a 120 caracteres) ou null.
function cleanLicensedTo(value) {
    const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().replace(/\s+/g, ' ') : '';
    if (text.length < LICENSED_TO_MIN) return null;
    return text.slice(0, LICENSED_TO_MAX).trim();
}

// O "Licenciado para" vem do nome da instituição do assistente. Só grava quando ainda não
// há (a licença foi dada a uma instituição; renomear a marca depois não a troca).
// Devolve o nome gravado ou null.
function setLicensedToIfMissing(memory, name) {
    const install = installOf(memory);
    if (cleanLicensedTo(install.licenciadoPara)) return null;
    const value = cleanLicensedTo(name);
    if (!value) return null;
    install.licenciadoPara = value;
    mirrorLicenseFields(memory);
    return value;
}

function resetCacheForTests() {
    noticesCache = null;
}

module.exports = {
    INSTALL_LICENSE_FIELDS,
    LICENSE_FILE_NAME,
    LICENSED_TO_MAX,
    NOTICES_FILE_NAME,
    NOTICES_MISSING_TEXT,
    acceptedLicense,
    cleanLicensedTo,
    licenseAcceptanceRequired,
    licenseInfo,
    licenseVersion,
    licensesText,
    mirrorLicenseFields,
    recordLicenseAcceptance,
    resetCacheForTests,
    setLicensedToIfMissing,
    thirdPartyNotices,
};
