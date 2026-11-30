// Liberações de material da turma (fase 3, B13 / P4-S9; D8 do P4, FUN-12).
//
// Liberar e esconder apostila e gabarito pelo interruptor de Materiais (POST
// /api/admin/release-item) passa a ficar na auditoria: content_released quando o item fica
// visível e content_hidden quando deixa de ficar (categoria 'content'), só quando o estado
// que a turma (ou o aluno) vê muda. O gabarito que volta a ficar bloqueado sozinho ao
// preparar uma nova aplicação da prova também grava content_hidden, com details.motivo
// 'nova_aplicacao' (lockAnswerKeyForNewApplication). A liberação pelo agendamento já gravava
// content_release_auto (utils/examSchedule.js). O relatório "Liberações de material"
// (utils/reportDefinitions.js) lê essas três ações; o que foi liberado antes desta
// atualização não tem data e aparece só com o estado de hoje ("liberado antes do
// histórico"): inventar uma data para o passado seria pior.
//
// Turma que nasce depois desta atualização guarda releaseBaseline (utils/releaseBaseline.js):
// o que ela recebeu ao nascer aparece no relatório com o nome certo, e não como "antes do
// histórico".
//
// A prova online (chave Avaliacao_) fica de fora: ela abre por aplicação (preparar, iniciar
// e encerrar já vão para a trilha da prova).
//
// O estado que vale é o de getReleasedItemsForClass (middlewares.js): a apostila sem
// registro conta como liberada, o gabarito sem registro como bloqueado, e a liberação de
// um aluno passa por cima da da turma.
const { effectiveStructure } = require('./classContent.js');
const { recordAudit } = require('./audit.js');
const { RELEASE_BASELINE_ORIGINS, markReleaseBaseline, readReleaseBaseline } = require('./releaseBaseline.js');

const RELEASE_AUDIT_ACTIONS = Object.freeze(['content_released', 'content_hidden', 'content_release_auto']);

function text(value) {
    return String(value === undefined || value === null ? '' : value).trim();
}

// Item de material (apostila ou gabarito); a prova online não.
function isMaterialReleaseKey(itemKey) {
    const key = text(itemKey);
    return !!key && !key.startsWith('Avaliacao_');
}

function structureOf(cls) {
    if (!cls) return [];
    const effective = effectiveStructure(cls.courseId, cls.name);
    return (effective && Array.isArray(effective.structure)) ? effective.structure : [];
}

// Itens liberáveis da turma, na ordem da estrutura efetiva dela: a apostila e o gabarito
// de cada unidade. [{ key, tipo: 'Apostila' | 'Gabarito', titulo, modulo }].
function releasableItems(cls) {
    const items = [];
    const seen = new Set();
    structureOf(cls).forEach((module, moduleIndex) => {
        const moduleName = text(module && (module.name || module.title)) || `Módulo ${moduleIndex + 1}`;
        ((module && (module.units || module.items)) || []).forEach(unit => {
            if (!unit || typeof unit !== 'object') return;
            const unitName = text(unit.name || unit.title);
            const push = (key, tipo) => {
                if (!key || seen.has(key)) return;
                seen.add(key);
                items.push({ key, tipo, titulo: unitName || key, modulo: moduleName });
            };
            push(text(unit.apostilaKey), 'Apostila');
            if (text(unit.avaliacaoKey)) push(`Gabarito_${text(unit.avaliacaoKey)}`, 'Gabarito');
        });
    });
    return items;
}

// Tipo e título de um item da turma (o nome da unidade); item que saiu da estrutura fica
// com a própria chave.
function releaseItemInfo(cls, itemKey, items = null) {
    const key = text(itemKey);
    const found = (items || releasableItems(cls)).find(item => item.key === key);
    if (found) return { tipo: found.tipo, titulo: found.titulo };
    return { tipo: key.startsWith('Gabarito_') ? 'Gabarito' : 'Apostila', titulo: key };
}

// Grava content_released ou content_hidden quando o estado do item mudou (before e after
// são o que a turma, ou o aluno, via antes e vê agora). Devolve a entrada ou null.
// chaves: as outras chaves que mudaram junto (a família do gabarito). motivo: por que o
// item mudou sem o interruptor ('nova_aplicacao': o gabarito travado ao preparar uma nova
// aplicação da prova, routes/adminExamConfig.js). group ({ id, nome, conjunto }): a
// liberação de um grupo da turma (P5-S5), com details.groupId como a rota do grupo grava.
function recordMaterialRelease(memory, { req, cls, itemKey, studentEmail = '', group = null, before, after, chaves = [], motivo = '' }) {
    if (!cls || !isMaterialReleaseKey(itemKey)) return null;
    if (!!before === !!after) return null;
    const info = releaseItemInfo(cls, itemKey);
    const email = group ? '' : text(studentEmail).toLowerCase();
    const others = (Array.isArray(chaves) ? chaves : []).filter(key => key && key !== itemKey);
    return recordAudit(memory, {
        req,
        action: after ? 'content_released' : 'content_hidden',
        category: 'content',
        courseId: cls.courseId || null,
        studentClass: cls.name,
        ...(email ? { studentEmail: email } : {}),
        field: itemKey,
        oldValue: before ? 'Liberado' : 'Bloqueado',
        newValue: after ? 'Liberado' : 'Bloqueado',
        details: {
            itemKey,
            titulo: info.titulo,
            tipo: info.tipo,
            para: group ? 'grupo' : (email ? 'aluno' : 'turma'),
            ...(group ? { groupId: group.id, grupo: text(group.nome), conjunto: text(group.conjunto) } : {}),
            ...(others.length ? { chaves: [itemKey, ...others] } : {}),
            ...(text(motivo) ? { motivo: text(motivo) } : {}),
        },
    });
}

module.exports = {
    RELEASE_AUDIT_ACTIONS,
    RELEASE_BASELINE_ORIGINS,
    markReleaseBaseline,
    readReleaseBaseline,
    isMaterialReleaseKey,
    releasableItems,
    releaseItemInfo,
    recordMaterialRelease,
};
