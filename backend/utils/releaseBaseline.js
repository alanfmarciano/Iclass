// Marca de nascimento da liberação da turma (fase 3, B13 / P4-S9, D8 do P4).
//
// Turma que nasce depois desta atualização (Nova turma em Turmas, turma modelo de um pacote
// de curso, Duplicar curso e as turmas da primeira instalação) guarda
// classes[].releaseBaseline = { at (ISO), origem }. O que ela recebe ao nascer (as apostilas
// liberadas por padrão, ou as liberações copiadas da turma de origem) não passa pelo
// interruptor de Materiais e não tem entrada na auditoria, mas também não é "liberado antes
// do histórico": o relatório "Liberações de material" usa a marca para dar o nome certo a
// essas linhas. Turma sem a marca é de antes desta atualização (banco do 281029f e backups
// antigos): nada a migrar.
//
// Sem require: database.js (primeira instalação) e coursePackage.js usam sem ciclo.

// turma_nova: Nova turma e primeira instalação; pacote: turma modelo do pacote importado;
// copia: turma levada pelo Duplicar curso.
const RELEASE_BASELINE_ORIGINS = Object.freeze(['turma_nova', 'pacote', 'copia']);

// Marca a turma que nasce agora. Devolve a própria turma.
function markReleaseBaseline(cls, origem, at = Date.now()) {
    if (!cls || typeof cls !== 'object') return cls;
    if (!RELEASE_BASELINE_ORIGINS.includes(origem)) throw new Error(`origem de liberação inválida: ${origem}`);
    const when = new Date(typeof at === 'number' ? at : Date.parse(at));
    cls.releaseBaseline = { at: (Number.isFinite(when.getTime()) ? when : new Date()).toISOString(), origem };
    return cls;
}

// A marca lida de volta ({ at (ms), origem }), ou null na turma de antes desta atualização
// (ou com a marca estragada).
function readReleaseBaseline(cls) {
    const mark = cls && cls.releaseBaseline;
    if (!mark || typeof mark !== 'object' || Array.isArray(mark)) return null;
    if (!RELEASE_BASELINE_ORIGINS.includes(mark.origem)) return null;
    const at = typeof mark.at === 'number' ? mark.at : Date.parse(mark.at);
    if (!Number.isFinite(at)) return null;
    return { at, origem: mark.origem };
}

module.exports = { RELEASE_BASELINE_ORIGINS, markReleaseBaseline, readReleaseBaseline };
