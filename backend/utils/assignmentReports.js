// ---------------------------------------------------------------------------
// Relatório "Entregas pendentes" (fase 3, C23 / P1-k; FUN-01 e FUN-12, contrato C4 do P1
// e reports do plano). Entra no motor de utils/reports.js (registerReport, no fim deste
// arquivo) e é carregado por reportDefinitions.js, como 'responsaveis-a-avisar'.
//
// Uma linha por aluno e tarefa em que o aluno ainda deve a entrega: sem versão nem entrega
// em mãos ('nao_entregue', inclusive com a nota zero explícita do professor) ou com o
// pedido para refazer ainda sem a versão nova ('refazer'). Só tarefas publicadas e já
// abertas das turmas do filtro (rascunho, arquivada e a que ainda não abriu ficam de fora;
// a que não abriu, com aviso) e só os alunos ativos do escopo, do grupo e do aluno
// escolhidos (ctx.alunosDaTurma).
//
// Nada é recalculado aqui (contrato C4): a classificação de cada aluno é a das contagens
// da tela da tarefa (assignments.assignmentRosterStatus, a mesma de
// assignmentStatusSummary), o prazo é o efetivo do aluno (prorrogação e "refazer"), a
// situação é a da lista do aluno (studentSituation e situationForClass, com a turma
// encerrada) e os dias de atraso contam como o desconto conta (por dia iniciado,
// lateDaysStarted). O resumo soma assignmentStatusSummary de cada tarefa com os mesmos
// alunos: 'pendentes' é a soma de naoEntregues + refazer e bate com o número de linhas.
//
// Situação: a que o aluno vê, com duas marcas para o professor. A nota zero devolvida sem
// entrega vira 'Não entregou (nota zero)' (o aluno vê "Devolvida" com o zero); a nota zero
// só salva (o aluno ainda não vê e ainda pode enviar) leva '· nota zero ainda não
// devolvida' depois da situação do aluno ('Atrasada · nota zero ainda não devolvida').
//
// A tela da tarefa conta também quem já tem registro na tarefa e não está mais ativo na
// turma (mudou de turma, cadastro encerrado ou anonimizado: assignmentRoster). Esses não
// viram linha: sem filtro de grupo nem de aluno (ou com o filtro de um aluno que não está
// mais ativo na turma), um aviso conta quantas pendências deles ficaram de fora, para a soma das linhas com o aviso bater com os "Sem envio" mais os
// "Refazer" da tela. "Esperando correção" é o "Para corrigir" da tela (de todos os alunos
// da tarefa; com filtro de grupo ou de aluno, só os deles).
//
// Permissão própria: 'page.assignments' (além de reports.view): administrador, professor
// (turmas dele) e Coordenação (só consulta). A Secretaria, que não vê Tarefas, recebe
// 403 report_forbidden do motor; o Professor auxiliar, sem reports.view, é barrado antes,
// pela guarda do painel (403 genérico de permissão).
// ---------------------------------------------------------------------------
const assignments = require('./assignments.js');
const schoolTime = require('./schoolTime.js');
const { publicStudentEmail } = require('./studentIdentity.js');
const { displayName } = require('./students.js');
const { compareOrdinal, compareText } = require('./textSearch.js');

const PENDING_REPORT_ID = 'entregas-pendentes';
const PENDING_SITUATIONS = new Set(['nao_entregue', 'refazer']);

// Situação na linha do relatório, pelo código da situação do aluno.
const SITUATION_LABELS = Object.freeze({
    a_fazer: 'A fazer (no prazo)',
    atrasada: 'Atrasada',
    refazer: 'Refazer',
    encerrada_sem_envio: 'Encerrada sem envio',
});
const ZERO_LABEL = 'Não entregou (nota zero)';
const ZERO_NOT_RETURNED_SUFFIX = 'nota zero ainda não devolvida';
const CLOSED_CLASS_LABEL = 'Turma encerrada';

function text(value) {
    return String(value === undefined || value === null ? '' : value).trim();
}

function plural(count, one, many) {
    return `${count} ${count === 1 ? one : many}`;
}

// 'AAAA-MM-DDTHH:MM' no relógio da escola (o tipo dataHora do motor), ou null.
function schoolDateTime(ms, fuso) {
    const parts = ms === null || ms === undefined ? null : schoolTime.localParts(ms, fuso);
    return parts ? `${parts.date}T${parts.time}` : null;
}

// Situação do aluno na linha: a da lista dele (com os rótulos curtos de SITUATION_LABELS;
// com a turma encerrada, o que situationForClass mostra a ele), mais as marcas da nota
// zero sem entrega (ver o cabeçalho).
function situationLabel(row, situation) {
    const sub = row.submission ? assignments.normalizeSubmission(row.submission) : null;
    const zeroWithoutDelivery = row.situacao === 'nao_entregue' && !!sub && !!sub.grade;
    // Zero devolvido: a entrega não vem mais, mas continua não entregue (é a conta de
    // naoEntregues na tela da tarefa).
    if (zeroWithoutDelivery && assignments.isReturned(sub)) return ZERO_LABEL;
    let label = '';
    if (situation && situation.turmaEncerrada && situation.label === CLOSED_CLASS_LABEL) label = CLOSED_CLASS_LABEL;
    else if (situation) label = SITUATION_LABELS[situation.code] || situation.label || '';
    // Zero só salvo: o aluno ainda vê a tarefa como antes (e pode enviar).
    if (!zeroWithoutDelivery) return label;
    return label ? `${label} · ${ZERO_NOT_RETURNED_SUFFIX}` : ZERO_NOT_RETURNED_SUFFIX;
}

function leftOutNotice(count) {
    return count === 1
        ? '1 pendência de aluno que não está mais ativo na turma (mudou de turma ou teve o cadastro encerrado) ficou de fora; ela continua na lista da tarefa, em Tarefas.'
        : `${count} pendências de alunos que não estão mais ativos na turma (mudaram de turma ou tiveram o cadastro encerrado) ficaram de fora; elas continuam na lista da tarefa, em Tarefas.`;
}

function buildPendingDeliveriesReport(memory, account, ctx) {
    const now = Number.isFinite(ctx.now) ? ctx.now : Date.now();
    const fuso = ctx.fuso || undefined;
    const linhas = [];
    const alunosComPendencia = new Set();
    let tarefas = 0;
    let naoAbertas = 0;
    let paraCorrigir = 0;
    let pendentesPeloResumo = 0;
    let foraDaTurma = 0;
    // Com filtro de grupo ou de aluno, o relatório é só deles: nada de aviso dos outros.
    const wholeClass = !ctx.grupo && !ctx.aluno;

    ctx.turmas.forEach(cls => {
        const students = new Map(ctx.alunosDaTurma(cls).map(student => [text(student.email).toLowerCase(), student]).filter(([email]) => email));
        const emails = [...students.keys()];
        const classOpen = assignments.classAcceptsSubmissions(cls);
        assignments.assignmentsForClass(memory, { courseId: cls.courseId, studentClass: cls.name, statuses: ['publicada'] }).forEach(raw => {
            const task = assignments.normalizeAssignment(raw);
            if (!assignments.isVisibleToStudent(task, { now })) {
                naoAbertas += 1;
                return;
            }
            tarefas += 1;
            const summary = assignments.assignmentStatusSummary(memory, task, { emails });
            pendentesPeloResumo += summary.naoEntregues + summary.refazer;
            const rows = assignments.assignmentRosterStatus(memory, task, { emails: wholeClass ? null : emails });
            if (wholeClass) {
                // Todos os alunos da tarefa, como na tela: "Para corrigir" de todos e as
                // pendências de quem não está mais ativo na turma (só no aviso).
                paraCorrigir += assignments.assignmentStatusSummary(memory, task).paraCorrigir;
                foraDaTurma += rows.filter(row => PENDING_SITUATIONS.has(row.situacao) && !students.has(row.studentEmail)).length;
            } else {
                paraCorrigir += summary.paraCorrigir;
                // Filtro de um aluno que não está mais ativo na turma (inativo, mudou de
                // turma): ele não vira linha, mas as pendências dele entram no aviso, para o
                // relatório não dizer "Nenhuma entrega pendente" (J4, leve do C23).
                const alunoEmail = !ctx.grupo && ctx.aluno ? text(ctx.aluno.email).toLowerCase() : '';
                if (alunoEmail && !students.has(alunoEmail)) {
                    foraDaTurma += assignments.assignmentRosterStatus(memory, task, { emails: [alunoEmail] })
                        .filter(row => PENDING_SITUATIONS.has(row.situacao) && row.studentEmail === alunoEmail).length;
                }
            }
            rows.forEach(row => {
                if (!PENDING_SITUATIONS.has(row.situacao) || !students.has(row.studentEmail)) return;
                const student = students.get(row.studentEmail);
                const acceptance = assignments.submissionAcceptance(task, row.submission, { now });
                const situation = assignments.situationForClass(
                    assignments.studentSituation(task, row.submission, { now, timezone: fuso }),
                    classOpen,
                );
                alunosComPendencia.add(row.studentEmail);
                linhas.push({
                    turma: cls.name,
                    aluno: displayName(student) || publicStudentEmail(student),
                    matricula: text(student && student.matricula),
                    tarefa: task.title,
                    situacao: situationLabel(row, situation),
                    prazo: schoolDateTime(acceptance.window.dueAt, fuso),
                    diasAtraso: assignments.lateDaysStarted(acceptance.lateMs),
                    prazoIndividual: acceptance.window.individual === true,
                    _taskDueAt: task.dueAt,
                });
            });
        });
    });

    // Por turma e, dentro dela, tarefa por tarefa (a de prazo mais antigo primeiro; sem
    // prazo no fim), com os alunos de cada tarefa juntos, mesmo os de prazo individual.
    const dueKey = row => (row._taskDueAt === null ? Infinity : row._taskDueAt);
    linhas.sort((a, b) => compareText(a.turma, b.turma)
        || (dueKey(a) - dueKey(b))
        || compareText(a.tarefa, b.tarefa)
        || compareText(a.aluno, b.aluno)
        || compareOrdinal(a.matricula, b.matricula));

    const avisos = [];
    if (naoAbertas) {
        avisos.push(naoAbertas === 1
            ? '1 tarefa publicada ainda não abriu para os alunos e ficou de fora.'
            : `${naoAbertas} tarefas publicadas ainda não abriram para os alunos e ficaram de fora.`);
    }
    if (!tarefas) {
        avisos.push('Nenhuma tarefa publicada e aberta nas turmas escolhidas.');
    } else if (!linhas.length && !foraDaTurma) {
        avisos.push('Nenhuma entrega pendente: os alunos entregaram todas as tarefas abertas.');
    }
    if (foraDaTurma) avisos.push(leftOutNotice(foraDaTurma));
    if (paraCorrigir) avisos.push(`${plural(paraCorrigir, 'entrega espera', 'entregas esperam')} correção (veja em Tarefas).`);

    return {
        colunas: [
            { id: 'turma', rotulo: 'Turma', tipo: 'texto' },
            { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' },
            { id: 'matricula', rotulo: 'Matrícula', tipo: 'texto' },
            { id: 'tarefa', rotulo: 'Tarefa', tipo: 'texto', cartao: 1 },
            { id: 'situacao', rotulo: 'Situação', tipo: 'texto', cartao: 2 },
            { id: 'prazo', rotulo: 'Prazo do aluno', tipo: 'dataHora', cartao: 3 },
            { id: 'diasAtraso', rotulo: 'Dias de atraso', tipo: 'numero', cartao: 4 },
            { id: 'prazoIndividual', rotulo: 'Prazo individual', tipo: 'texto' },
        ],
        linhas: linhas.map(({ _taskDueAt, ...row }) => row),
        resumo: {
            tarefas,
            pendentes: pendentesPeloResumo,
            alunosComPendencia: alunosComPendencia.size,
            foraDoPrazo: linhas.filter(row => row.diasAtraso > 0).length,
            paraCorrigir,
        },
        avisos,
    };
}

module.exports = {
    PENDING_REPORT_ID,
    SITUATION_LABELS,
    buildPendingDeliveriesReport,
};

// O relatório entra no motor depois do module.exports (como 'responsaveis-a-avisar' em
// guardianNotice.js): reportDefinitions.js (que reports.js carrega) também carrega este
// módulo no fim, para o relatório estar no catálogo mesmo quando ninguém o carregou antes.
require('./reports.js').registerReport({
    id: PENDING_REPORT_ID,
    titulo: 'Entregas pendentes',
    descricao: 'Quem ainda não entregou as tarefas abertas da turma (e quem precisa refazer), com o prazo de cada aluno, a situação e os dias de atraso.',
    permissao: 'page.assignments',
    filtros: { curso: 'obrigatorio', turma: 'opcional', grupo: 'opcional', aluno: 'opcional' },
    build: buildPendingDeliveriesReport,
});
