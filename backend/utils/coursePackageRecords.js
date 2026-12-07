// O que a importação de um pacote de curso acrescenta ao banco além da estrutura (fase 4,
// A2 / G3-L2, L4U): as questões do banco, as avaliações e os itens da Biblioteca. É o mesmo
// para o curso novo e para o curso que já existe (destino { courseId }, coursePackageTarget.js);
// só muda o curso dos itens da Biblioteca e o lugar deles (placeLibrary): no curso que já
// existe, o id novo do módulo importado e os módulos cuja liberação o item espera
// (liberarComModulos, utils/libraryRelease.js).
//
// Extraído de importCoursePackage (coursePackage.js) sem mudar o comportamento, para aquele
// arquivo não passar do teto de linhas (regra R8). Nada aqui lê ou grava arquivo: quem chama
// já gravou os arquivos e reescreveu as referências (rewrite).
const crypto = require('crypto');
const path = require('path');

function newLibraryId(index) {
    return `lib_${Date.now()}_${index}_${crypto.randomBytes(3).toString('hex')}`;
}

function newBankKey(index) {
    return `qb_${Date.now()}_pac${index}_${crypto.randomBytes(3).toString('hex')}`;
}

// Monta os registros. data: o pacote conferido (packageData de coursePackage.js). Opções:
//   keyFor(chave)    a chave desta instalação de uma apostila ou avaliação do pacote (ou null);
//   evaluationKeys   Map chave do pacote -> chave daqui das avaliações que a estrutura usa;
//   rewrite(valor)   o valor com as referências de mídia reescritas (nomes novos);
//   uploads          Map nome do pacote -> nome daqui dos arquivos de /uploads renomeados;
//   courseId         o curso dos itens da Biblioteca;
//   placeLibrary(id, item)  { moduleId, liberarComModulos? } de um item da Biblioteca: o
//                    módulo daqui ('' = curso; padrão: o mesmo id) e, se houver, os módulos
//                    cuja liberação ele espera;
//   actor, now       quem importou e quando (ms);
//   bankKeys         as chaves que o banco de questões já usa (Set, recebe as novas).
// Devolve { questions, evaluations, library }.
function buildImportRecords(data, { keyFor, evaluationKeys, rewrite, uploads, courseId, placeLibrary = id => ({ moduleId: id }), actor, now, bankKeys }) {
    // Questões do banco: chave nova; a da avaliação que veio do banco (bankKey com a
    // referência do pacote) passa a apontar para ela.
    const nowIso = new Date(now).toISOString();
    const refToKey = new Map();
    const questions = data.questoes.map((raw, index) => {
        const { ref, ...item } = raw;
        let key = newBankKey(index);
        while (bankKeys.has(key)) key = newBankKey(index);
        bankKeys.add(key);
        if (ref) refToKey.set(ref, key);
        const sourceExamKey = typeof item.sourceExamKey === 'string' ? keyFor(item.sourceExamKey) : null;
        return rewrite({ key, ...item, sourceExamKey: sourceExamKey || null, author: actor, revision: 1, createdAt: nowIso, updatedAt: nowIso, updatedBy: actor });
    });

    const evaluations = {};
    Object.entries(data.avaliacoes).forEach(([oldKey, evaluation]) => {
        const key = evaluationKeys.get(oldKey);
        if (!key) return; // avaliação que a estrutura não usa: fica de fora
        const copy = rewrite(evaluation);
        copy.key = key;
        if (typeof copy.sourceEvaluationKey === 'string') {
            const mapped = keyFor(copy.sourceEvaluationKey);
            if (mapped) copy.sourceEvaluationKey = mapped; else delete copy.sourceEvaluationKey;
        }
        (copy.questions || []).forEach(question => {
            if (question.bankKey === undefined) return;
            if (refToKey.has(question.bankKey)) question.bankKey = refToKey.get(question.bankKey);
            else delete question.bankKey;
        });
        evaluations[key] = copy;
    });

    const library = data.biblioteca.map((entry, index) => {
        const copy = rewrite(entry);
        const place = placeLibrary(typeof copy.moduleId === 'string' ? copy.moduleId.slice(0, 200) : '', copy);
        const moduleId = place.moduleId;
        const out = {
            id: newLibraryId(index),
            kind: copy.kind,
            courseId,
            studentClass: '',
            moduleId: typeof moduleId === 'string' ? moduleId : '',
            name: String(copy.name || copy.originalName || copy.filename || copy.url || 'Material').slice(0, 200),
            description: typeof copy.description === 'string' ? copy.description.slice(0, 500) : '',
            tags: Array.isArray(copy.tags) ? copy.tags.filter(tag => typeof tag === 'string').map(tag => tag.slice(0, 60)).slice(0, 30) : [],
            type: typeof copy.type === 'string' ? copy.type.slice(0, 20) : (copy.kind === 'link' ? 'link' : 'file'),
            size: Number.isSafeInteger(copy.size) && copy.size >= 0 ? copy.size : 0,
            author: actor,
            createdAt: now,
            updatedAt: now,
        };
        if (copy.kind === 'link') {
            out.url = copy.url;
        } else {
            const name = uploads.get(entry.filename) || entry.filename;
            out.filename = name;
            out.url = `/uploads/${name}`;
            out.originalName = typeof copy.originalName === 'string' ? copy.originalName.slice(0, 255) : name;
            out.ext = path.extname(name).toLowerCase();
        }
        if (copy.hidden === true) out.hidden = true;
        if (Array.isArray(place.liberarComModulos) && place.liberarComModulos.length) out.liberarComModulos = place.liberarComModulos.slice();
        return out;
    });
    return { questions, evaluations, library };
}

// Acrescenta os registros à memória (uma vez, sem await no meio) e devolve o undo(), que os
// tira de novo pela referência (o que outra rota mudou nesse meio-tempo fica).
function addImportRecords(memory, { questions, evaluations, library }) {
    if (!memory.evaluations || typeof memory.evaluations !== 'object') memory.evaluations = {};
    if (!Array.isArray(memory.library)) memory.library = [];
    if (!Array.isArray(memory.questionBank)) memory.questionBank = [];
    Object.assign(memory.evaluations, evaluations);
    memory.library.push(...library);
    memory.questionBank.push(...questions);
    return () => {
        Object.keys(evaluations).forEach(key => { if (memory.evaluations[key] === evaluations[key]) delete memory.evaluations[key]; });
        memory.library = memory.library.filter(item => !library.includes(item));
        memory.questionBank = memory.questionBank.filter(item => !questions.includes(item));
    };
}

module.exports = { addImportRecords, buildImportRecords };
