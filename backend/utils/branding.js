// Fase I.1 — Identidade white-label: campos, defaults e herança Curso → Escola → Sistema.

// Chaves de identidade visual (valem em Sistema, Escola e Curso).
const BRANDING_KEYS = [
    'displayName', 'shortName', 'logoLightUrl', 'logoDarkUrl', 'faviconUrl', 'monogram',
    'primaryColor', 'secondaryColor', 'themeMode', 'palettePreset', 'interfacePreset',
    'accentColor', 'successColor', 'warningColor', 'dangerColor',
    'radius', 'density', 'fontHeading', 'fontBody', 'fontScale',
    'loginLayout', 'loginBgUrl', 'loginBgColor', 'loginWelcome',
    'termStudent', 'termClass', 'termCourse', 'termTeacher', 'locale',
    'certLogoUrl', 'certFooter', 'customCss',
    // Modelo do certificado (B16 / P4-S11, FUN-07): título, texto com as variáveis
    // ({nome}, {curso}, {cargaHoraria}, {dataInicio}, {dataConclusao}, {turma}, {escola},
    // {cidade}) e orientação da folha. Vazio herda; sem nada, utils/certificates.js usa o
    // padrão ('Certificado', o texto padrão e 'paisagem').
    'certTitle', 'certText', 'certOrientation',
];
const CERT_ORIENTATIONS = Object.freeze(['paisagem', 'retrato']);
const CERT_TITLE_MAX = 80;
const CERT_TEXT_MAX = 2000;
const BOOLEAN_KEYS = ['hideVendorMark'];
const INTERFACE_PRESETS = Object.freeze(['premium', 'lumen']);
const INTERFACE_PRESET_SET = new Set(INTERFACE_PRESETS);
const SAVED_THEME_VALUE_KEYS = Object.freeze([
    'primaryColor', 'secondaryColor', 'themeMode', 'palettePreset', 'interfacePreset',
    'accentColor', 'successColor', 'warningColor', 'dangerColor',
    'radius', 'density', 'fontHeading', 'fontBody', 'fontScale',
    'loginLayout', 'loginBgUrl', 'loginBgColor', 'customCss',
]);
const MAX_SAVED_THEMES = 24;

// Dados institucionais (só existem no nível Escola).
const INSTITUTIONAL_KEYS = [
    'tradeName', 'legalName', 'registrationId', 'address', 'cityState', 'zip',
    'phone', 'email', 'website', 'directorName', 'directorRole', 'signatureUrl',
];

// Padrão de fábrica (nível mais baixo da herança).
const DEFAULT_BRANDING = {
    displayName: 'IClass',
    shortName: 'IC',
    primaryColor: '#ef4444',
    secondaryColor: '',
    themeMode: 'auto',
    interfacePreset: 'premium',
    radius: 'padrao',
    density: 'confortavel',
    fontHeading: 'Inter',
    fontBody: 'Inter',
    fontScale: 'padrao',
    loginLayout: 'centralizado',
    termStudent: 'aluno',
    termClass: 'turma',
    termCourse: 'curso',
    termTeacher: 'instrutor',
    locale: 'pt-BR',
    hideVendorMark: false,
};

function brandingError(code, field, message) {
    return { code, field, message };
}

function validateSavedThemes(savedThemes) {
    if (!Array.isArray(savedThemes)) return brandingError('INVALID_SAVED_THEMES', 'savedThemes', 'savedThemes deve ser uma lista.');
    if (savedThemes.length > MAX_SAVED_THEMES) return brandingError('INVALID_SAVED_THEMES', 'savedThemes', `Salve no máximo ${MAX_SAVED_THEMES} temas.`);
    for (const entry of savedThemes) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return brandingError('INVALID_SAVED_THEMES', 'savedThemes', 'Cada tema salvo deve ser um objeto.');
        const id = String(entry.id || '').trim();
        const name = String(entry.name || '').trim();
        if (!id || id.length > 80) return brandingError('INVALID_SAVED_THEMES', 'savedThemes', 'Tema salvo com identificador inválido.');
        if (!name || name.length > 60) return brandingError('INVALID_SAVED_THEMES', 'savedThemes', 'O nome do tema deve ter entre 1 e 60 caracteres.');
        if (!entry.values || typeof entry.values !== 'object' || Array.isArray(entry.values)) return brandingError('INVALID_SAVED_THEMES', 'savedThemes', `O tema "${name}" não possui configurações válidas.`);
        if (entry.values.interfacePreset !== undefined) {
            const preset = String(entry.values.interfacePreset).trim();
            if (!INTERFACE_PRESET_SET.has(preset)) return brandingError('INVALID_SAVED_THEMES', 'savedThemes', `O tema "${name}" possui uma interface inválida.`);
        }
    }
    return null;
}

function validateBrandingPatch(body) {
    if (!body || typeof body !== 'object') return null;
    if (body.interfacePreset !== undefined) {
        const value = String(body.interfacePreset).trim();
        if (value !== '' && !INTERFACE_PRESET_SET.has(value)) {
            return brandingError('INVALID_INTERFACE_PRESET', 'interfacePreset', `interfacePreset inválido. Use ${INTERFACE_PRESETS.join(', ')} ou deixe vazio para herdar.`);
        }
    }
    if (body.savedThemes !== undefined) {
        const themesError = validateSavedThemes(body.savedThemes);
        if (themesError) return themesError;
    }
    return validateCertificateTemplate(body);
}

// Modelo do certificado (B16): texto simples, nos tamanhos que cabem na folha.
function validateCertificateTemplate(body) {
    const textOf = value => (value === undefined || value === null ? '' : String(value).trim());
    if (body.certOrientation !== undefined && textOf(body.certOrientation) !== '' && !CERT_ORIENTATIONS.includes(textOf(body.certOrientation))) {
        return brandingError('INVALID_CERT_ORIENTATION', 'certOrientation', 'Orientação do certificado inválida. Use paisagem, retrato ou deixe vazio para herdar.');
    }
    if (body.certTitle !== undefined && (typeof body.certTitle === 'object' || textOf(body.certTitle).length > CERT_TITLE_MAX)) {
        return brandingError('INVALID_CERT_TITLE', 'certTitle', `O título do certificado pode ter até ${CERT_TITLE_MAX} caracteres.`);
    }
    if (body.certText !== undefined && (typeof body.certText === 'object' || textOf(body.certText).length > CERT_TEXT_MAX)) {
        return brandingError('INVALID_CERT_TEXT', 'certText', `O texto do certificado pode ter até ${CERT_TEXT_MAX.toLocaleString('pt-BR')} caracteres.`);
    }
    return null;
}

function normalizeSavedThemes(savedThemes) {
    return savedThemes.map(entry => {
        const values = {};
        SAVED_THEME_VALUE_KEYS.forEach(key => {
            if (entry.values[key] !== undefined) values[key] = String(entry.values[key]).trim();
        });
        return {
            id: String(entry.id).trim(),
            name: String(entry.name).trim(),
            createdAt: String(entry.createdAt || '').trim(),
            values,
        };
    });
}

// Identidade visual inválida no pedido do painel (Identidade da instituição e da escola):
// responde 400 { error, code, field } e devolve true; válida, devolve false sem responder.
// Única definição (fase 4, F1c; ENG-11, decisão D12 do G5): era uma cópia em
// routes/common.js e outra no cadastro de escolas (routes/adminSchools.js, antes no
// admin.js). A do curso (rejectInvalidCourseBranding, em adminCourses.js) é outra regra:
// recusa também o que não é objeto e responde com success: false.
function rejectInvalidBranding(res, body) {
    const validationError = validateBrandingPatch(body);
    if (!validationError) return false;
    res.status(400).json({ error: validationError.message, code: validationError.code, field: validationError.field });
    return true;
}

function extractBranding(body) {
    const out = {};
    if (!body || typeof body !== 'object') return out;
    const validationError = validateBrandingPatch(body);
    if (validationError) {
        const error = new Error(validationError.message);
        error.status = 400;
        error.code = validationError.code;
        error.field = validationError.field;
        throw error;
    }
    BRANDING_KEYS.forEach(k => { if (body[k] !== undefined) out[k] = String(body[k]).trim(); });
    BOOLEAN_KEYS.forEach(k => { if (body[k] !== undefined) out[k] = !!body[k]; });
    if (body.savedThemes !== undefined) out.savedThemes = normalizeSavedThemes(body.savedThemes);
    return out;
}

function extractInstitutional(body) {
    const out = {};
    if (!body || typeof body !== 'object') return out;
    INSTITUTIONAL_KEYS.forEach(k => { if (body[k] !== undefined) out[k] = String(body[k]).trim(); });
    return out;
}

// Primeiro valor não-vazio entre os níveis (Curso → Escola → Sistema → padrão).
function pickCascade(key, course, school, global) {
    const chain = [course && course.branding, school && school.branding, global, DEFAULT_BRANDING];
    for (const src of chain) {
        if (!src || src[key] === undefined || src[key] === null || src[key] === '') continue;
        if (key === 'interfacePreset') {
            const value = String(src[key]).trim();
            if (INTERFACE_PRESET_SET.has(value)) return value;
            continue;
        }
        return src[key];
    }
    return DEFAULT_BRANDING[key] !== undefined ? DEFAULT_BRANDING[key] : '';
}

// Calcula a identidade efetiva de um curso, com os dados institucionais da escola.
function resolveEffectiveBranding({ global, school, course }) {
    const effective = {};
    [...BRANDING_KEYS, ...BOOLEAN_KEYS].forEach(k => { effective[k] = pickCascade(k, course, school, global); });
    return {
        ...effective,
        schoolId: (course && course.schoolId) || (school && school.id) || null,
        schoolName: (school && (school.name || (school.info && school.info.tradeName))) || '',
        institution: (school && school.info) || {},
    };
}

// Identidade efetiva de um curso (ou de uma escola) como GET /api/branding devolve: a do
// sistema (com os nomes antigos de campo), a da escola e a do curso. Usada também pelo
// boletim (studentReport.js), para o cabeçalho sair com a escola do curso DO BOLETIM, e
// não com a do curso aberto no painel (C5 do P4).
function effectiveBrandingFor(memory, { courseId = '', schoolId = '' } = {}) {
    const g = (memory && memory.branding) || {};
    const global = { ...g, displayName: g.displayName || g.name || g.institutionName, primaryColor: g.primaryColor || g.color, logoLightUrl: g.logoLightUrl || g.logoUrl };
    const course = courseId ? ((memory && memory.courses) || []).find(c => c.id === courseId) || null : null;
    const resolvedSchoolId = (course && course.schoolId) || schoolId || null;
    const school = resolvedSchoolId ? ((memory && memory.schools) || []).find(s => s.id === resolvedSchoolId) || null : null;
    return { effective: resolveEffectiveBranding({ global, school, course }), course, school };
}

module.exports = {
    BRANDING_KEYS,
    CERT_ORIENTATIONS,
    CERT_TITLE_MAX,
    CERT_TEXT_MAX,
    BOOLEAN_KEYS,
    INTERFACE_PRESETS,
    SAVED_THEME_VALUE_KEYS,
    MAX_SAVED_THEMES,
    INSTITUTIONAL_KEYS,
    DEFAULT_BRANDING,
    validateBrandingPatch,
    rejectInvalidBranding,
    extractBranding,
    extractInstitutional,
    resolveEffectiveBranding,
    effectiveBrandingFor,
};
