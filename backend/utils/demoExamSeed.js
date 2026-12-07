// Provas de demonstração do modo de teste (fase 3, A24 / P3-S14: fechamento das provas).
//
// O seed do TEST_MODE (routes/testmode.js) chama seedExamDemo depois de criar a turma 1DES,
// os alunos e as avaliações de sempre. Ele monta, só com as funções que as rotas usam:
// - Avaliacao_IRCOM_2: a prova "dos seis tipos" (uma correta com imagem e tabela, várias
//   corretas, verdadeiro ou falso, numérica com unidade, resposta curta que vai para o
//   professor quando não bate e dissertativa com bloco de código e rubrica), com explicação
//   em todas e uma configuração salva (exam-history) montada no servidor;
// - a aplicação regular dela, já encerrada, com a entrega de 8 alunos: a dissertativa (e a
//   resposta curta que não bateu) deixam as entregas "Aguardando correção", para a tela
//   Resultados > Corrigir provas ter o que corrigir;
// - a segunda chamada dela, preparada, para os 4 alunos sem entrega na regular (a lista
//   da segunda chamada, D15): a Alice (aluno@teste.local) está nela e faz a prova dos seis
//   tipos quando o professor inicia no Monitor;
// - Avaliacao_FECOP_4 agendada para o próximo dia útil, das 08:00 às 09:30 no fuso da
//   escola (D25): abre e fecha sozinha se o servidor estiver ligado no horário.
//
// Tudo é refeito a cada seed sem duplicar (ids fixos com seed). Na prova dos seis tipos,
// o seed de novo volta ao começo: tudo o que nasceu da regular e da segunda chamada do seed
// (as entregas do seed, as entregas e tentativas de quem fez a segunda chamada, as mensagens
// do Monitor e o registro de foco delas) sai, a configuração salva e a regular são montadas
// de novo da avaliação (sem gabarito corrigido, anulação ou troca de questão), as 8
// entregas voltam pendentes, a segunda chamada volta preparada com a lista de quem faltou
// e o gabarito volta bloqueado. A
// agendada só é refeita quando sumiu, terminou ou passou do horário sem abrir, e sai junto
// o que a anterior deixou com o mesmo id (entregas, tentativas, mensagens e foco). Com
// completar (os botões de acesso rápido do login), só entra o que falta: nada do que já está
// montado é refeito, e a agendada que alguém já fez fica. A avaliação
// dos seis tipos só é escrita quando não existe, quando ainda é a avaliação genérica do
// seed ou quando é a do seed sem alteração pela tela (o PUT da tela soma revision): a
// prova que o professor editou fica como ele deixou, e as aplicações e entregas de
// demonstração dela deixam de ser refeitas.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { UPLOADS_DIR } = require('../runtimePaths.js');
const { normalizeEvaluationQuestions } = require('./questionModel.js');
const examVersions = require('./examVersions.js');
const { seedSubmission } = require('./seedSubmission.js');
const { ACTIVE_APPLICATION_STATUSES, applicationToOnlineConfig, createExamApplication, transitionExamApplication } = require('./examApplications.js');
const { finishApplication } = require('./examFinish.js');
const { secondCallEmails } = require('./examParticipants.js');
const examSchedule = require('./examSchedule.js');
const schoolTime = require('./schoolTime.js');
const { clearGroupReleasesOf } = require('./classGroups.js');

const DEMO_MARK = 'provas-fase3';
const TYPES_EXAM = 'Avaliacao_IRCOM_2';
const SCHEDULED_EXAM = 'Avaliacao_FECOP_4';
const DEMO_IMAGE = 'seed-demo-rede-da-bancada.png';
const IDS = Object.freeze({
    typesHistory: 'eh_seed_ircom2',
    scheduledHistory: 'eh_seed_fecop4',
    regular: 'app_seed_ircom2_regular',
    secondCall: 'app_seed_ircom2_segunda',
    scheduled: 'app_seed_fecop4_agendada',
    submissionPrefix: 'seed_exsub_',
});
const DAY_MS = 24 * 60 * 60 * 1000;

// ------------------------------------------------------------ imagem da questão
// PNG da rede da bancada (640 x 320): o switch no meio e quatro aparelhos ligados a ele
// (topologia em estrela). Feito aqui, sem arquivo no repositório nem pacote.
function crcTable() {
    return Array.from({ length: 256 }, (_, n) => {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
    });
}

function pngChunk(type, data, table) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    let c = 0xffffffff;
    for (const byte of body) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE((c ^ 0xffffffff) >>> 0);
    return Buffer.concat([length, body, sum]);
}

function demoNetworkPng(width = 640, height = 320) {
    const pixels = Buffer.alloc(width * height * 3, 0xff);
    const paint = (x, y, [r, g, b]) => {
        if (x < 0 || y < 0 || x >= width || y >= height) return;
        const at = (y * width + x) * 3;
        pixels[at] = r; pixels[at + 1] = g; pixels[at + 2] = b;
    };
    const box = (cx, cy, w, h, color) => {
        for (let y = cy - h / 2; y < cy + h / 2; y += 1) for (let x = cx - w / 2; x < cx + w / 2; x += 1) paint(Math.round(x), Math.round(y), color);
    };
    const line = (x0, y0, x1, y1, color) => {
        const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
        for (let i = 0; i <= steps; i += 1) {
            const x = Math.round(x0 + ((x1 - x0) * i) / steps);
            const y = Math.round(y0 + ((y1 - y0) * i) / steps);
            for (let d = -1; d <= 1; d += 1) { paint(x + d, y, color); paint(x, y + d, color); }
        }
    };
    const center = [width / 2, height / 2];
    const devices = [[90, 60], [width - 90, 60], [90, height - 60], [width - 90, height - 60]];
    devices.forEach(([x, y]) => line(center[0], center[1], x, y, [90, 90, 90]));
    box(center[0], center[1], 120, 56, [37, 99, 235]);
    const colors = [[22, 163, 74], [234, 88, 12], [147, 51, 234], [8, 145, 178]];
    devices.forEach(([x, y], index) => box(x, y, 110, 70, colors[index]));
    const rowLength = width * 3;
    const raw = Buffer.alloc((rowLength + 1) * height);
    for (let y = 0; y < height; y += 1) pixels.copy(raw, y * (rowLength + 1) + 1, y * rowLength, (y + 1) * rowLength);
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8; header[9] = 2;
    const table = crcTable();
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        pngChunk('IHDR', header, table),
        pngChunk('IDAT', zlib.deflateSync(raw), table),
        pngChunk('IEND', Buffer.alloc(0), table),
    ]);
}

// A imagem vai para data/uploads (como a do editor) só quando ainda não existe.
function ensureDemoImage() {
    try {
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
        const file = path.join(UPLOADS_DIR, DEMO_IMAGE);
        if (!fs.existsSync(file)) fs.writeFileSync(file, demoNetworkPng());
        return true;
    } catch (error) {
        console.error('Seed: não foi possível gravar a imagem da prova de demonstração:', error.message);
        return false;
    }
}

// ------------------------------------------------------------ a prova dos seis tipos
function typesEvaluationQuestions() {
    return [
        {
            type: 'multiple_choice', points: 1, difficulty: 'facil', tags: ['topologia'],
            text: [
                'Observe a rede da bancada de automação:',
                '',
                `![Rede da bancada: um switch no meio ligado a quatro aparelhos](/uploads/${DEMO_IMAGE})`,
                '',
                '| Aparelho | Endereço IP | Função |',
                '| --- | --- | --- |',
                '| CLP | 192.168.10.20 | controla a esteira |',
                '| IHM | 192.168.10.21 | tela do operador |',
                '| Supervisório | 192.168.10.30 | registra os dados |',
                '| Sensor de vazão | 192.168.10.40 | mede a vazão |',
                '',
                'Qual é a topologia dessa rede?',
            ].join('\n'),
            alternatives: [{ text: 'Estrela' }, { text: 'Anel' }, { text: 'Barramento' }, { text: 'Malha' }],
            correctAnswer: 'A',
            explanation: 'Todos os aparelhos ligam num **switch central**: é a topologia em estrela.',
        },
        {
            type: 'multiple_answer', points: 2, difficulty: 'media', tags: ['protocolos'],
            text: 'Quais destes são **protocolos de redes industriais**? Marque todas as corretas.',
            alternatives: [{ text: 'Modbus TCP' }, { text: 'PROFINET' }, { text: 'SMTP' }, { text: 'OPC UA' }, { text: 'POP3' }],
            correctAnswers: ['A', 'B', 'D'],
            explanation: 'Modbus TCP, PROFINET e OPC UA são usados na automação; SMTP e POP3 são de e-mail.',
        },
        {
            type: 'true_false', points: 1, difficulty: 'facil', tags: ['protocolos'],
            text: 'O Modbus RTU usa comunicação serial, normalmente pelo padrão RS-485.',
            correctAnswer: 'A',
            explanation: 'Verdadeiro: o RTU é a versão serial do Modbus (RS-485 ou RS-232).',
        },
        {
            type: 'numeric', points: 1, difficulty: 'media', tags: ['clp'],
            text: 'O ciclo de varredura do CLP leva **12,5 ms**. Quantos ciclos ele faz por segundo? Responda em hertz.',
            numeric: { value: 80, tolerance: 0.5, unit: 'Hz' },
            explanation: '1 s ÷ 0,0125 s = **80 ciclos por segundo** (80 Hz).',
        },
        {
            type: 'short_answer', points: 1, difficulty: 'facil', tags: ['bancada'],
            text: 'Como se chama a tela que mostra o processo ao operador e recebe os comandos dele? Use a sigla em português.',
            acceptedAnswers: ['IHM', 'Interface Homem-Máquina'],
            review: 'professor',
            explanation: 'É a **IHM** (Interface Homem-Máquina). Em inglês, HMI.',
        },
        {
            type: 'essay', points: 3, difficulty: 'dificil', tags: ['modbus'],
            text: [
                'O supervisório lê o CLP com a configuração abaixo. Explique o que cada parte faz.',
                '',
                '```',
                'modbus:',
                '  ip: 192.168.10.20',
                '  porta: 502',
                '  unidade: 1',
                '  registrador: 40001   # nível do tanque, em litros',
                '  intervalo_ms: 500',
                '```',
            ].join('\n'),
            expectedAnswer: 'Lê pelo Modbus TCP o CLP 192.168.10.20 na porta padrão 502 (unidade 1), o registrador 40001 com o nível do tanque, a cada meio segundo.',
            rubric: [
                { nome: 'Identifica o CLP e a porta 502 do Modbus TCP', pontos: 1 },
                { nome: 'Explica o registrador lido (nível do tanque)', pontos: 1 },
                { nome: 'Explica o intervalo de leitura (500 ms)', pontos: 1 },
            ],
            explanation: 'O supervisório pergunta ao CLP (unidade 1, porta 502) o valor do registrador 40001 duas vezes por segundo.',
        },
    ];
}

function typesEvaluation(now) {
    const timestamp = new Date(now).toISOString();
    return {
        key: TYPES_EXAM,
        title: 'Avaliação — CLP e redes industriais (seis tipos de questão)',
        theme: 'CLP (PLC) + Redes Industriais',
        rubric: 'Prova de demonstração com os seis tipos de questão, imagem, tabela e código.',
        questions: normalizeEvaluationQuestions(typesEvaluationQuestions()),
        seedDemo: DEMO_MARK,
        createdAt: timestamp,
        updatedAt: timestamp,
    };
}

// Avaliação genérica do seed (evaluationFor em routes/testmode.js): quatro questões de
// uma correta, sem tipo, com a rubrica de demonstração.
function isGenericSeedEvaluation(evaluation) {
    return !!evaluation
        && evaluation.rubric === 'Avaliação demonstrativa do Curso Técnico em TI.'
        && Array.isArray(evaluation.questions)
        && evaluation.questions.every(question => question && !question.type);
}

// A avaliação dos seis tipos é a do seed, sem mudança pela tela?
function isUntouchedDemo(evaluation) {
    return !!evaluation && evaluation.seedDemo === DEMO_MARK && !(Number(evaluation.revision) > 0);
}

// ------------------------------------------------------------ configuração e aplicações
// A configuração salva do seed (id fixo). Com replace, a anterior sai e uma nova é montada
// da avaliação: "Corrigir gabarito" e a correção ao vivo gravam o gabarito novo também na
// preparação (applyAnswerKeyToPreparation), e o seed de novo não pode herdar essa letra.
function ensureHistoryEntry(cls, examKey, id, evaluation, now, extra = {}) {
    cls.examHistory = cls.examHistory && typeof cls.examHistory === 'object' ? cls.examHistory : {};
    let list = Array.isArray(cls.examHistory[examKey]) ? cls.examHistory[examKey] : [];
    if (extra.replace === true) list = list.filter(entry => !(entry && entry.id === id));
    cls.examHistory[examKey] = list;
    const current = list.find(entry => entry && entry.id === id);
    if (current) return current;
    const questionNumbers = evaluation.questions.map((question, index) => Number(question.originalNumber) || index + 1);
    const built = examVersions.buildOnlineVersions(evaluation, { questionNumbers, versionCount: 1, shuffleQuestions: false, shuffleAnswers: false });
    if (!built.ok) throw new Error(`Seed: não foi possível montar a prova ${examKey}: ${built.error}`);
    const entry = {
        id,
        type: 'online',
        label: extra.label || null,
        questionNumbers,
        examCode: built.versions[0].examCode,
        printSnapshot: built.versions,
        versionSnapshots: examVersions.frozenVersionSnapshots(built.versions, evaluation),
        gabaritoConferidoEm: new Date(now).toISOString(),
        montadaNoServidor: true,
        versionCount: 1,
        questionCount: questionNumbers.length,
        excludedQuestions: [],
        shuffleQuestions: false,
        shuffleAnswers: false,
        durationMinutes: extra.durationMinutes || 50,
        timerEnabled: true,
        waitingRoomMinutes: 0,
        tokenEnabled: false,
        maxAttempts: 1,
        createdAt: new Date(now).toISOString(),
        seedDemo: DEMO_MARK,
    };
    list.push(entry);
    return entry;
}

function newApplication({ id, examKey, entry, cls, actor, now, extra = {} }) {
    const application = createExamApplication({
        examKey,
        courseId: cls.courseId,
        studentClass: cls.name,
        historyId: entry.id,
        config: {
            durationMinutes: entry.durationMinutes,
            timerEnabled: true,
            waitingRoomDuration: 0,
            maxAttempts: 1,
            questionCount: entry.questionCount,
            shuffleQuestions: false,
            shuffleAnswers: false,
            versionSnapshots: entry.versionSnapshots,
            ...extra,
        },
        actor,
        now,
        status: 'prepared',
    });
    application.id = id;
    application.seedDemo = DEMO_MARK;
    return application;
}

function upsertApplication(memory, application) {
    memory.examApplications = (memory.examApplications || []).filter(item => !(item && item.id === application.id));
    memory.examApplications.push(application);
    return application;
}

function findApplication(memory, id) {
    return (memory.examApplications || []).find(item => item && item.id === id) || null;
}

// Respostas dos 8 alunos que fizeram a regular (letra original, lista de letras, { numero }
// e { texto }, como o servidor guarda; D5): umas certas, outras erradas, uma numérica em
// branco e duas respostas curtas que não batem (vão para o professor).
const REGULAR_ANSWERS = [
    { 1: 'A', 2: ['A', 'B', 'D'], 3: 'A', 4: { numero: '80' }, 5: { texto: 'IHM' }, 6: { texto: 'O supervisório conversa com o CLP de IP 192.168.10.20 pela porta 502, que é a do Modbus TCP. Ele lê o registrador 40001, que guarda o nível do tanque em litros, e repete a leitura a cada 500 ms.' } },
    { 1: 'A', 2: ['A', 'B'], 3: 'A', 4: { numero: '80,0' }, 5: { texto: 'ihm' }, 6: { texto: 'Configura a leitura do CLP pela rede, no endereço 192.168.10.20. O registrador 40001 é o nível do tanque.' } },
    { 1: 'B', 2: ['A', 'C', 'D'], 3: 'A', 4: { numero: '79,8' }, 5: { texto: 'Interface homem-máquina' }, 6: { texto: 'É a configuração do Modbus.' } },
    { 1: 'A', 2: ['A', 'B', 'D'], 3: 'B', 5: { texto: 'tela' }, 6: { texto: 'Lê o CLP na porta 502 a cada meio segundo (500 ms), unidade 1.' } },
    { 1: 'A', 2: ['B', 'D'], 3: 'A', 4: { numero: '80 Hz' }, 5: { texto: 'IHM' }, 6: { texto: 'O supervisório pede ao CLP o valor do nível do tanque (registrador 40001) duas vezes por segundo, pela porta 502.' } },
    { 1: 'B', 2: ['A', 'B', 'D', 'E'], 3: 'A', 4: { numero: '125' }, 5: { texto: 'IHM' }, 6: { texto: 'Não lembro.' } },
    { 1: 'A', 2: ['A', 'D'], 3: 'A', 4: { numero: '80' }, 5: { texto: 'supervisório' }, 6: { texto: 'Define o IP do CLP, a porta do Modbus TCP (502), a unidade 1 e o intervalo de 500 ms entre as leituras do registrador 40001.' } },
    { 1: 'A', 2: ['A', 'B', 'D'], 3: 'B', 4: { numero: '81' }, 5: { texto: 'IHM' }, 6: { texto: 'Mostra no supervisório o nível do tanque que o CLP mede, atualizado a cada 500 ms.' } },
];

// As respostas são as de cima; a nota, os acertos e o que vai para o professor saem do
// corretor do servidor, pelo seedSubmission (contrato K9, como toda entrega do seed).
function regularSubmissions({ application, evaluation, students, now }) {
    const start = Date.parse(application.startedAt) || now;
    return REGULAR_ANSWERS.map((answers, index) => seedSubmission({ evaluation, application }, students[index], { respostas: answers }, {
        id: `${IDS.submissionPrefix}ircom2_${index + 1}`,
        attemptId: `seed_attempt_ircom2_${index + 1}`,
        now: start + (25 + index * 3) * 60 * 1000,
    }));
}

// Tira o que uma execução anterior deixou ligado a aplicações do seed (ids fixos, nunca de
// dado real): as entregas, o estado da tentativa (studentExamState; sem isso o aluno voltava
// com "Limite de tentativas atingido", porque as tentativas contam por applicationId), as
// mensagens do Monitor e o registro de foco delas. As teclas guardadas (tabela própria, que
// só cresce) ficam: não contam tentativa nem aparecem ao aluno.
function clearSeedRun(memory, applicationIds) {
    const fromSeedRun = item => !!item && applicationIds.has(item.applicationId);
    memory.submissions = (memory.submissions || []).filter(item => !fromSeedRun(item));
    const states = memory.studentExamState && typeof memory.studentExamState === 'object' ? memory.studentExamState : {};
    Object.keys(states).forEach(key => { if (fromSeedRun(states[key])) delete states[key]; });
    if (Array.isArray(memory.broadcastMessages)) memory.broadcastMessages = memory.broadcastMessages.filter(item => !fromSeedRun(item));
    if (Array.isArray(memory.proctoringLogs)) memory.proctoringLogs = memory.proctoringLogs.filter(item => !fromSeedRun(item));
}

// Alguém já fez (ou começou) a aplicação do seed? Entrega ou tentativa guardada com o id dela.
function hasSeedRun(memory, applicationId) {
    if ((memory.submissions || []).some(item => item && item.applicationId === applicationId)) return true;
    const states = memory.studentExamState && typeof memory.studentExamState === 'object' ? memory.studentExamState : {};
    return Object.values(states).some(item => item && item.applicationId === applicationId);
}

// O gabarito da prova volta bloqueado (turma, aluno, grupo e liberação agendada).
function lockAnswerKey(cls, examKey) {
    const answerKey = `Gabarito_${examKey}`;
    cls.releasedItems[answerKey] = false;
    Object.values(cls.studentReleasedItems && typeof cls.studentReleasedItems === 'object' ? cls.studentReleasedItems : {})
        .forEach(items => { if (items && typeof items === 'object' && items[answerKey] === true) items[answerKey] = false; });
    clearGroupReleasesOf(cls, answerKey);
    if (cls.releaseSchedule && typeof cls.releaseSchedule === 'object') delete cls.releaseSchedule[answerKey];
}

// Seed de novo na prova dos seis tipos (ainda a do seed): tira tudo o que ficou ligado à
// regular e à segunda chamada do seed (clearSeedRun), mais as entregas do seed (id próprio),
// e o gabarito da prova volta bloqueado.
function resetTypesExamRun(memory, cls) {
    clearSeedRun(memory, new Set([IDS.regular, IDS.secondCall]));
    memory.submissions = memory.submissions.filter(item => !String((item && item.id) || '').startsWith(`${IDS.submissionPrefix}ircom2_`));
    lockAnswerKey(cls, TYPES_EXAM);
}

// Próximo dia útil (segunda a sexta) depois de hoje, no relógio da escola: 'AAAA-MM-DD'.
function nextWeekday(now, timezone) {
    for (let days = 1; days <= 7; days += 1) {
        const date = schoolTime.schoolDateOf(now + days * DAY_MS, timezone);
        const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
        if (weekday !== 0 && weekday !== 6) return date;
    }
    return schoolTime.schoolDateOf(now + DAY_MS, timezone);
}

// A agendada precisa ser refeita? Sumiu, terminou, foi cancelada ou ficou preparada com o
// horário de abrir no passado (ou perdida): o seed de outro dia agenda de novo.
function scheduledNeedsRefresh(application, now) {
    if (!application) return true;
    if (['finished', 'cancelled'].includes(application.status)) return true;
    if (application.status !== 'prepared') return false;
    const agenda = examSchedule.applicationAgenda(application);
    return !agenda || agenda.perdida === true || Number(agenda.abreEm) <= now;
}

// Seed completo (fase 4, D1; pendência da J0): nenhuma aplicação fica aberta. A que sobrou em
// sala de espera, em andamento ou pausada (a do e2e que não foi encerrada, como a "Prova E2E
// fluxo editada" do exam-flow, ou a da demonstração anterior) é encerrada como o professor
// faz no Monitor com "Salvar e entregar respostas": a resposta de quem estava fazendo vira
// entrega (nada se perde) e o encerramento fica na Auditoria, pelo 'sistema', com o motivo
// 'demonstracao'.
// Vale para toda a pasta da demonstração (o seed só existe em TEST_MODE, que nunca abre a
// pasta de verdade). As preparadas ficam (o aluno não as vê); as da demonstração são montadas
// de novo logo depois, sem o que a anterior deixou nelas. Devolve os ids encerrados.
function closeOpenApplications(memory, { now = Date.now() } = {}) {
    const open = (memory.examApplications || []).filter(item => item && ACTIVE_APPLICATION_STATUSES.has(item.status));
    return open.filter(application => {
        const cls = (memory.classes || []).find(item => item && item.name === application.studentClass
            && String(item.courseId || '') === String(application.courseId || '')) || null;
        try {
            finishApplication(memory, { application, cls, policy: 'submit', actor: 'sistema', reason: 'demonstracao', now });
            return true;
        } catch (error) {
            console.error(`Seed: não foi possível encerrar a aplicação ${application.id}:`, error.message);
            return false;
        }
    }).map(application => application.id);
}

// ------------------------------------------------------------ entrada
// memory: db.memory; cls: a turma 1DES; students: [{ name, email }] na ordem do seed
// (a Alice é a primeira); actor: o e-mail do professor de teste. Devolve o resumo para a
// resposta do seed.
// completar: só o que falta (os botões de acesso rápido do login chamam o seed a cada
// clique): a prova dos seis tipos, a regular, a segunda chamada e a agendada que já existem
// ficam como estão, com a tentativa da Alice, as correções do professor, o gabarito
// corrigido ou liberado. Só a agendada vencida que ninguém fez ganha horário novo.
function seedExamDemo(memory, { cls, students, actor, now = Date.now(), timezone, completar = false } = {}) {
    if (!memory || !cls || !Array.isArray(students) || students.length < 9) return null;
    memory.evaluations = memory.evaluations || {};
    memory.submissions = memory.submissions || [];
    cls.onlineExamConfigs = cls.onlineExamConfigs || {};
    cls.releasedItems = cls.releasedItems || {};
    const summary = { exam: TYPES_EXAM, scheduledExam: SCHEDULED_EXAM, image: `/uploads/${DEMO_IMAGE}`, regularSubmissions: 0, secondCall: [], scheduled: null };

    ensureDemoImage();
    const current = memory.evaluations[TYPES_EXAM];
    if (!current || isGenericSeedEvaluation(current) || (!completar && isUntouchedDemo(current))) {
        memory.evaluations[TYPES_EXAM] = typesEvaluation(now);
    }
    const typesExam = memory.evaluations[TYPES_EXAM];

    // A prova editada pela tela não ganha aplicações nem entregas de demonstração refeitas.
    // Com completar, a demonstração que já está montada fica como está.
    const typesReady = !!findApplication(memory, IDS.regular) && !!findApplication(memory, IDS.secondCall)
        && Array.isArray(cls.examHistory && cls.examHistory[TYPES_EXAM])
        && cls.examHistory[TYPES_EXAM].some(entry => entry && entry.id === IDS.typesHistory);
    if (isUntouchedDemo(typesExam) && !(completar && typesReady)) {
        // A configuração salva e a regular são sempre refeitas da avaliação do seed: o
        // gabarito corrigido, a questão anulada ou trocada e os avisos de questão da
        // demonstração anterior não ficam (nem na segunda chamada, que nasce da configuração).
        const entry = ensureHistoryEntry(cls, TYPES_EXAM, IDS.typesHistory, typesExam, now, { label: 'Demonstração: seis tipos', durationMinutes: 50, replace: true });

        // Seed de novo: o que a demonstração anterior deixou nas aplicações do seed sai antes.
        resetTypesExamRun(memory, cls);

        // Regular, encerrada há dois dias, com as entregas dos alunos 2 a 9 (Bruno a Isabela).
        const startedAt = now - 2 * DAY_MS;
        const regular = newApplication({ id: IDS.regular, examKey: TYPES_EXAM, entry, cls, actor, now: startedAt - 10 * 60 * 1000 });
        transitionExamApplication(regular, 'start', { actor, now: startedAt });
        transitionExamApplication(regular, 'finish', { actor, now: startedAt + 55 * 60 * 1000 });
        upsertApplication(memory, regular);
        const rows = regularSubmissions({ application: regular, evaluation: typesExam, students: students.slice(1, 1 + REGULAR_ANSWERS.length), now });
        memory.submissions = memory.submissions.concat(rows);
        summary.regularSubmissions = rows.length;

        // Segunda chamada para quem não entregou na regular (D15): sempre refeita preparada
        // (mesmo id), também quando a anterior ficou em andamento ou já foi encerrada.
        const participants = secondCallEmails(memory, { studentClass: cls.name, courseId: cls.courseId, examKey: TYPES_EXAM });
        const secondCall = upsertApplication(memory, newApplication({
            id: IDS.secondCall, examKey: TYPES_EXAM, entry, cls, actor, now,
            extra: { finalidade: 'segunda_chamada', participants },
        }));
        summary.secondCall = [...secondCall.participants];
        // Uma aplicação da mesma prova que o professor abriu pela tela e está em andamento
        // segue como está (configuração da turma e prova ativa são dela).
        const otherActive = (memory.examApplications || []).some(item => item
            && item.examKey === TYPES_EXAM && item.id !== IDS.secondCall && item.id !== IDS.regular
            && item.studentClass === cls.name && item.courseId === cls.courseId
            && ACTIVE_APPLICATION_STATUSES.has(item.status));
        if (!otherActive) {
            cls.onlineExamConfigs[TYPES_EXAM] = applicationToOnlineConfig(secondCall, cls.onlineExamConfigs[TYPES_EXAM] || {});
            cls.releasedItems[TYPES_EXAM] = false;
            if (cls.activeExamKey === TYPES_EXAM) cls.activeExamKey = null;
        }
    }

    if (completar && typesReady && isUntouchedDemo(typesExam)) {
        summary.secondCall = [...(findApplication(memory, IDS.secondCall).participants || [])];
        summary.regularSubmissions = (memory.submissions || []).filter(item => item && item.applicationId === IDS.regular).length;
    }

    // Prova agendada (D25): a FECOP_4 abre no próximo dia útil às 08:00 e fecha às 09:30.
    const scheduledExam = memory.evaluations[SCHEDULED_EXAM];
    if (scheduledExam && Array.isArray(scheduledExam.questions) && scheduledExam.questions.length) {
        let scheduled = findApplication(memory, IDS.scheduled);
        // Com completar, a agendada que alguém já fez (entrega ou tentativa) fica como está.
        const keepRun = completar && !!scheduled && hasSeedRun(memory, IDS.scheduled);
        if (scheduledNeedsRefresh(scheduled, now) && !keepRun) {
            // A agendada é refeita com o mesmo id: o que a anterior deixou (entregas,
            // tentativas, mensagens e foco) sai antes, senão quem a fez ficava com "Limite de
            // tentativas atingido" e a entrega velha aparecia na nova; o gabarito volta bloqueado.
            clearSeedRun(memory, new Set([IDS.scheduled]));
            lockAnswerKey(cls, SCHEDULED_EXAM);
            const entry = ensureHistoryEntry(cls, SCHEDULED_EXAM, IDS.scheduledHistory, scheduledExam, now, { label: 'Demonstração: agendada', durationMinutes: 45, replace: true });
            const date = nextWeekday(now, timezone);
            const abreEm = schoolTime.deadlineFromLocal(date, '08:00', timezone);
            const fechaEm = schoolTime.deadlineFromLocal(date, '09:30', timezone);
            scheduled = newApplication({ id: IDS.scheduled, examKey: SCHEDULED_EXAM, entry, cls, actor, now });
            scheduled.agenda = examSchedule.createAgenda({ abreEm, fechaEm }, { actor, now });
            upsertApplication(memory, scheduled);
        }
        cls.onlineExamConfigs[SCHEDULED_EXAM] = applicationToOnlineConfig(scheduled, cls.onlineExamConfigs[SCHEDULED_EXAM] || {});
        if (scheduled.status === 'prepared') {
            cls.releasedItems[SCHEDULED_EXAM] = false;
            if (cls.activeExamKey === SCHEDULED_EXAM) cls.activeExamKey = null;
        }
        const agenda = examSchedule.applicationAgenda(scheduled);
        summary.scheduled = agenda ? { abreEm: Number(agenda.abreEm), fechaEm: Number(agenda.fechaEm), status: scheduled.status } : null;
    }
    return summary;
}

module.exports = {
    DEMO_IMAGE,
    DEMO_MARK,
    IDS,
    SCHEDULED_EXAM,
    TYPES_EXAM,
    clearSeedRun,
    closeOpenApplications,
    demoNetworkPng,
    seedExamDemo,
    typesEvaluationQuestions,
};
