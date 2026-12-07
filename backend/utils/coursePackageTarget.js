// Pacote de curso para dentro de um curso que já existe (fase 4, A2 / G3-L2, L4U; contrato
// C-G3-8: POST /api/admin/course-packages/(preview|import) com destino { courseId }; sem o
// destino, a importação cria um curso novo, como antes).
//
// O pacote (de outro IClass, ou o que a tela monta de uma pasta de material de fora) entra no
// curso de destino sem mudar o que ele já tem:
// - módulos: os do pacote vão para o fim da estrutura do curso. O id que o curso usa ou já
//   usou (na estrutura do curso, na estrutura própria de uma turma, num item da Biblioteca do
//   curso, na lista de módulos de uma disciplina, numa unidade extra de turma, numa avaliação
//   manual, na cópia guardada no encerramento de uma turma ou numa tarefa; sem diferença de
//   maiúsculas) ganha '_2', '_3'... Um módulo que saiu da estrutura deixa esses registros
//   para trás, e um módulo novo com o id dele os traria de volta (a unidade extra da turma
//   reapareceria já liberada, a avaliação manual passaria a contar na disciplina nova);
// - apostilas e avaliações: chave nova quando a chave já é usada nesta instalação (planImport
//   de coursePackage.js, com o código do curso de destino no fim); nenhum arquivo entra por
//   cima de outro (linkNoOverwrite), então importar nunca troca o texto de uma apostila ou de
//   uma avaliação que já existe (não há versão anterior para guardar em data/backups);
// - disciplinas: a do pacote entra no fim da lista. Se o curso já tem uma disciplina com o
//   mesmo código e o mesmo nome (a mesma unidade importada de novo), os módulos novos entram
//   no fim da lista de módulos dela e o resto dela fica como estava; o mesmo código com outro
//   nome ganha código novo (RCOMP2, ou X1_2 quando termina em número). As outras disciplinas
//   não mudam (nem passam de novo pelo sanitizeDisciplinas, que tiraria dado antigo fora do
//   formato), o disciplinasModuleProblem confere que nenhum módulo ficou em duas, e o curso
//   não passa de 100 disciplinas (o limite da tela Disciplinas, que manda a lista inteira);
// - Biblioteca: os itens entram no curso de destino com o módulo novo (moduleId remapeado);
//   o item de um módulo que não veio no pacote fica no curso (moduleId ''), para nunca
//   aparecer num módulo que já existia. Os itens para os alunos levam liberarComModulos (o
//   módulo novo dele; o do curso, '' e todos os módulos novos): ficam fora da Biblioteca da
//   turma até uma apostila desses módulos ser liberada para ela (utils/libraryRelease.js),
//   para o PDF de uma apostila bloqueada não sair antes da apostila;
// - liberação: em cada turma do curso as apostilas novas começam bloqueadas
//   (releasedItems[chave] = false; sem a entrada, a apostila conta como liberada), e as
//   avaliações e os gabaritos novos também. Nada mais da turma muda. A turma com estrutura
//   própria (montada só para ela) não mostra os módulos novos: a prévia e a resposta avisam;
// - o que é do curso (nome, descrição, identidade visual, critérios de avaliação, certificado,
//   modelos de grade, impressão) e as turmas modelo do pacote não entram: o curso de destino
//   continua com os dele, e a prévia avisa quando o pacote os traz.
// Tudo ou nada: applyIntoCourse devolve undo(), que tira os módulos, devolve as disciplinas e
// as liberações como estavam (só o que esta importação pôs: o que outra rota mudou nesse
// meio-tempo fica). Os arquivos e os registros (questões, avaliações, Biblioteca) quem desfaz
// é coursePackage.js. Recusas saem como { problem: { message, status, code, field } }, que
// coursePackage.js transforma em CoursePackageError (sem depender dele aqui).
const attendanceUtil = require('./attendance.js');
const { formatCount, plural, pluralWord } = require('./plural.js');

const MODULE_ID_MAX = 190;
const DISCIPLINA_ID_MAX = 16;
const DISCIPLINA_MODULOS_MAX = 60;
// O mesmo limite do DISCIPLINAS_SCHEMA (adminClasses.js): acima dele, salvar em Disciplinas dá 400.
const DISCIPLINAS_MAX = 100;

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function unitsOf(module) {
    if (!isPlainObject(module)) return [];
    if (Array.isArray(module.units)) return module.units;
    return Array.isArray(module.items) ? module.items : [];
}

function isCourseDeleted(course) {
    return course.deleted === true || course.status === 'deleted' || !!course.deletedAt;
}

// Nome para comparar disciplinas: sem acento, sem diferença de maiúsculas e de espaços.
function foldName(value) {
    return String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

// Fim das chaves e dos arquivos renomeados ('<chave>_<sufixo>'): o código do curso, só com
// os caracteres que uma chave de conteúdo aceita.
function keySuffixOf(course) {
    return String(course.id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'CURSO';
}

// Curso de destino: { course, keySuffix } ou { problem }. Curso excluído (na lixeira de
// Cursos) conta como não encontrado; curso desativado aceita.
function resolveTargetCourse(memory, destino) {
    const courseId = isPlainObject(destino) && typeof destino.courseId === 'string' ? destino.courseId.trim() : '';
    if (!courseId) return { problem: { message: 'Escolha o curso de destino.', status: 400, code: 'target_missing', field: 'destino.courseId' } };
    const course = (Array.isArray(memory?.courses) ? memory.courses : []).find(item => isPlainObject(item) && String(item.id) === courseId);
    if (!course || isCourseDeleted(course)) {
        return { problem: { message: 'Curso de destino não encontrado.', status: 404, code: 'target_not_found', field: 'destino.courseId' } };
    }
    return { course, keySuffix: keySuffixOf(course) };
}

function courseClasses(memory, course) {
    return (Array.isArray(memory?.classes) ? memory.classes : []).filter(cls => isPlainObject(cls) && String(cls.courseId) === String(course.id));
}

function ownStructureOf(cls) {
    const overrides = isPlainObject(cls.contentOverrides) ? cls.contentOverrides : {};
    return Array.isArray(overrides.structure) ? overrides.structure : null;
}

// Ids de módulo que o curso usa ou já usou (em minúsculas). Módulo sem id é conhecido pelo
// que as telas usam no lugar (key, name ou title: gradebook.structureModuleId).
function takenModuleIds(memory, course, classes) {
    const taken = new Set();
    const add = id => { if ((typeof id === 'string' || typeof id === 'number') && String(id)) taken.add(String(id).toLowerCase()); };
    const addList = list => (Array.isArray(list) ? list : []).forEach(add);
    const addStructure = structure => (Array.isArray(structure) ? structure : []).forEach(module => {
        if (!isPlainObject(module)) return;
        if (module.id !== undefined && module.id !== null && String(module.id)) add(module.id);
        else [module.key, module.name, module.title].forEach(add);
    });
    const addDisciplinas = list => (Array.isArray(list) ? list : []).forEach(item => { if (isPlainObject(item)) addList(item.modulos); });
    const addManuais = plan => (isPlainObject(plan) && Array.isArray(plan.manuais) ? plan.manuais : []).forEach(item => { if (isPlainObject(item)) add(item.moduloId); });
    addStructure(course.structure);
    addDisciplinas(course.disciplinas);
    classes.forEach(cls => {
        addStructure(ownStructureOf(cls));
        const overrides = isPlainObject(cls.contentOverrides) ? cls.contentOverrides : {};
        (Array.isArray(overrides.extraUnits) ? overrides.extraUnits : []).forEach(extra => { if (isPlainObject(extra)) add(extra.moduleId); });
        addManuais(cls.avaliacao);
        // Cópia dos critérios guardada no encerramento (turma encerrada ou reaberta).
        const frozen = isPlainObject(cls.encerramento) && isPlainObject(cls.encerramento.criterios) ? cls.encerramento.criterios : {};
        addManuais(frozen.turma);
        addDisciplinas(frozen.disciplinas);
    });
    (Array.isArray(memory?.library) ? memory.library : []).forEach(entry => {
        if (isPlainObject(entry) && String(entry.courseId || '') === String(course.id)) add(entry.moduleId);
    });
    (Array.isArray(memory?.assignments) ? memory.assignments : []).forEach(task => {
        if (isPlainObject(task) && String(task.courseId || '') === String(course.id)) add(task.moduleId);
    });
    return taken;
}

// Id novo de cada módulo do pacote, na ordem da estrutura. Devolve { ids, moduleMap }: ids[i]
// é o id do i-ésimo módulo; moduleMap leva o id do pacote ao id daqui (a primeira vez que ele
// aparece).
function planModuleIds(structure, taken) {
    const moduleMap = new Map();
    const ids = structure.map(module => {
        const original = isPlainObject(module) && (typeof module.id === 'string' || typeof module.id === 'number') ? String(module.id).trim() : '';
        const base = original && original.length <= MODULE_ID_MAX ? original : 'MODULO';
        let candidate = base;
        for (let index = 2; taken.has(candidate.toLowerCase()); index += 1) candidate = `${base}_${index}`;
        taken.add(candidate.toLowerCase());
        if (original && !moduleMap.has(original)) moduleMap.set(original, candidate);
        return candidate;
    });
    return { ids, moduleMap };
}

function freeDisciplinaId(base, list) {
    const taken = new Set(list.filter(isPlainObject).map(item => String(item.id || '').trim().toUpperCase()));
    const separator = /[0-9]$/.test(base) ? '_' : '';
    for (let index = 2; ; index += 1) {
        const tail = `${separator}${index}`;
        const candidate = `${base.slice(0, DISCIPLINA_ID_MAX - tail.length)}${tail}`;
        if (!taken.has(candidate)) return candidate;
    }
}

// Disciplinas do pacote no curso de destino. Devolve { next, merged (Map cópia -> original),
// added, report, problem }.
function planDisciplinas(course, packageDisciplinas, moduleMap, knownModules) {
    const current = Array.isArray(course.disciplinas) ? course.disciplinas : [];
    const next = current.slice();
    const merged = new Map();
    const added = [];
    const report = [];
    for (const raw of (Array.isArray(packageDisciplinas) ? packageDisciplinas : [])) {
        const modulos = (raw.modulos || []).map(id => moduleMap.get(id)).filter(Boolean);
        const at = next.findIndex(item => isPlainObject(item) && String(item.id || '').trim().toUpperCase() === raw.id);
        if (at >= 0 && foldName(next[at].nome) === foldName(raw.nome)) {
            const existing = next[at];
            if (modulos.length) {
                const ownModules = Array.isArray(existing.modulos) ? existing.modulos : [];
                if (ownModules.length + modulos.length > DISCIPLINA_MODULOS_MAX) {
                    return { problem: { message: `A disciplina ${existing.nome} deste curso ficaria com mais de ${DISCIPLINA_MODULOS_MAX} módulos. Tire módulos dela em Disciplinas ou importe para outro curso.`, status: 400, code: 'target_too_many_modules', field: 'destino.courseId' } };
                }
                if (added.includes(existing)) {
                    existing.modulos = [...ownModules, ...modulos]; // disciplina que esta importação criou
                } else {
                    // A disciplina gravada não é alterada: entra uma cópia, e o undo devolve a original.
                    const copy = { ...existing, modulos: [...ownModules, ...modulos] };
                    const original = merged.get(existing) || existing;
                    merged.delete(existing);
                    merged.set(copy, original);
                    next[at] = copy;
                }
            }
            report.push({ id: String(existing.id), nome: String(existing.nome || ''), acao: modulos.length ? 'juntada' : 'existente', modulos });
            continue;
        }
        const id = at >= 0 ? freeDisciplinaId(raw.id, next) : raw.id;
        const item = { ...raw, id };
        if (modulos.length) item.modulos = modulos; else delete item.modulos;
        next.push(item);
        added.push(item);
        report.push({ id, nome: raw.nome, acao: id === raw.id ? 'nova' : 'renomeada', ...(id !== raw.id ? { de: raw.id } : {}), modulos });
    }
    if (added.length && next.length > DISCIPLINAS_MAX) {
        return { problem: { message: `O curso ficaria com ${plural(next.length, 'disciplina', 'disciplinas')}, e o limite é ${DISCIPLINAS_MAX}. Junte ou tire disciplinas em Disciplinas, ou importe para outro curso.`, status: 400, code: 'target_too_many_disciplinas', field: 'destino.courseId' } };
    }
    // Nenhum módulo em duas disciplinas. Dado antigo que já tinha esse problema não recusa a
    // importação: só o que ela mesma criaria.
    const problemOf = list => attendanceUtil.disciplinasModuleProblem(list, list, knownModules, current);
    if (!problemOf(current)) {
        const problem = problemOf(next);
        if (problem) return { problem: { message: `Pacote de curso inválido: ${problem.error.charAt(0).toLowerCase()}${problem.error.slice(1)}`, status: 400, code: 'invalid_package' } };
    }
    return { next, merged, added, report };
}

// O que fica de fora no curso que já existe (só aviso).
function ignoredCourseFields(data) {
    const fields = [];
    if (data.branding) fields.push('identidade visual');
    if (data.avaliacao) fields.push('critérios de avaliação');
    if (data.certificado) fields.push('certificado');
    if (data.gradeTemplates && data.gradeTemplates.length) fields.push('modelos de grade');
    if (typeof data.permitirImpressao === 'boolean') fields.push('impressão da apostila');
    return fields;
}

// 'a', 'a e b', 'a, b e c'; mais de 5 nomes: os 5 primeiros e '...'.
function joinNames(list) {
    if (list.length > 5) return `${list.slice(0, 5).join(', ')}, ...`;
    return list.length > 1 ? `${list.slice(0, -1).join(', ')} e ${list[list.length - 1]}` : list.join('');
}

// Plano da importação no curso de destino. data: o pacote conferido; remapped: o de planImport
// (as chaves novas). Devolve o plano ou { problem }.
function planIntoCourse(memory, course, data, remapped) {
    const classes = courseClasses(memory, course);
    const { ids, moduleMap } = planModuleIds(data.structure, takenModuleIds(memory, course, classes));
    const knownModules = new Set();
    const addKnown = structure => (Array.isArray(structure) ? structure : []).forEach(module => { if (isPlainObject(module) && module.id !== undefined) knownModules.add(String(module.id)); });
    addKnown(course.structure);
    classes.forEach(cls => addKnown(ownStructureOf(cls)));
    ids.forEach(id => knownModules.add(id));
    const disciplinas = planDisciplinas(course, data.disciplinas, moduleMap, knownModules);
    if (disciplinas.problem) return { problem: disciplinas.problem };

    const blocked = {};
    remapped.materialKeys.forEach(key => { blocked[key] = false; });
    remapped.evaluationKeys.forEach(key => {
        blocked[key] = false;
        blocked[`Gabarito_${key}`] = false;
    });
    const ownStructure = classes.filter(cls => ownStructureOf(cls)).map(cls => String(cls.name || ''));
    // Biblioteca: o módulo novo de cada item e onde ele espera a liberação ('' = sem módulo).
    const moduleIdFor = id => (typeof id === 'string' && moduleMap.has(id) ? moduleMap.get(id) : '');
    const placeLibrary = (id, entry) => {
        const moduleId = moduleIdFor(id);
        const waitFor = moduleId ? [moduleId] : (ids.length ? ['', ...ids] : []);
        return isPlainObject(entry) && entry.hidden !== true && waitFor.length ? { moduleId, liberarComModulos: waitFor } : { moduleId };
    };
    // Quantos itens esperam de fato (módulo novo com apostila; libraryRelease.js).
    const withApostila = new Set(ids.filter((id, index) => unitsOf(data.structure[index]).some(unit => isPlainObject(unit) && typeof unit.apostilaKey === 'string' && unit.apostilaKey)));
    const waits = entry => isPlainObject(entry) && entry.hidden !== true && (moduleIdFor(entry.moduleId) ? withApostila.has(moduleIdFor(entry.moduleId)) : withApostila.size > 0);
    const library = Array.isArray(data.biblioteca) ? data.biblioteca : [];
    const waiting = library.filter(waits).length;
    const looseWaiting = library.some(entry => waits(entry) && !moduleIdFor(entry.moduleId));

    const avisos = [];
    const ignored = ignoredCourseFields(data);
    if (ignored.length) avisos.push(`O curso ${course.name || course.id} continua com o que já tem: ${joinNames(ignored)} do pacote não ${pluralWord(ignored.length, 'entra', 'entram')}.`);
    if (data.turmasModelo.length) {
        const n = data.turmasModelo.length;
        avisos.push(`${pluralWord(n, 'A turma modelo', 'As turmas modelo')} do pacote (${joinNames(data.turmasModelo.map(cls => cls.name))}) não ${pluralWord(n, 'é criada', 'são criadas')} ao importar para um curso que já existe.`);
    }
    if (ownStructure.length) {
        const n = ownStructure.length;
        avisos.push(`${pluralWord(n, 'A turma', 'As turmas')} ${joinNames(ownStructure)} ${pluralWord(n, 'tem', 'têm')} estrutura própria (montada só para ${pluralWord(n, 'ela', 'elas')}) e não ${pluralWord(n, 'vai', 'vão')} mostrar os módulos novos.`);
    }
    if (waiting && classes.length) {
        avisos.push(`${plural(waiting, 'item', 'itens')} da Biblioteca do pacote ${pluralWord(waiting, 'fica escondido', 'ficam escondidos')} dos alunos até uma apostila do módulo ${pluralWord(waiting, 'dele', 'deles')} ser liberada para a turma inteira (em Materiais)${looseWaiting ? '; o que não tem módulo espera uma apostila de qualquer módulo novo' : ''}.`);
    }
    disciplinas.report.filter(item => item.acao === 'juntada').forEach(item => {
        const n = item.modulos.length;
        avisos.push(`A disciplina ${item.nome} (${item.id}) já existe neste curso: ${pluralWord(n, 'o módulo novo entra', `os ${formatCount(n)} módulos novos entram`)} nela.`);
    });
    disciplinas.report.filter(item => item.acao === 'renomeada').forEach(item => {
        avisos.push(`Já existe outra disciplina com o código ${item.de} neste curso: a do pacote (${item.nome}) entra como ${item.id}.`);
    });
    return {
        course,
        classes,
        moduleIds: ids,
        placeLibrary,
        waiting,
        disciplinas,
        blocked,
        ownStructure,
        avisos,
    };
}

// Resumo do destino para a prévia, a resposta e a auditoria.
function intoCourseSummary(plan, structure) {
    return {
        courseId: String(plan.course.id),
        nome: String(plan.course.name || plan.course.id),
        modulos: structure.map((module, index) => ({
            id: plan.moduleIds[index],
            ...(isPlainObject(module) && module.id !== undefined && String(module.id) !== plan.moduleIds[index] ? { de: String(module.id) } : {}),
            nome: isPlainObject(module) && typeof module.name === 'string' ? module.name : '',
            unidades: unitsOf(module).length,
        })),
        disciplinas: plan.disciplinas.report,
        turmasBloqueadas: plan.classes.map(cls => String(cls.name || '')),
        turmasComEstruturaPropria: plan.ownStructure,
        // Itens da Biblioteca que só aparecem para a turma depois da liberação.
        bibliotecaEsperaLiberacao: plan.waiting,
    };
}

// Aplica o plano na memória (síncrono, sem await no meio). structure: os módulos do pacote
// já com as chaves novas e as referências reescritas (na ordem de plan.moduleIds). Devolve
// { course, modules, undo }.
function applyIntoCourse(memory, plan, structure) {
    const courseId = String(plan.course.id);
    const findCourse = () => (Array.isArray(memory.courses) ? memory.courses : []).find(item => isPlainObject(item) && String(item.id) === courseId);
    const course = findCourse() || plan.course;
    const modules = structure.map((module, index) => ({ ...module, id: plan.moduleIds[index] }));
    course.structure = [...(Array.isArray(course.structure) ? course.structure : []), ...modules];
    const hadDisciplinas = Object.prototype.hasOwnProperty.call(course, 'disciplinas');
    const previousDisciplinas = course.disciplinas;
    const { next, merged, added } = plan.disciplinas;
    const disciplinasChanged = merged.size > 0 || added.length > 0;
    if (disciplinasChanged) course.disciplinas = next;

    // Bloqueio das chaves novas em cada turma do curso (com o valor de antes, para o undo).
    const blocks = [];
    plan.classes.forEach(cls => {
        // O registro de "objeto criado" vai antes das chaves: o undo anda de trás para a
        // frente e só tira o objeto depois de tirar as chaves dele.
        if (!isPlainObject(cls.releasedItems)) {
            cls.releasedItems = {};
            blocks.push({ cls, created: true });
        }
        Object.keys(plan.blocked).forEach(key => {
            const had = Object.prototype.hasOwnProperty.call(cls.releasedItems, key);
            blocks.push({ cls, key, had, value: cls.releasedItems[key] });
            cls.releasedItems[key] = false;
        });
    });

    const undo = () => {
        const current = findCourse() || course;
        if (Array.isArray(current.structure)) current.structure = current.structure.filter(module => !modules.includes(module));
        if (disciplinasChanged && Array.isArray(current.disciplinas)) {
            if (current.disciplinas === next) {
                if (hadDisciplinas) current.disciplinas = previousDisciplinas;
                else delete current.disciplinas;
            } else {
                current.disciplinas = current.disciplinas.filter(item => !added.includes(item)).map(item => merged.get(item) || item);
            }
        }
        blocks.slice().reverse().forEach(block => {
            const released = block.cls.releasedItems;
            if (!isPlainObject(released)) return;
            if (block.created) {
                if (!Object.keys(released).length) delete block.cls.releasedItems;
                return;
            }
            if (released[block.key] !== false) return; // outra rota mudou depois: fica
            if (block.had) released[block.key] = block.value;
            else delete released[block.key];
        });
    };
    return { course, modules, undo };
}

module.exports = { applyIntoCourse, intoCourseSummary, planIntoCourse, resolveTargetCourse };
