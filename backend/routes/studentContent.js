// ---------------------------------------------------------------------------
// Conteúdo e acompanhamento do aluno: Biblioteca, avisos, calendário, progresso, sino,
// painel do aluno, acesso às unidades, Meu caderno e anotações por parágrafo. Saiu do
// student.js na divisão por domínio (fase 4, F1c; ENG-11, decisão D10 do G5) sem mudar
// comportamento: as rotas, a ordem entre as que atendem o mesmo pedido, os middlewares e
// as respostas são os de antes (test/backend/rotas-ordem.test.js confere a pilha). Montado
// em student.js por createStudentContentRouter().
//
// GET    /api/student/library
// GET    /api/student/library/:id/legenda, /api/student/library/:id/transcricao (fase 4, A11)
// GET    /api/student/announcements
// POST   /api/student/announcements/read
// GET    /api/student/calendar-events
// GET    /api/student/progress, POST /api/student/progress
// GET    /api/student/notifications, POST /api/student/notifications/seen
// GET    /api/student/dashboard
// POST   /api/student/track-access
// POST   /api/student/notes/save, /api/student/notes/get
// POST   /api/student/annotation, GET /api/student/annotations
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const {
    validateStudentSession,
    getStudentReleasedItems,
    findClassByNameAndCourse,
} = require('../middlewares.js');
const legalAcceptance = require('../utils/legalAcceptance.js');
const studentFeeds = require('../utils/studentFeeds.js');
// Provedor do sino "Nota alterada" (gabarito corrigido depois da prova, P3-S6): registra-se
// ao carregar, para o sino abaixo juntar os itens dele.
require('../utils/gradeChangeNotices.js');
const { studentCalendarEvents, upcomingNonSchoolDayEvents } = require('../utils/calendarFeed.js');
const settingsUtil = require('../utils/settings.js');
const { effectiveStructure } = require('../utils/classContent.js');
const { listExamApplications } = require('../utils/examApplications.js');
const {
    consolidateSubmissions,
    integrityDecision,
    isAwaitingCorrection,
    normalizeScore,
    roundGrade,
} = require('../utils/submissionAttempts.js');
const {
    scopeSubmissionsToContext,
    manualAssessmentTitle,
    manualItemOfClass,
    structureModuleId,
} = require('../utils/gradebook.js');
const { buildStudentGradesSummary } = require('../utils/studentReport.js');
const { isInheritedKey } = require('../utils/ownEntry.js');
const { body, bool, dict, either, list, num, str } = require('../utils/inputSchema.js');
const {
    annotationsForScreen,
    applyAnnotationWrite,
    applyNoteWrite,
    noteForScreen,
    studentMap,
} = require('../utils/studentNotes.js');
const { visibleLibraryEntries } = require('../utils/studentLibrary.js');
const captions = require('../utils/captions.js');
const { previewToken } = require('../utils/previewAccess.js');
const { assignmentGradeEntries } = require('../utils/assignments.js');
const groupRules = require('../utils/classGroups.js');
const { studentBelongsToClass } = require('../utils/classMembership.js');
const { applicationVisibleToStudent, studentApplicationLabel } = require('../utils/studentExamView.js');
const { inferLegacyForumContext } = require('../utils/forumContext.js');
const { emailField, courseField, classField, idField, unitKeyField } = require('../utils/studentFields.js');

// Entrada das rotas (fase 2, H9b: ENG-03): tipo e tamanho de cada campo
// (utils/inputSchema.js), com os campos comuns do aluno de utils/studentFields.js; a
// presença de cada campo continua com a rota, com as mensagens de antes. Nas rotas com
// sessão o schema vem depois de validateStudentSession: quem não entrou recebe o 401.
const CONTENT_SCHEMAS = {
    announcementRead: body({ email: emailField(), id: idField('aviso') }),
    notificationsSeen: body({
        email: emailField(),
        courseId: courseField(),
        studentClass: classField(),
        ids: list(str({ max: 200, label: 'itens' }), { max: 500, nullable: true, label: 'itens' }),
    }),
    // { [chaveDaUnidade]: true/false } (registros antigos podem ter listas).
    progress: body({
        email: emailField(),
        completedUnits: dict(
            either([bool(), list(either([str({ max: 200, trim: false }), num()]), { max: 2000 })]),
            { maxKeys: 2000, keyMax: 200, nullable: true, label: 'progresso' },
        ),
    }),
    trackAccess: body({
        email: emailField(),
        key: unitKeyField(),
        moduleKey: str({ max: 200, nullable: true, label: 'módulo' }),
        courseId: courseField(),
    }),
    // A nota tem até 50.000 caracteres (utils/studentNotes.js, que deixa a nota antiga
    // maior só diminuir); o corpo inteiro do aluno já para em 512 KB.
    notesSave: body({ email: emailField(), moduleKey: unitKeyField(), note: str({ trim: false, nullable: true, label: 'nota' }) }),
    notesGet: body({ email: emailField(), moduleKey: unitKeyField() }),
    annotation: body({
        email: emailField(),
        key: unitKeyField(),
        paragraphId: str({ max: 40, pattern: /^[A-Za-z0-9_-]{1,40}$/, nullable: true, label: 'parágrafo' }),
        note: str({ trim: false, nullable: true, label: 'anotação' }),
        // Trecho destacado: guardado com até 1.000 caracteres (cortado pela rota).
        highlightedText: str({ trim: false, nullable: true, label: 'trecho destacado' }),
    }),
};

// ===================== AVISOS DO ALUNO =====================
// Aviso (não evento de calendário) dirigido ao aluno no contexto curso + turma. Mesma
// regra da lista de avisos, do sino e da marcação de leitura.
function announcementVisibleInContext(a, email, courseId, studentClass) {
    if (!a || a.kind === 'calendar') return false;
    if (a.target === 'todos') return true;
    // Aviso para um grupo (P5-S5): só os membros atuais de um grupo ativo da turma.
    if (a.target === 'grupo') return groupRules.groupTargetReaches(db.memory, a, { courseId, studentClass, email });
    if (a.target === 'turma') return String(a.targetValue || '') === studentClass && (!a.courseId || String(a.courseId) === courseId);
    if (a.target === 'curso') return String(a.targetValue || '') === courseId;
    if (a.target === 'aluno') return String(a.targetValue || '').toLowerCase() === email
        && (!a.courseId || String(a.courseId) === courseId)
        && (!a.studentClass || String(a.studentClass) === studentClass);
    return false;
}

// O aviso chega ao aluno por alguma turma em que ele tem matrícula aprovada? Sem isso,
// qualquer conta (inclusive autocadastro pendente) marcava como lido aviso de outra turma.
function studentCanSeeAnnouncement(student, email, a) {
    return (db.memory.classes || []).some(cls => cls && studentBelongsToClass(student, cls)
        && announcementVisibleInContext(a, email, String(cls.courseId || ''), String(cls.name || '')));
}

function markAnnouncementRead(a, email) {
    if (!Array.isArray(a.readBy)) a.readBy = [];
    if (a.readBy.includes(email)) return false;
    a.readBy.push(email);
    return true;
}

// Sino do aluno: avisos não lidos, dúvidas respondidas, notas publicadas e prova
// liberada na turma ativa. "Visto" é um carimbo de tempo gravado no cadastro.
// Último "Marcar como lidas" do aluno no sino desta turma/curso. Contas gravadas antes
// desta versão só têm o carimbo único (notificationsSeenAt), que continua valendo.
function notificationContextKey(cls) {
    return `${String(cls?.courseId || '')}::${String(cls?.name || '')}`;
}

function notificationsSeenAtFor(student, cls) {
    const byContext = student?.notificationsSeenAtByContext;
    const contextual = byContext && typeof byContext === 'object' ? Number(byContext[notificationContextKey(cls)] || 0) : 0;
    return Math.max(contextual, Number(student?.notificationsSeenAt || 0));
}

// Unidade em andamento do painel do aluno (continueItem: "Continuar aprendendo" e "Continue de
// onde parou" da Início abrem o leitor nela; fase 4, A3, UXA-11). Só vale unidade liberada
// para o aluno agora (released[chave] === true, a mesma liberação que o leitor confere): a
// unidade que o professor bloqueou de novo depois de aberta levava ao aviso "não está
// liberada". Ordem: a última aberta, se ainda não foi concluída; senão a próxima liberada e
// não concluída depois dela na ordem do curso (dando a volta; sem nenhuma aberta, desde o
// começo); com tudo concluído, a última aberta, ou a primeira liberada para revisar; nenhuma
// liberada, null (a Início abre a lista). unitInfo segue a ordem da estrutura. motivo:
// 'ultima' (a última aberta), 'proxima' ou 'revisar', para a Início dizer o que é.
function continueUnit({ unitInfo, released, completed, lastKey }) {
    const keys = [...unitInfo.keys()];
    const open = key => released[key] === true;
    const pending = key => open(key) && !completed[key];
    const item = (key, motivo) => ({ ...unitInfo.get(key), motivo });
    const last = lastKey && unitInfo.has(lastKey) ? lastKey : '';
    if (last && pending(last)) return item(last, 'ultima');
    const start = last ? keys.indexOf(last) + 1 : 0;
    const next = keys.slice(start).concat(keys.slice(0, start)).find(pending);
    if (next) return item(next, 'proxima');
    if (last && open(last)) return item(last, 'ultima');
    const first = keys.find(open);
    return first ? item(first, 'revisar') : null;
}

function createStudentContentRouter() {
    const router = express.Router();

    // ===================== BIBLIOTECA DO ALUNO =====================
    // O aluno é o da sessão (req.studentAccount): na pré-visualização, o aluno virtual da turma
    // (contrato C4 do P5), que não está em db.memory.students.
    router.get('/api/student/library', validateStudentSession, (req, res) => {
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        const student = req.studentAccount;
        if (!student) return res.json([]);
        const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
        if (!cls || !studentBelongsToClass(student, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        // resolve nomes de módulo (matéria) por curso para agrupar
        const moduleName = {};
        (effectiveStructure(courseId, studentClass)?.structure || []).forEach(m => { moduleName[courseId + '::' + m.id] = m.name || m.id; });
        // Mesma regra do download do arquivo (sendControlledFile em server.js).
        const list = visibleLibraryEntries(db.memory.library, courseId, studentClass);
        list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        // O link do arquivo leva a sessão do pedido (a da prévia, na pré-visualização): o
        // download (server.js sendControlledFile) confere a mesma regra da lista.
        const access = encodeURIComponent(String((req.preview ? previewToken(req) : req.get('x-session-token')) || ''));
        res.json(list.map(e => ({
            id: e.id, name: e.name, url: e.kind === 'link' ? e.url : `${e.url}${e.url.includes('?') ? '&' : '?'}access=${access}`, type: e.type, kind: e.kind,
            description: e.description, tags: e.tags || [],
            courseId: e.courseId,
            moduleId: e.moduleId || '',
            materia: e.moduleId ? (moduleName[e.courseId + '::' + e.moduleId] || e.moduleId) : 'Geral',
            // Legenda e transcrição do vídeo (fase 4, A11; CRIT-09): só os indicadores; o
            // texto vem pelas rotas abaixo, quando o aluno abre o vídeo.
            temLegenda: captions.entryHasCaption(e),
            temTranscricao: captions.entryHasTranscript(e),
        })));
    });

    // Legenda (text/vtt) e transcrição de um vídeo da Biblioteca (fase 4, A11; CRIT-09). O
    // <track> do vídeo não manda o cabeçalho da sessão: a tela busca a legenda por aqui e a
    // entrega ao player como Blob URL. Mesma regra da lista: o item precisa estar visível
    // na turma do aluno (na prévia, a turma da prévia); fora dela, 404.
    function studentVideoEntry(req, res) {
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        const student = req.studentAccount;
        const cls = student ? findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId) : null;
        if (!cls || !studentBelongsToClass(student, cls)) {
            res.status(403).json({ error: 'Contexto de turma não autorizado.' });
            return null;
        }
        const id = String(req.params.id || '');
        const entry = visibleLibraryEntries(db.memory.library, courseId, studentClass).find(item => item.id === id);
        if (!entry) {
            res.status(404).json({ error: 'Material não encontrado.' });
            return null;
        }
        return entry;
    }

    router.get('/api/student/library/:id/legenda', validateStudentSession, (req, res) => {
        const entry = studentVideoEntry(req, res);
        if (!entry) return;
        if (!captions.entryHasCaption(entry)) return res.status(404).json({ error: 'Este vídeo não tem legenda.' });
        res.type('text/vtt; charset=utf-8').send(entry.legenda.vtt);
    });

    router.get('/api/student/library/:id/transcricao', validateStudentSession, (req, res) => {
        const entry = studentVideoEntry(req, res);
        if (!entry) return;
        if (!captions.entryHasTranscript(entry)) return res.status(404).json({ error: 'Este vídeo não tem transcrição.' });
        res.json({ transcricao: entry.transcricao });
    });

    router.get('/api/student/announcements', validateStudentSession, (req, res) => {
        const email = req.studentEmail;
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        const student = req.studentAccount;
        if (!student) return res.json([]);
        const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
        if (!cls || !studentBelongsToClass(student, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        const today = settingsUtil.today(); // fuso configurado, como no restante do sistema
        let list = (db.memory.announcements || []).filter(a => {
            if (a.expiresAt && a.expiresAt < today) return false;
            return announcementVisibleInContext(a, email, courseId, studentClass);
        });
        list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.createdAt || 0) - (a.createdAt || 0));
        res.json(list.map(a => {
            // Aviso de um grupo (P5-S5): o nome do grupo vai junto, para o selo em Avisos.
            const grupo = a.target === 'grupo' ? groupRules.groupLabel(db.memory, a.targetValue) : null;
            return { id: a.id, title: a.title, message: a.message, priority: a.priority, pinned: a.pinned, createdAt: a.createdAt, authorName: a.authorName, read: (a.readBy || []).includes(email), ...(grupo ? { grupo: grupo.nome } : {}) };
        }));
    });

    router.post('/api/student/announcements/read', validateStudentSession, CONTENT_SCHEMAS.announcementRead, (req, res) => {
        const email = req.studentEmail;
        const id = String(req.body.id || '');
        const ann = (db.memory.announcements || []).find(a => a.id === id);
        if (!ann || !studentCanSeeAnnouncement(req.studentAccount, email, ann)) return res.status(404).json({ error: 'Aviso não encontrado.' });
        if (markAnnouncementRead(ann, email)) db.save({ only: ['announcements', 'authSessions'] });
        res.json({ success: true });
    });

    router.get('/api/student/calendar-events', validateStudentSession, (req, res) => {
        const email = req.studentEmail;
        const requestedCourse = String(req.query.courseId || '').trim();
        const requestedClass = String(req.query.studentClass || '').trim();
        const student = req.studentAccount;
        if (!student) return res.json([]);
        const cls = findClassByNameAndCourse(db.memory.classes || [], requestedClass, requestedCourse);
        if (!cls || !studentBelongsToClass(student, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        // Eventos do curso e da turma e, depois, os dos provedores da fase 3 (tarefas, dias
        // não letivos, provas agendadas), na mesma ordem (utils/calendarFeed.js).
        res.json(studentCalendarEvents(db.memory, {
            student, email, cls, courseId: requestedCourse, studentClass: requestedClass,
        }));
    });

    // Obter progresso do aluno (GET)
    router.get('/api/student/progress', validateStudentSession, (req, res) => {
        const email = req.query.email;
        if (!email) return res.status(400).json({ error: 'Email não informado.' });
        
        const completedUnits = db.memory.progress[email.toLowerCase()] || {};
        res.json({ success: true, completedUnits });
    });

    router.get('/api/student/notifications', validateStudentSession, (req, res) => {
        const email = req.studentEmail;
        const courseId = String(req.query.courseId || '').trim();
        const className = String(req.query.studentClass || '').trim();
        const student = req.studentAccount;
        const cls = findClassByNameAndCourse(db.memory.classes || [], className, courseId);
        if (!cls || !studentBelongsToClass(student, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        const seenAt = notificationsSeenAtFor(student, cls);
        const today = settingsUtil.today();
        const items = [];

        (db.memory.announcements || [])
            .filter(item => announcementVisibleInContext(item, email, courseId, className) && (!item.expiresAt || item.expiresAt >= today))
            .forEach(item => items.push({
                id: `aviso:${item.id}`, type: 'aviso', title: item.title || 'Aviso', text: String(item.message || '').slice(0, 140),
                at: Number(item.createdAt || 0), href: '/aluno/avisos', unread: !(item.readBy || []).includes(email),
            }));

        (db.memory.forum || [])
            .filter(c => c && !c.deleted && String(c.studentEmail || '').toLowerCase() === email)
            .forEach(c => {
                const context = inferLegacyForumContext(c);
                if (!context || context.courseId !== courseId || context.studentClass !== className) return;
                (c.replies || []).filter(r => !r.deleted && r.authorRole === 'Instrutor').forEach(r => {
                    const at = Date.parse(r.timestamp) || 0;
                    items.push({ id: `duvida:${r.id || at}`, type: 'duvida', title: 'Sua dúvida foi respondida', text: String(c.text || '').slice(0, 140), at, href: '/aluno/duvidas', unread: at > seenAt });
                });
            });

        // Só nota que o aluno de fato vê (Notas e boletim descartam nota vazia ou fora de 0 a 10),
        // com o mesmo recorte de contexto da tela Notas (my-submissions): registro antigo sem
        // curso ou turma entra só no contexto da matrícula do aluno. Antes ele aparecia no sino
        // de todas as turmas do aluno, e o clique levava a uma tela Notas sem aquela nota.
        // Fase 3 (P3-S4a): a nota que o aluno não vê também não avisa: a anulada com
        // 'desconsiderar' (não tem nota) e a que voltou a aguardar a correção do professor
        // (sanitizeSubmissionForStudent mostra as duas sem nota).
        scopeSubmissionsToContext(
            (db.memory.submissions || []).filter(s => s && s.gradePublished === true && normalizeScore(s.score) !== null
                && integrityDecision(s) !== 'desconsiderar' && (integrityDecision(s) === 'zero' || !isAwaitingCorrection(s))
                && String(s.student?.email || '').toLowerCase() === email),
            { courseId, studentClass: className, students: db.memory.students || [], classes: db.memory.classes || [] },
        )
            .forEach(s => {
                const at = Number(s.gradePublishedAt || Date.parse(s.timestamp) || 0);
                items.push({ id: `nota:${s.id}`, type: 'nota', title: 'Nota publicada', text: studentApplicationLabel({ examKey: s.examKey }, cls), at, href: '/aluno/provas', unread: at > seenAt });
            });

        listExamApplications(db.memory.examApplications, { studentClass: cls.name, courseId: cls.courseId, statuses: ['waiting', 'running', 'paused'] })
            // Segunda chamada e lista escolhida: o sino só toca para quem está na lista.
            .filter(application => applicationVisibleToStudent(application, email, cls))
            .forEach(application => {
                const at = Date.parse(application.startedAt || application.updatedAt || application.createdAt) || 0;
                items.push({
                    id: `prova:${application.id}`, type: 'prova', title: application.status === 'waiting' ? 'Sala de espera aberta' : 'Prova disponível',
                    text: studentApplicationLabel(application, cls), at, unread: at > seenAt,
                    href: `/aluno/prova/${encodeURIComponent(application.examKey)}?applicationId=${encodeURIComponent(application.id)}`,
                });
            });

        // Itens dos provedores da fase 3 (tarefas, mensagens, revisão de nota...), depois
        // dos de hoje; a ordem e o limite de 30 valem para todos (utils/studentFeeds.js).
        studentFeeds.collectStudentNotifications({
            memory: db.memory, student, email, cls, courseId, studentClass: className, seenAt, today, now: Date.now(),
        }).forEach(item => items.push(item));

        items.sort((a, b) => b.at - a.at);
        const limited = items.slice(0, 30);
        res.set('Cache-Control', 'no-store');
        // legalVersion: os documentos publicados agora ("<termos>|<política>"); o portão de
        // primeiro acesso do portal compara com o que guardou (decisões §12, sobra do H8a-2).
        // mensagensNovas: conversas com mensagem nova do professor, contadas ANTES do corte de
        // 30 itens (o número do menu Mensagens não pode baixar porque avisos e notas mais novos
        // empurraram a conversa antiga para fora da lista do sino; revisão do C14).
        res.json({
            success: true, items: limited, unread: limited.filter(item => item.unread).length,
            mensagensNovas: items.filter(item => item && item.type === 'mensagem').length,
            legalVersion: legalAcceptance.publishedLegalVersion(db.memory),
        });
    });

    // "Marcar como lidas" (UXA-X3): carimbo para dúvidas, notas e provas e leitura dos
    // avisos listados no sino (readBy), senão o próximo polling trazia o contador de volta.
    // O carimbo é da turma/curso do sino (aluno em duas turmas não perde os itens novos da
    // outra); sem turma informada (navegador antigo), vale para todas, como antes.
    router.post('/api/student/notifications/seen', validateStudentSession, CONTENT_SCHEMAS.notificationsSeen, async (req, res) => {
        const email = req.studentEmail;
        const courseId = String(req.query.courseId || req.body?.courseId || '').trim();
        const className = String(req.query.studentClass || req.body?.studentClass || '').trim();
        const cls = className ? findClassByNameAndCourse(db.memory.classes || [], className, courseId) : null;
        if (className && (!cls || !studentBelongsToClass(req.studentAccount, cls))) {
            return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        }
        if (cls) {
            const byContext = req.studentAccount.notificationsSeenAtByContext && typeof req.studentAccount.notificationsSeenAtByContext === 'object'
                ? req.studentAccount.notificationsSeenAtByContext
                : {};
            byContext[notificationContextKey(cls)] = Date.now();
            req.studentAccount.notificationsSeenAtByContext = byContext;
        } else {
            req.studentAccount.notificationsSeenAt = Date.now();
        }
        const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.slice(0, 100).map(String) : [];
        const announcementIds = new Set(ids.filter(id => id.startsWith('aviso:')).map(id => id.slice('aviso:'.length)));
        let marked = 0;
        (db.memory.announcements || []).forEach(a => {
            if (!a || !announcementIds.has(String(a.id))) return;
            if (!studentCanSeeAnnouncement(req.studentAccount, email, a)) return;
            if (markAnnouncementRead(a, email)) marked++;
        });
        await db.save();
        res.json({ success: true, announcementsMarked: marked });
    });

    router.get('/api/student/dashboard', validateStudentSession, (req, res) => {
        const email = req.studentEmail;
        const courseId = String(req.query.courseId || '').trim();
        const className = String(req.query.studentClass || '').trim();
        const student = req.studentAccount;
        if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });

        const classes = db.memory.classes;
        const cls = findClassByNameAndCourse(classes, className, courseId);
        if (!cls || !studentBelongsToClass(student, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        const course = (db.memory.courses || []).find(item => item.id === courseId) || null;
        const structure = effectiveStructure(courseId, className)?.structure || [];
        const completed = db.memory.progress[email] || {};
        const released = cls ? getStudentReleasedItems(cls, email) : {};
        // Mesmo recorte curso/turma do boletim e de Resultados: registro antigo sem curso
        // conta só no curso da matrícula do aluno naquela turma.
        const submissions = scopeSubmissionsToContext(
            db.memory.submissions.filter(item => item.student?.email && item.student.email.toLowerCase() === email),
            { courseId, studentClass: className, students: db.memory.students || [], classes: db.memory.classes || [] },
        );

        // Notas pela conta única do boletim (contrato C1 do P2; B6): a média geral, a média de
        // cada módulo (com a avaliação manual ligada ao módulo) e a situação saem do resumo de
        // notas do aluno (só o publicado), o mesmo de GET /api/student/grades-summary. Nota de
        // avaliação manual arquivada fica guardada e sai da média, como no boletim.
        const gradesCls = (db.memory.classes || []).find(item => item.name === cls.name && String(item.courseId || '') === String(cls.courseId || '')) || cls;
        const gradesSummary = buildStudentGradesSummary(db.memory, { email, course, cls: gradesCls, hoje: settingsUtil.today() });
        // Critérios ligados pela mesma conta do resumo (turma encerrada: os copiados no
        // encerramento, B10), não pelo curso de agora.
        const withCriteria = !!course && gradesSummary.regraAntiga === false;
        const isArchivedManual = examKey => !!(manualItemOfClass(gradesCls, examKey) || {}).arquivadoEm;

        const modules = structure.map((module, moduleIndex) => {
            const units = module.units || module.items || [];
            const unitKeys = units.map(unit => unit.apostilaKey || unit.key).filter(Boolean);
            const moduleId = structureModuleId(module, moduleIndex);
            const examKeys = new Set([
                ...units.map(unit => unit.avaliacaoKey).filter(Boolean),
                ...gradesSummary.itens.filter(item => item.origem !== 'prova' && item.moduloId === moduleId).map(item => item.id),
            ]);
            const moduleSubmissions = submissions.filter(item => examKeys.has(item.examKey));
            // As médias do resumo seguem a ordem da estrutura (o módulo "Outras avaliações" vem
            // depois dos da estrutura).
            const summaryModule = gradesSummary.modulos[moduleIndex];
            const note = summaryModule && summaryModule.id === moduleId ? summaryModule.media : null;
            const done = unitKeys.filter(key => completed[key]).length;
            return {
                id: module.id || module.key || `module_${moduleIndex}`,
                name: module.name || module.title || `Módulo ${moduleIndex + 1}`,
                done,
                total: unitKeys.length,
                progress: unitKeys.length ? Math.round((done / unitKeys.length) * 100) : 0,
                note,
                noteStatus: note != null ? 'published' : moduleSubmissions.length ? 'review' : 'none',
            };
        });

        const publishedSubmissions = consolidateSubmissions(submissions.filter(item => item.gradePublished === true && Number.isFinite(Number(item.score)) && !isArchivedManual(item.examKey)))
            .filter(item => item.score != null);
        const totalUnits = structure.flatMap(module => module.units || module.items || []).map(unit => unit.apostilaKey || unit.key).filter(Boolean);
        const completedCount = totalUnits.filter(key => completed[key]).length;
        const availableUnits = totalUnits.filter(key => released[key] === true);
        const pendingCount = availableUnits.filter(key => !completed[key]).length;
        // Frequência geral pela mesma conta do boletim e da página Frequência (B18 / P4-S13): as
        // presenças da turma do curso (classAttendanceByEmail: registro de outro curso não
        // entra), dedup por data (chamada > manual > login) e frequência por aula. null quando
        // não há aulas lançadas. O cartão do Início mostra o mesmo número da página.
        const frequency = gradesSummary.frequencia;

        const unitInfo = new Map();
        structure.forEach(module => (module.units || module.items || []).forEach(unit => {
            const key = unit.apostilaKey || unit.key;
            if (key) unitInfo.set(key, { key, title: unit.name || unit.title || key, moduleName: module.name || module.title || module.id || '' });
        }));
        const lastAccess = (db.memory.moduleAccess || [])
            .filter(item => item.studentEmail === email && (!courseId || !item.courseId || item.courseId === courseId))
            .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))[0];
        const continueItem = continueUnit({ unitInfo, released, completed, lastKey: lastAccess ? lastAccess.key : '' });

        const classNames = new Set([className].filter(Boolean));
        const courseIds = new Set([courseId].filter(Boolean));
        const visibleTarget = item => item.target === 'todos'
            || (item.target === 'curso' && courseIds.has(item.targetValue))
            || (item.target === 'turma' && classNames.has(item.targetValue) && (!item.courseId || courseIds.has(item.courseId)))
            || (item.target === 'aluno' && String(item.targetValue || '').toLowerCase() === email
                && (!item.courseId || String(item.courseId) === courseId)
                && (!item.studentClass || String(item.studentClass) === className))
            // Aviso ou evento para um grupo (P5-S5): só os membros atuais.
            || (item.target === 'grupo' && groupRules.groupTargetReaches(db.memory, item, { courseId, studentClass: className, email }));
        const today = settingsUtil.today();
        const announcements = (db.memory.announcements || [])
            .filter(item => item.kind !== 'calendar' && visibleTarget(item) && (!item.expiresAt || item.expiresAt >= today))
            .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
            .slice(0, 3)
            .map(item => ({ id: item.id, title: item.title, message: item.message, createdAt: item.createdAt, priority: item.priority }));
        // Próximos compromissos: os eventos do calendário e, desde o B7 (P2-S6, FUN-15), os dias
        // não letivos da turma que ainda não acabaram (o recesso em andamento também), como
        // "Sem aula", com o mesmo id do calendário do aluno (nao-letivo:<id>).
        const calendar = (db.memory.announcements || [])
            .filter(item => item.kind === 'calendar' && visibleTarget(item) && item.eventDate >= today)
            .map(item => ({ id: item.id, title: item.title, eventDate: item.eventDate, startTime: item.startTime || '', eventType: item.eventType || 'outro' }))
            .concat(upcomingNonSchoolDayEvents(db.memory, gradesCls, today))
            .sort((a, b) => String(a.eventDate).localeCompare(String(b.eventDate)) || String(a.startTime || '').localeCompare(String(b.startTime || '')))
            .slice(0, 4);

        res.json({
            courseName: course?.name || courseId,
            modules,
            progress: totalUnits.length ? Math.round((completedCount / totalUnits.length) * 100) : 0,
            completedCount,
            totalUnits: totalUnits.length,
            // Mesmo arredondamento do boletim, do quadro e das planilhas (roundGrade).
            // Com critérios, a média final; sem eles, a média de sempre (a do boletim).
            overallNote: gradesSummary.mediaFinal,
            ...(withCriteria ? { situacao: gradesSummary.situacao, situacaoRotulo: gradesSummary.situacaoRotulo, mencao: gradesSummary.mencao } : {}),
            frequency,
            pendingCount,
            continueItem,
            announcements,
            calendar,
            // Cada item é um grupo consolidado (prova/aplicação): id, prova e data vêm da tentativa mais recente.
            performance: publishedSubmissions
                .map(group => {
                    const latest = [...group.attempts].sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0))[0] || {};
                    // Avaliação manual (B6): leva o título, para o gráfico não mostrar o id.
                    const manualTitle = manualAssessmentTitle([gradesCls], latest.examKey);
                    return { id: latest.id, examKey: latest.examKey, ...(manualTitle ? { title: manualTitle } : {}), timestamp: latest.timestamp, note: roundGrade(group.score) };
                })
                // A nota devolvida das tarefas (C18 / P1-j), na hora da devolução: a mesma de
                // assignmentGradeEntries (só a devolvida, já com o desconto de atraso). A tarefa com
                // "Conta na média" desmarcado vai marcada (foraDaMedia), como em Minhas notas.
                .concat(assignmentGradeEntries(db.memory, { courseId: String(gradesCls.courseId || courseId || ''), studentClass: gradesCls.name, students: [email], published: true })
                    .map(entry => ({ id: entry.columnId, examKey: entry.assignmentId, title: `Tarefa: ${entry.title}`, timestamp: entry.returnedAt, note: roundGrade(entry.score), ...(entry.countsInAverage === false ? { foraDaMedia: true } : {}) })))
                .sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0))
                .slice(-5)
                .map(({ timestamp, ...item }) => item),
        });
    });

    // Atualizar progresso do aluno (POST)
    // completedUnits: { [chaveDaUnidade]: true/false } (registros antigos podem ter listas).
    router.post('/api/student/progress', validateStudentSession, CONTENT_SCHEMAS.progress, (req, res) => {
        const { completedUnits } = req.body || {};
        const email = req.studentEmail;
        if (!email || !completedUnits) return res.status(400).json({ error: 'Dados incompletos.' });
        const entries = typeof completedUnits === 'object' && !Array.isArray(completedUnits) ? Object.entries(completedUnits) : null;
        if (!entries || entries.length > 2000 || entries.some(([key, value]) => !key || key.length > 200
            || !(typeof value === 'boolean' || (Array.isArray(value) && value.every(item => typeof item === 'string' || typeof item === 'number'))))) {
            return res.status(400).json({ error: 'Progresso em formato inválido.' });
        }

        db.memory.progress[email.toLowerCase()] = completedUnits;
        db.save({ only: ['progress', 'authSessions'] });
        res.json({ success: true });
    });

    // Registra acesso a um módulo/apostila (Fase 4 — histórico de módulos acessados)
    router.post('/api/student/track-access', validateStudentSession, CONTENT_SCHEMAS.trackAccess, (req, res) => {
        const { email, key, moduleKey, courseId } = req.body;
        if (!email || !key) return res.status(400).json({ error: 'Dados incompletos.' });
        if (!Array.isArray(db.memory.moduleAccess)) db.memory.moduleAccess = [];
        db.memory.moduleAccess.push({
            id: 'acc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
            studentEmail: String(email).trim().toLowerCase(),
            key: String(key),
            moduleKey: moduleKey || '',
            courseId: courseId || '',
            timestamp: Date.now(),
        });
        if (db.memory.moduleAccess.length > 10000) db.memory.moduleAccess.splice(0, db.memory.moduleAccess.length - 10000);
        // Só acréscimo (e a poda das mais antigas, que a gravação parcial apaga).
        db.save({ only: ['moduleAccess', 'authSessions'] });
        res.json({ success: true });
    });

    // ==========================================
    // NOTAS (MEU CADERNO)
    // ==========================================
    // Tetos (H9b, ENG-03; utils/studentNotes.js): até 50.000 caracteres por nota, 300
    // unidades e 1.000.000 de caracteres no total por aluno. Nota antiga acima do limite só
    // pode diminuir; nota salva vazia apaga a chave (notes/get continua devolvendo '').
    router.post('/api/student/notes/save', validateStudentSession, CONTENT_SCHEMAS.notesSave, (req, res) => {
        const { moduleKey, note } = req.body;
        const email = req.studentEmail;
        if (!moduleKey) return res.status(400).json({ error: 'Dados insuficientes' });
        if (!db.memory.notes || typeof db.memory.notes !== 'object') db.memory.notes = {};
        // Caderno guardado em outro formato (texto ou lista no lugar do mapa): o servidor
        // converte (o conteúdo vira a nota "anotacoes-anteriores", sem perder nada) e grava
        // normalmente (decisões §12, sobra do H9b; antes era 409 legacy_format).
        const { map: notes, legacy } = studentMap(db.memory.notes, email);
        const existed = Object.prototype.hasOwnProperty.call(db.memory.notes, email);
        const hadKey = Object.prototype.hasOwnProperty.call(notes, moduleKey);
        const result = applyNoteWrite(notes, moduleKey, note);
        if (!result.ok) return res.status(400).json({ success: false, error: result.error, field: result.field });
        // Apagar o que não existe num caderno antigo não grava a conversão.
        if (legacy && result.deleted && !hadKey) return res.json({ success: true });
        if (Object.keys(notes).length) db.memory.notes[email] = notes;
        else if (existed) delete db.memory.notes[email];
        db.save({ only: ['notes', 'authSessions'] });
        res.json({ success: true });
    });

    router.post('/api/student/notes/get', validateStudentSession, CONTENT_SCHEMAS.notesGet, (req, res) => {
        const { moduleKey } = req.body;
        const email = req.studentEmail;
        if (!moduleKey) return res.status(400).json({ error: 'Dados insuficientes' });
        
        // Só a chave própria: 'constructor' devolvia a função herdada de Object.
        const notesMap = studentMap(db.memory.notes, email).map || {};
        const note = Object.prototype.hasOwnProperty.call(notesMap, moduleKey) ? notesMap[moduleKey] : '';
        // Sempre texto (H9b): nota antiga gravada como objeto ou número não vira "[object Object]".
        res.json({ success: true, note: noteForScreen(note) });
    });

    // ==========================================
    // ANOTAÇÕES E DESTAQUES POR PARÁGRAFO
    // ==========================================
    // Tetos (H9b, ENG-03; utils/studentNotes.js): nota do parágrafo com até 5.000
    // caracteres, trecho destacado guardado com até 1.000, até 500 parágrafos por unidade e
    // 300 unidades por aluno. Apagar (note e highlightedText null) sempre passa.
    router.post('/api/student/annotation', validateStudentSession, CONTENT_SCHEMAS.annotation, (req, res) => {
        const { key, paragraphId, highlightedText, note } = req.body;
        const email = req.studentEmail;
        if (!key || !paragraphId) {
            return res.status(400).json({ error: 'Dados insuficientes' });
        }
        // Unidade ou parágrafo com nome herdado ('__proto__', 'constructor'...): a gravação
        // abaixo caía em Object.prototype (ou em Object) e valia para o servidor todo.
        if (isInheritedKey(key) || isInheritedKey(paragraphId)) {
            return res.status(400).json({ error: 'Unidade ou parágrafo inválido.' });
        }
        
        const lowerEmail = email.toLowerCase();
        if (!db.memory.annotations || typeof db.memory.annotations !== 'object') db.memory.annotations = {};
        // Anotações guardadas em outro formato (texto ou lista no lugar do mapa, do aluno ou da
        // unidade): o servidor converte sem perder nada e grava normalmente (decisões §12,
        // sobra do H9b; antes era 409 legacy_format). Recusa ou apagar o que não existe não
        // grava a conversão.
        const { map: annotations, legacy } = studentMap(db.memory.annotations, lowerEmail, { kind: 'annotations' });
        const existed = Object.prototype.hasOwnProperty.call(db.memory.annotations, lowerEmail);
        const before = legacy ? null : JSON.stringify(annotations);
        const result = applyAnnotationWrite(annotations, key, paragraphId, { note, highlightedText });
        if (!result.ok) return res.status(400).json({ success: false, error: result.error, field: result.field });
        if (legacy && result.deleted) return res.json({ success: true });
        if (!legacy && result.deleted && before === JSON.stringify(annotations)) return res.json({ success: true });
        if (Object.keys(annotations).length) db.memory.annotations[lowerEmail] = annotations;
        else if (existed) delete db.memory.annotations[lowerEmail];
        
        db.save({ only: ['annotations', 'authSessions'] });
        res.json({ success: true });
    });

    router.get('/api/student/annotations', validateStudentSession, (req, res) => {
        const { key } = req.query;
        const email = req.studentEmail;
        if (!key) {
            return res.status(400).json({ error: 'Dados insuficientes' });
        }
        
        const lowerEmail = email.toLowerCase();
        // Só chaves próprias (como em notes/get): '__proto__' ou 'constructor' na query
        // devolviam o que vem de Object.prototype.
        // Mapa do aluno ou unidade num formato antigo: convertidos na leitura, sem regravar;
        // note e highlightedText sempre texto (decisões §12, sobra do H9b).
        const own = (map, name) => !!map && typeof map === 'object' && Object.prototype.hasOwnProperty.call(map, name);
        const studentAnns = studentMap(db.memory.annotations, lowerEmail, { kind: 'annotations' }).map;
        const unit = typeof key === 'string' && own(studentAnns, key) ? studentAnns[key] : null;
        res.json({ success: true, annotations: annotationsForScreen(unit) });
    });

    return router;
}

module.exports = { createStudentContentRouter };
