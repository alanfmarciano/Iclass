// Material da Biblioteca que espera a liberação do módulo (fase 4, A2 / G3-L2, L4U).
//
// O pacote de curso importado para dentro de um curso que já existe (coursePackageTarget.js)
// chega com as apostilas bloqueadas em cada turma, mas o PDF da apostila e os anexos dela
// vão para a Biblioteca do módulo, que não olha a liberação: sem esta regra, o aluno baixava
// o PDF de uma apostila que ainda aparece como "Bloqueado pelo instrutor". Por isso cada item
// que essa importação grava para os alunos leva liberarComModulos (ids de módulos do curso:
// o módulo novo do item; o item sem módulo, todos os módulos novos) e só aparece para a turma
// quando uma apostila de um desses módulos está liberada para ela.
//
// Regras:
// - vale a liberação da turma inteira (releasedItems da turma; a apostila sem registro conta
//   como liberada, como no leitor: a turma criada depois da importação vê o material). A
//   liberação só para um grupo ou para um aluno libera a apostila, mas não o material;
// - o módulo procurado é o da estrutura do curso. Módulo que saiu do curso, ou que não tem
//   apostila, não segura o item (não há o que liberar): o item volta a seguir só as regras
//   de sempre da Biblioteca;
// - item sem liberarComModulos (todo item de antes desta versão, os que o professor envia e
//   os da importação como curso novo) não muda;
// - a mesma regra vale para a lista do aluno, para o download do arquivo e para os
//   materiais de apoio das tarefas, porque todos passam por visibleLibraryEntries
//   (studentLibrary.js). A Biblioteca do painel continua mostrando tudo para a equipe.
function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function apostilaKeysOf(module) {
    const units = Array.isArray(module.units) ? module.units : (Array.isArray(module.items) ? module.items : []);
    return units
        .filter(unit => isPlainObject(unit) && typeof unit.apostilaKey === 'string' && unit.apostilaKey.trim())
        .map(unit => unit.apostilaKey.trim());
}

// Os módulos que o item espera (lista de ids), ou null quando ele não espera nada.
function waitingModules(entry) {
    if (!isPlainObject(entry) || !Array.isArray(entry.liberarComModulos)) return null;
    const ids = entry.liberarComModulos.filter(id => typeof id === 'string' && id);
    return ids.length ? ids : null;
}

// O item ainda espera a liberação nesta turma? context: { courseId, cls (a turma, se quem
// chama já tem), memory (padrão: o banco carregado) }. Turma que não existe: espera.
function waitsForRelease(entry, { courseId, studentClass, cls = null, memory = null } = {}) {
    const modules = waitingModules(entry);
    if (!modules) return false;
    const data = memory || require('../database.js').memory;
    const cid = String(courseId === undefined || courseId === null ? '' : courseId);
    const course = (Array.isArray(data.courses) ? data.courses : []).find(item => isPlainObject(item) && String(item.id) === cid);
    const structure = course && Array.isArray(course.structure) ? course.structure : [];
    const turma = cls || (Array.isArray(data.classes) ? data.classes : [])
        .find(item => isPlainObject(item) && String(item.name || '') === String(studentClass || '') && String(item.courseId || '') === cid);
    const released = turma && isPlainObject(turma.releasedItems) ? turma.releasedItems : {};
    let holding = false;
    for (const id of modules) {
        const module = structure.find(item => isPlainObject(item) && String(item.id) === id);
        const keys = module ? apostilaKeysOf(module) : [];
        if (!keys.length) continue;
        holding = true;
        if (turma && keys.some(key => released[key] !== false)) return false;
    }
    return holding;
}

module.exports = { waitsForRelease };
