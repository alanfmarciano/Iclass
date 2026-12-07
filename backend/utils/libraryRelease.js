// Material da Biblioteca que espera a liberação do módulo (fase 4, A2 / G3-L2, L4U).
//
// O pacote de curso importado para dentro de um curso que já existe (coursePackageTarget.js)
// chega com as apostilas bloqueadas em cada turma, mas o PDF da apostila e os anexos dela
// vão para a Biblioteca do módulo, que não olha a liberação: sem esta regra, o aluno baixava
// o PDF de uma apostila que ainda aparece como "Bloqueado pelo instrutor". Por isso cada item
// que essa importação grava para os alunos leva liberarComModulos, a lista dos lugares em que
// ele espera: o id do módulo novo dele ou, para o item que entrou no curso sem módulo
// (moduleId ''), '' seguido de todos os módulos novos. Ele só aparece para a turma quando uma
// apostila do módulo está liberada para ela.
//
// Regras:
// - o item espera só enquanto está onde a importação o pôs: o módulo atual dele (moduleId)
//   precisa estar na lista ('' = sem módulo). Item que a equipe levou para outro módulo, ou
//   para o curso sem módulo, segue só as regras de sempre da Biblioteca. Com módulo, espera a
//   apostila desse módulo; sem módulo, a de qualquer módulo da lista;
// - as apostilas do módulo são as que a turma vê: a versão "só desta turma" (variante, em
//   contentOverrides.materials) de uma apostila conta no lugar dela, e a turma com estrutura
//   própria (contentOverrides.structure) usa as apostilas do módulo nessa estrutura; sem o
//   módulo nela, o item continua esperando (os alunos da turma não veem as apostilas dele);
// - vale a liberação da turma inteira (releasedItems da turma; a apostila sem registro conta
//   como liberada, como no leitor: a turma criada depois da importação vê o material). A
//   liberação só para um grupo ou para um aluno libera a apostila, mas não o material: a lista
//   da Biblioteca é a da turma (/api/student/library não diz qual aluno pede);
// - módulo que saiu do curso, ou que não tem apostila, não segura o item (não há o que
//   liberar);
// - item sem liberarComModulos (todo item de antes desta versão, os que o professor envia e
//   os da importação como curso novo) não muda;
// - a regra vale para a lista do aluno, para o download do arquivo e para os materiais de
//   apoio que o aluno vê na tarefa, porque todos passam por visibleLibraryEntries
//   (studentLibrary.js). A equipe vê tudo: a Biblioteca do painel não usa a regra, e a tela
//   de tarefas pede visibleLibraryEntries com { equipe: true } (o material de apoio escolhido
//   antes da liberação aparece para o aluno junto com a apostila).
function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function unitsOf(module) {
    if (!isPlainObject(module)) return [];
    if (Array.isArray(module.units)) return module.units;
    return Array.isArray(module.items) ? module.items : [];
}

function apostilaKeysOf(module) {
    return unitsOf(module)
        .filter(unit => isPlainObject(unit) && typeof unit.apostilaKey === 'string' && unit.apostilaKey.trim())
        .map(unit => unit.apostilaKey.trim());
}

function findModule(structure, id) {
    return (Array.isArray(structure) ? structure : []).find(item => isPlainObject(item) && String(item.id) === id) || null;
}

function overridesOf(cls) {
    return isPlainObject(cls) && isPlainObject(cls.contentOverrides) ? cls.contentOverrides : {};
}

// A chave que a turma vê no lugar da apostila: a da variante "só desta turma", se houver (o
// mesmo mapeamento de classContent.effectiveStructure).
function classMaterialKey(cls, key) {
    const materials = overridesOf(cls).materials;
    const entry = isPlainObject(materials) ? materials[key] : undefined;
    const variant = typeof entry === 'string' ? entry : (isPlainObject(entry) && typeof entry.key === 'string' ? entry.key : '');
    return variant || key;
}

// Os módulos que o item espera agora (lista de ids), ou null quando ele não espera nada.
function waitingModules(entry) {
    if (!isPlainObject(entry) || !Array.isArray(entry.liberarComModulos)) return null;
    const places = entry.liberarComModulos.filter(id => typeof id === 'string');
    const current = typeof entry.moduleId === 'string' ? entry.moduleId : '';
    if (!places.includes(current)) return null; // a equipe mudou o item de lugar
    const ids = current ? [current] : places.filter(Boolean);
    return ids.length ? ids : null;
}

// Filtro de uma turma: devolve waits(entry), que diz se o item ainda espera a liberação nela.
// context: { courseId, studentClass, cls (a turma, se quem chama já tem), memory (padrão: o
// banco carregado) }. Turma que não existe: o item espera.
function releaseWaitFilter({ courseId, studentClass, cls = null, memory = null } = {}) {
    const data = memory || require('../database.js').memory;
    const cid = String(courseId === undefined || courseId === null ? '' : courseId);
    const className = String(studentClass || '');
    let state = null;
    const load = () => {
        if (state) return state;
        const course = (Array.isArray(data.courses) ? data.courses : []).find(item => isPlainObject(item) && String(item.id) === cid);
        const turma = cls || (Array.isArray(data.classes) ? data.classes : [])
            .find(item => isPlainObject(item) && String(item.name || '') === className && String(item.courseId || '') === cid);
        const own = turma && Array.isArray(overridesOf(turma).structure) ? overridesOf(turma).structure : null;
        state = {
            courseStructure: course && Array.isArray(course.structure) ? course.structure : [],
            own,
            turma,
            released: turma && isPlainObject(turma.releasedItems) ? turma.releasedItems : {},
        };
        return state;
    };
    return entry => {
        const modules = waitingModules(entry);
        if (!modules) return false;
        const { courseStructure, own, turma, released } = load();
        let holding = false;
        for (const id of modules) {
            const inCourse = findModule(courseStructure, id);
            const inClass = own ? findModule(own, id) : inCourse;
            const keys = apostilaKeysOf(inClass || inCourse);
            if (!keys.length) continue;
            holding = true;
            if (!turma || (own && !inClass)) continue;
            if (keys.some(key => released[classMaterialKey(turma, key)] !== false)) return false;
        }
        return holding;
    };
}

// O item ainda espera a liberação nesta turma? (um item só; para uma lista, releaseWaitFilter)
function waitsForRelease(entry, context = {}) {
    return releaseWaitFilter(context)(entry);
}

module.exports = { releaseWaitFilter, waitsForRelease };
