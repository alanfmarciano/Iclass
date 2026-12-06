// Dashboard v3 — agregadores das faixas "Agora", "Precisa de você" e "Pulso".
// Funções puras: recebem memory + contexto resolvido (turma, curso, alunos já
// escopados pelo professor) e devolvem os payloads dos endpoints. Nada aqui lê
// req/res nem aplica permissão — isso é papel da rota (adminDashboard.js).
//
// Armadilha de datas (ver PLANO_DASHBOARD_V3.md §2.3): `submissions.timestamp` é
// string ISO, `attendance.date` é 'YYYY-MM-DD' e `moduleAccess.timestamp` é número
// em ms. Toda normalização acontece AQUI, na entrada — nunca no consumidor.

const attendanceUtil = require('./attendance.js');
const academicCalendar = require('./academicCalendar.js');
const { buildGradeGroups, scopeSubmissionsToContext } = require('./gradebook.js');
const { studentSessionByEmail } = require('./authSessions.js');
const { daysWithoutAccess, moduleAccessIndex, studentCountsForAccess } = require('./studentLastAccess.js');
const schoolTime = require('./schoolTime.js');
const { collectInstructorQueue } = require('./studentFeeds.js');
const { applicationParticipant } = require('./examApplications.js');
const { isClosedStudentStatus } = require('./students.js');

const DIA_MS = 86400000;
// "Sem acesso há 14 dias ou mais" do cartão Engajamento (o relatório "Sem acesso há N dias"
// com N = 14).
const SEM_ACESSO_DIAS = 14;
const AULA_PADRAO_MIN = 50; // grade só tem o início; o fim é o início da próxima ou +50min
const ONLINE_JANELA_MIN = 5;
const ACTIVE_APP = new Set(['waiting', 'running', 'paused']);

function lower(v) { return String(v || '').trim().toLowerCase(); }
function emailSet(students) { return new Set(students.map(s => lower(s.email)).filter(Boolean)); }
function tsOf(value) { // aceita ISO, ms numérico ou Date — devolve ms ou null
    if (value == null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
}
function addDays(ymd, days) {
    const d = new Date(`${ymd}T12:00:00Z`); // meio-dia evita rollover de fuso
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}
function minToHHMM(min) {
    if (min == null) return '';
    return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}
function discNameMap(course) {
    const map = {};
    ((course && course.disciplinas) || []).forEach(d => { map[d.id] = d.nome; });
    return map;
}
function aulaNome(discMap, aula) {
    return discMap[aula.disciplinaId] || aula.disciplinaId || `Aula ${aula.ordem}`;
}
function evalTitle(memory, examKey) {
    const ev = (memory.evaluations || {})[examKey];
    return (ev && (ev.title || ev.titulo)) || examKey;
}

// Registros de chamada de hoje para a turma (origin 'chamada', alunos do escopo), sem o
// arquivado na mesclagem de cadastros (C22).
function chamadaHoje(memory, cls, emails, today) {
    return (memory.attendance || []).filter(r => r.date === today && r.origin === 'chamada' && !attendanceUtil.isArchivedAttendanceRecord(r)
        && (!cls || !r.studentClass || r.studentClass === cls.name)
        && emails.has(lower(r.studentEmail)));
}
// Situação da chamada de hoje: 'concluida', 'rascunho' ou 'nao_lancada'. Chamada da turma
// inteira concluída vale como antes. Chamada por grupo (P5-S5: registro com grupoId) só
// conclui o dia quando todo aluno ativo da turma tem a chamada concluída; senão fica
// 'rascunho' com parcial (faltam: quantos alunos ativos ainda sem chamada concluída).
function chamadaResumoHoje(memory, cls, students, today) {
    const emails = emailSet(students);
    const recs = chamadaHoje(memory, cls, emails, today);
    const concluded = recs.filter(r => r.concluida);
    if (concluded.some(r => !r.grupoId)) return { status: 'concluida', parcial: false, faltam: 0 };
    if (concluded.length) {
        const done = new Set(concluded.map(r => lower(r.studentEmail)));
        const faltam = students.filter(s => s && s.email && !isClosedStudentStatus(s.status) && !done.has(lower(s.email))).length;
        if (!faltam) return { status: 'concluida', parcial: false, faltam: 0 };
        return { status: 'rascunho', parcial: true, faltam };
    }
    return { status: recs.length ? 'rascunho' : 'nao_lancada', parcial: false, faltam: 0 };
}

// Aplicações da turma (courseId é opcional em aplicações antigas).
function classApplications(memory, cls, course) {
    if (!cls) return [];
    return (memory.examApplications || []).filter(a => a.studentClass === cls.name
        && (!a.courseId || !course || String(a.courseId) === String(course.id)));
}

// ---------------------------------------------------------------------------
// AGORA — o que está acontecendo nesta turma neste minuto.
// ---------------------------------------------------------------------------
function computeNow({ memory, cls, course, students, today, nowMin, now }) {
    const cfg = attendanceUtil.effectiveAttendanceConfig(cls);
    const discMap = discNameMap(course);
    const emails = emailSet(students);
    // Hoje pelo calendário (FUN-15): em dia não letivo ou fora do período letivo não há
    // aula em curso, e naoLetivo diz por quê ("Hoje não tem aula: <nome>").
    const hoje = cls ? academicCalendar.dayStatus(memory, cls, today) : null;
    const grade = hoje ? hoje.aulas : [];

    const bounds = grade.map((a, i) => {
        const ini = attendanceUtil.hhmmToMin(a.inicio);
        const next = grade[i + 1] ? attendanceUtil.hhmmToMin(grade[i + 1].inicio) : null;
        const fim = ini == null ? null : (next != null && next > ini ? next : ini + AULA_PADRAO_MIN);
        return { ...a, iniMin: ini, fimMin: fim };
    });
    const emCurso = bounds.find(a => a.iniMin != null && nowMin >= a.iniMin && nowMin < a.fimMin);
    const chamada = chamadaResumoHoje(memory, cls, students, today);
    const chamadaStatus = chamada.status;

    const aula = emCurso ? {
        ordem: emCurso.ordem,
        disciplinaId: emCurso.disciplinaId || '',
        nome: aulaNome(discMap, emCurso),
        inicio: emCurso.inicio || '',
        fim: minToHHMM(emCurso.fimMin),
        toleranciaMin: cfg.toleranciaMin,
        chamadaStatus,
        // Chamada feita só para um grupo (P5-S5): o resto da turma ainda falta.
        ...(chamada.parcial ? { chamadaParcial: true } : {}),
    } : null;

    // Fora de horário: aponta a próxima aula (hoje mais tarde, ou nos próximos 7 dias).
    // O dia não letivo com grade não conta nos 7 (a próxima aula pula o feriado e o
    // recesso), até 60 dias à frente.
    let proximaAula = null;
    if (!emCurso && cls) {
        const depois = bounds.find(a => a.iniMin != null && a.iniMin > nowMin);
        if (depois) {
            proximaAula = { data: today, inicio: depois.inicio || '', nome: aulaNome(discMap, depois) };
        } else {
            let limite = 7;
            for (let d = 1; d <= limite && d <= 60 && !proximaAula; d++) {
                const ds = addDays(today, d);
                const dia = academicCalendar.dayStatus(memory, cls, ds);
                const g = dia.aulas;
                if (g.length) proximaAula = { data: ds, inicio: g[0].inicio || '', nome: aulaNome(discMap, g[0]) };
                else if (dia.naoLetivo && dia.aulasGrade.length) limite++;
            }
        }
    }

    const apps = classApplications(memory, cls, course);
    const ativa = apps.find(a => ACTIVE_APP.has(a.status));
    let aplicacao = null;
    if (ativa) {
        // Aplicação só para alguns alunos (segunda chamada, lista escolhida; P3-S7): o
        // total é o da lista e só contam as entregas desta aplicação.
        const restrita = Array.isArray(ativa.participants);
        const alvo = restrita ? students.filter(s => applicationParticipant(ativa, s.email)) : students;
        const alvoEmails = restrita ? emailSet(alvo) : emails;
        const entregues = new Set((memory.submissions || [])
            .filter(s => s.examKey === ativa.examKey && s.student && alvoEmails.has(lower(s.student.email))
                && (!restrita || s.applicationId === ativa.id))
            .map(s => lower(s.student.email))).size;
        aplicacao = {
            id: ativa.id, examKey: ativa.examKey, titulo: evalTitle(memory, ativa.examKey),
            status: ativa.status, entregues, total: alvo.length, endsAt: ativa.endsAt || null,
        };
    }
    // `startsAt` da aplicação, nunca o estado ativo da turma — database.js reseta
    // `activeExamKey` a cada boot, então o estado ativo não sobrevive a reinícios.
    const futuras = apps
        .filter(a => ['prepared', 'waiting'].includes(a.status) && Number(a.startsAt) > now)
        .sort((a, b) => Number(a.startsAt) - Number(b.startsAt));
    const proximaAplicacao = futuras[0]
        ? { id: futuras[0].id, titulo: evalTitle(memory, futuras[0].examKey), startsAt: Number(futuras[0].startsAt) }
        : null;

    // "0 conectados" precisa de janela e da última leitura: a presença (lastSeen) não é
    // gravada, e depois de um reinício a sessão retomada aparece offline até o próximo
    // ping, então zero sem contexto é indistinguível de reboot do servidor. A sessão é
    // lida pelo authSessions (chave própria, e-mail em minúsculas).
    let count = 0, ultimoAcessoAt = null;
    students.forEach(s => {
        const sess = studentSessionByEmail(memory, s.email);
        const ts = typeof sess === 'number' ? sess : (sess && (sess.lastSeen || sess.lastPing)) || null;
        if (ts == null) return;
        if (now - ts <= ONLINE_JANELA_MIN * 60000) count++;
        if (ultimoAcessoAt == null || ts > ultimoAcessoAt) ultimoAcessoAt = ts;
    });

    return {
        aula, proximaAula, aplicacao, proximaAplicacao,
        online: { count, janelaMin: ONLINE_JANELA_MIN, ultimoAcessoAt },
        // Hoje é dia não letivo para a turma ({ id, nome, tipo, tipoRotulo, inicio, fim,
        // escopo }) ou null; foraDoPeriodo: hoje está fora do período letivo dela.
        naoLetivo: hoje ? hoje.naoLetivo : null,
        foraDoPeriodo: !!(hoje && hoje.foraDoPeriodo),
    };
}

// ---------------------------------------------------------------------------
// PRECISA DE VOCÊ — cada item é uma pendência com destino clicável.
// `viewer` (fase 3, P5-S7a): a conta de quem vê, para os provedores cujo item é da conta
// (as conversas com mensagem nova são do instrutor da conversa); sem ele, eles não entram.
// `canSeeMatriculas` vem da rota (quem aprova matrícula); `pendingEnrollments`, quando
// vem, é a contagem já filtrada pelo escopo de quem vê (Secretaria: só os cursos das
// escolas dela) e substitui a soma dos pedidos de `students`; snooze é aplicado na rota.
// `extras` (contrato da fase 2): blocos montados pela rota, cada um já filtrado pelo
// escopo de quem vê. storage (H1-c): { freeBytes, allocatedBytes } quando o banco tem
// espaço a recuperar e quem vê é administrador (db.storageStatus().compactSuggested).
// security (H5b, SEG-06): { recoveryEmails, delayedEmails, waitingEmails, delayedAccounts,
// waitingAccounts, ipAlerts } (waiting*: as da lista que ainda esperam agora) —
// alunos do escopo que pediram nova senha e alunos com o login em espera por senhas
// erradas; contas de instrutor em espera e alertas de muitas senhas erradas vindas do
// mesmo IP, esses dois só para administrador.
// backup (H4b, OPS-03): { falha, atrasado, externoAtrasado, semDestino } de
// utils/backup.js backupAlerts, só para administrador com system.manage.
// entregas (C11 / P1-i): { semCopia, diferentes, espelhoFalhou, discoBaixo } de
// utils/assignmentMirror.js queueAlerts, só para administrador.
// ---------------------------------------------------------------------------
function computeQueue({ memory, cls, course, students, today, now, canSeeMatriculas, pendingEnrollments, viewer = null }, extras = {}) {
    const emails = emailSet(students);
    const items = [];

    // 1. Chamada de hoje não concluída (só em dia letivo: no feriado, no recesso e fora do
    // período letivo da turma o painel não cobra a chamada; FUN-15). Turma encerrada (B10)
    // não recebe mais chamada: o painel não cobra.
    const grade = cls && !academicCalendar.isClassClosed(cls) ? academicCalendar.lessonsForDate(memory, cls, today) : [];
    if (grade.length && students.length) {
        const { status, parcial, faltam } = chamadaResumoHoje(memory, cls, students, today);
        if (status !== 'concluida') {
            const aulas = `${grade.length} ${grade.length === 1 ? 'aula' : 'aulas'} na grade de hoje`;
            items.push({
                id: 'chamada_pendente', tipo: 'chamada_pendente',
                titulo: parcial ? 'Chamada de hoje feita só para parte da turma'
                    : status === 'rascunho' ? 'Chamada de hoje salva como rascunho' : 'Chamada de hoje não lançada',
                detalhe: parcial
                    ? `${aulas} · ${faltam} ${faltam === 1 ? 'aluno ainda sem chamada' : 'alunos ainda sem chamada'} · Chamada`
                    : `${aulas} · Chamada`,
                count: grade.length, tone: 'danger', href: '/chamada', permissao: 'page.dashboard',
            });
        }
    }

    // 2. Dúvidas sem resposta do instrutor há mais de 24h.
    const cutoff = now - DIA_MS;
    const paradas = (memory.forum || []).filter(c => {
        if (c.deleted) return false;
        if (cls && c.studentClass && c.studentClass !== cls.name) return false;
        if (course && c.courseId && String(c.courseId) !== String(course.id)) return false;
        if (c.studentEmail && emails.size && !emails.has(lower(c.studentEmail))) return false;
        if (c.status === 'respondida' || c.status === 'resolvida') return false;
        if ((c.replies || []).some(r => !r.deleted && r.authorRole === 'Instrutor')) return false;
        const ts = tsOf(c.timestamp);
        return ts != null && ts < cutoff;
    });
    if (paradas.length) {
        items.push({
            id: 'duvidas_paradas', tipo: 'duvidas_paradas',
            titulo: 'Dúvidas sem resposta há mais de 24 h',
            detalhe: 'aguardando o instrutor · Fórum',
            count: paradas.length, tone: 'warning', href: '/forum', permissao: 'page.forum',
            // Desde quando a mais antiga espera (o sino mostra "há 3 d").
            at: Math.min(...paradas.map(c => tsOf(c.timestamp))),
        });
    }

    // 3. Alunos sem nenhuma avaliação no curso.
    const avaliados = new Set((memory.submissions || [])
        .filter(s => s.student && (!course || !s.student.courseId || String(s.student.courseId) === String(course.id)))
        .map(s => lower(s.student.email)));
    const semAvaliacao = students.filter(s => !avaliados.has(lower(s.email)));
    if (semAvaliacao.length) {
        items.push({
            id: 'sem_avaliacao', tipo: 'sem_avaliacao',
            titulo: 'Alunos sem nenhuma avaliação',
            detalhe: 'nunca entregaram prova neste curso · Resultados',
            count: semAvaliacao.length, tone: 'info', href: '/resultados', permissao: 'page.results',
        });
    }

    // 4. Matrículas pendentes — só para quem aprova (administrador e Secretaria).
    if (canSeeMatriculas) {
        const pendentes = Number.isFinite(pendingEnrollments) ? pendingEnrollments : students.reduce((sum, s) =>
            sum + ((s.enrollmentRequests || []).filter(r => r.status === 'pending').length), 0);
        if (pendentes) {
            items.push({
                id: 'matriculas', tipo: 'matriculas',
                titulo: 'Solicitações de matrícula pendentes',
                detalhe: 'aguardando aprovação · Matrículas',
                count: pendentes, tone: 'early', href: '/matriculas', permissao: 'page.students',
            });
        }
    }

    // 5. Conteúdo bloqueado de unidade com prova agendada em até 7 dias — o único
    // cruzamento (releasedItems × examApplications.startsAt) que nenhuma tela faz.
    if (cls && course) {
        // A prova agendada (P3-S12) conta pelo horário de abrir; o material com liberação
        // agendada para antes da prova não está "bloqueado".
        const opensAt = a => Number(a.startsAt) || (a.agenda && a.agenda.perdida !== true ? Number(a.agenda.abreEm) : 0);
        const emBreve = classApplications(memory, cls, course).filter(a =>
            ['prepared', 'waiting'].includes(a.status)
            && opensAt(a) > now && opensAt(a) <= now + 7 * DIA_MS);
        const released = cls.releasedItems || {};
        const scheduled = cls.releaseSchedule && typeof cls.releaseSchedule === 'object' ? cls.releaseSchedule : {};
        let bloqueados = 0; let unidade = '';
        emBreve.forEach(app => {
            (course.structure || []).forEach(mod => (mod.units || []).forEach(unit => {
                if (unit.avaliacaoKey !== app.examKey) return;
                const keys = [unit.apostilaKey, ...(unit.files || []).map(f => f.key)].filter(Boolean);
                const releasesBefore = k => Object.prototype.hasOwnProperty.call(scheduled, k)
                    && Number(scheduled[k] && scheduled[k].at) > 0 && Number(scheduled[k].at) <= opensAt(app);
                const faltam = keys.filter(k => !released[k] && !releasesBefore(k)).length;
                if (faltam) { bloqueados += faltam; unidade = unit.name || unidade; }
            }));
        });
        if (bloqueados) {
            items.push({
                id: 'conteudo_bloqueado', tipo: 'conteudo_bloqueado',
                titulo: unidade ? `Conteúdo de "${unidade}" ainda bloqueado` : 'Conteúdo de unidade com prova próxima bloqueado',
                detalhe: 'a prova desta unidade acontece em até 7 dias · Materiais',
                count: bloqueados, tone: 'neutral', href: '/materiais', permissao: 'page.materials',
            });
        }
    }

    // 6. Provas com tempo esgotado recuperadas depois do encerramento da aplicação
    // (tentativas que versões antigas deixavam sem entrega). Entram "em revisão" e
    // podem passar despercebidas quando as notas da aplicação já foram publicadas.
    const recuperadas = (memory.submissions || []).filter(s => s
        && s.recoveredAfterFinish === true
        && s.gradePublished !== true
        && !['archived', 'invalidated'].includes(s.resultStatus)
        && s.student && emails.has(lower(s.student.email))
        && (!course || !s.student.courseId || String(s.student.courseId) === String(course.id))
        && (!cls || !s.student.studentClass || s.student.studentClass === cls.name));
    if (recuperadas.length) {
        items.push({
            id: 'provas_recuperadas', tipo: 'provas_recuperadas',
            titulo: 'Provas recuperadas depois do encerramento',
            detalhe: 'entregues com as respostas salvas no fim do tempo, aguardando revisão · Resultados',
            count: recuperadas.length, tone: 'warning', href: '/resultados', permissao: 'page.results',
        });
    }

    // 7. Banco com muito espaço livre dentro do arquivo (mais de 25% depois de apagar
    // dados): o botão Compactar do cartão Armazenamento devolve esse espaço ao disco.
    const storage = extras && extras.storage;
    if (storage && Number(storage.freeBytes) > 0) {
        const freeMb = Math.max(1, Math.round(Number(storage.freeBytes) / (1024 * 1024)));
        // O número fica na coluna da direita (count, em MB) e também no texto, para a
        // linha se ler sozinha: "12 MB sem uso dentro do arquivo do banco (40%) · ...".
        const allocated = Number(storage.allocatedBytes) || 0;
        const percent = allocated > 0 ? Math.min(100, Math.round((Number(storage.freeBytes) / allocated) * 100)) : null;
        items.push({
            id: 'compactar_banco', tipo: 'compactar_banco',
            titulo: 'Compactar o banco',
            detalhe: `${freeMb} MB sem uso dentro do arquivo do banco${percent !== null ? ` (${percent}%)` : ''} · Sistema → Armazenamento`,
            count: freeMb, tone: 'info', href: '/sistema', permissao: 'system.manage',
        });
    }

    // 8. Segurança das contas (H5b): pedidos de nova senha, logins em espera por senhas
    // erradas e alertas por IP.
    securityQueueItems(extras && extras.security).forEach(item => items.push(item));

    // 9. Backup (H4b, OPS-03): falha, atraso, cópia externa atrasada e destino externo não
    // configurado. Só administrador (a rota manda null para os outros).
    // Sem destino externo, o "Backup só neste computador" fala também dos trabalhos dos
    // alunos (a mesma causa não vira dois itens).
    const entregasExtras = extras && extras.entregas;
    const semCopiaJunto = !!(entregasExtras && entregasExtras.semCopia && extras.backup && extras.backup.semDestino);
    backupQueueItems(extras && extras.backup, { semCopia: semCopiaJunto ? entregasExtras.semCopia : null }).forEach(item => items.push(item));

    // 9b. Arquivos das entregas de tarefa (C11 / P1-i): sem cópia fora deste computador,
    // falha da cópia no destino externo e pouco espaço no disco para os envios.
    assignmentStorageQueueItems(semCopiaJunto ? { ...entregasExtras, semCopia: null } : entregasExtras).forEach(item => items.push(item));

    // 10. Pendências dos provedores da fase 3 (entregas para corrigir, correção
    // pendente, revisão aberta, chamada não cobrada...), depois das de hoje
    // (utils/studentFeeds.js). Sem provedor, a fila é a de antes. Cada item do provedor
    // traz a permissão (permissao); com extras.canAccess (a rota da fila e a do sino
    // passam a de quem vê), fica de fora o item de quem não a tem. Os itens de hoje
    // continuam como eram (cada bloco acima já decide quem os vê).
    const canAccess = extras && typeof extras.canAccess === 'function' ? extras.canAccess : null;
    collectInstructorQueue({ memory, cls, course, students, emails, today, now, canSeeMatriculas: !!canSeeMatriculas, viewer })
        .filter(item => !canAccess || canAccess(item.permissao, item))
        .forEach(item => items.push(item));

    return items;
}

function plural(count, one, many) {
    return `${count} ${count === 1 ? one : many}`;
}

// Itens do backup. count: dias desde o último sucesso (mínimo 1). Falha e atraso não se
// adiam (adiavel: false); "sem destino" adia 24 h, como os outros. semCopia (C11 / P1-i):
// os trabalhos dos alunos que também estão só aqui, no texto do "sem destino".
function backupQueueItems(backup, { semCopia = null } = {}) {
    if (!backup || typeof backup !== 'object') return [];
    const items = [];
    const common = { href: '/sistema', permissao: 'system.manage' };
    if (backup.falha) {
        const externo = backup.falha.alvo === 'externo';
        const message = String(backup.falha.mensagem || '').trim();
        items.push({
            id: 'backup_falhou', tipo: 'backup_falhou',
            titulo: externo ? 'A cópia externa do backup falhou' : 'O backup falhou',
            detalhe: `${message || 'Veja o motivo no cartão Backup'} · Sistema → Backup`,
            count: Math.max(1, Number(backup.falha.dias) || 1), tone: 'danger', adiavel: false, ...common,
        });
    }
    if (backup.atrasado) {
        const dias = Math.max(1, Number(backup.atrasado.dias) || 1);
        items.push({
            id: 'backup_atrasado', tipo: 'backup_atrasado',
            titulo: 'Backup atrasado',
            detalhe: `${backup.atrasado.ultimoSucesso ? `Último backup há ${plural(dias, 'dia', 'dias')}` : 'Nenhum backup feito ainda'} · Sistema → Backup → Fazer backup agora`,
            count: dias, tone: 'danger', adiavel: false, ...common,
        });
    }
    if (backup.externoAtrasado) {
        const dias = Math.max(1, Number(backup.externoAtrasado.dias) || 1);
        items.push({
            id: 'backup_externo_atrasado', tipo: 'backup_externo_atrasado',
            titulo: 'Cópia externa do backup atrasada',
            detalhe: `${backup.externoAtrasado.ultimoSucesso ? `Última cópia no destino externo há ${plural(dias, 'dia', 'dias')}` : 'Nenhuma cópia no destino externo ainda'}; confira o pendrive ou a pasta · Sistema → Backup`,
            count: dias, tone: 'warning', ...common,
        });
    }
    if (backup.semDestino) {
        const arquivos = semCopia ? Math.max(1, Number(semCopia.arquivos) || 1) : 0;
        items.push({
            id: 'backup_sem_destino', tipo: 'backup_sem_destino',
            titulo: arquivos ? 'Backup e trabalhos dos alunos só neste computador' : 'Backup só neste computador',
            detalhe: arquivos
                ? `Os trabalhos dos alunos (${plural(arquivos, 'arquivo', 'arquivos')}, ${sizeText(semCopia.bytes)}) também não têm cópia fora daqui; o backup não os leva. Escolha um pendrive, HD externo ou pasta de rede · Sistema → Backup`
                : 'Escolha um pendrive, HD externo ou pasta de rede para uma cópia fora daqui · Sistema → Backup',
            count: Math.max(1, Number(backup.semDestino.dias) || 1), tone: 'warning', ...common,
        });
    }
    return items;
}

// Tamanho para o texto da fila: 1 KB, 640 KB, 12,4 MB, 3,2 GB (o mesmo arredondamento do
// cartão Armazenamento; 272 bytes não viram "1 MB").
function sizeText(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    const decimal = n => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    if (Math.round(value / 1024) < 1000) return `${Math.max(1, Math.round(value / 1024)).toLocaleString('pt-BR')} KB`;
    if (Math.round((value / (1024 * 1024)) * 10) / 10 < 1000) return `${decimal(value / (1024 * 1024))} MB`;
    return `${decimal(value / (1024 * 1024 * 1024))} GB`;
}

// Itens das entregas de tarefa. A falha da cópia e o disco que já recusa envios não se
// adiam; "sem cópia" e "pouco espaço" adiam 24 h, como os outros.
function assignmentStorageQueueItems(entregas) {
    if (!entregas || typeof entregas !== 'object') return [];
    const items = [];
    const common = { href: '/sistema', permissao: 'system.manage' };
    if (entregas.semCopia) {
        const arquivos = Math.max(1, Number(entregas.semCopia.arquivos) || 1);
        items.push({
            id: 'entregas_sem_copia', tipo: 'entregas_sem_copia',
            titulo: 'Trabalhos dos alunos sem cópia fora deste computador',
            detalhe: `${plural(arquivos, 'arquivo', 'arquivos')} (${sizeText(entregas.semCopia.bytes)}) só neste computador; o backup não leva os trabalhos. Escolha um pendrive ou HD externo · Sistema → Backup`,
            count: arquivos, tone: 'warning', ...common,
        });
    }
    if (entregas.diferentes) {
        // Arquivo deste computador que não confere com o registro da entrega (disco
        // estragado, programa que regravou, ransomware): o espelho não o copia e mantém a
        // cópia boa no destino; "Trazer arquivos" troca o daqui por ela.
        const arquivos = Math.max(1, Number(entregas.diferentes.arquivos) || 1);
        items.push({
            id: 'entregas_arquivo_diferente', tipo: 'entregas_arquivo_diferente',
            titulo: arquivos === 1 ? 'Trabalho de aluno diferente do que foi enviado' : 'Trabalhos de alunos diferentes do que foi enviado',
            detalhe: `${plural(arquivos, 'arquivo', 'arquivos')} deste computador não ${arquivos === 1 ? 'confere' : 'conferem'} com o registro da entrega (disco com defeito ou programa que alterou ${arquivos === 1 ? 'o arquivo' : 'os arquivos'}). ${entregas.diferentes.podeTrazer ? 'A cópia do pendrive ou HD não foi trocada; use "Trazer arquivos do destino externo"' : 'Confira o disco deste computador'} · Sistema → Armazenamento`,
            count: arquivos, tone: 'danger', ...common,
        });
    }
    if (entregas.espelhoFalhou) {
        const message = String(entregas.espelhoFalhou.mensagem || '').trim();
        items.push({
            id: 'entregas_espelho_falhou', tipo: 'entregas_espelho_falhou',
            titulo: 'A cópia dos trabalhos dos alunos no destino externo falhou',
            detalhe: `${message || 'Veja o motivo no cartão Armazenamento'} · Sistema → Armazenamento`,
            count: 1, tone: 'danger', adiavel: false, ...common,
        });
    }
    if (entregas.discoBaixo) {
        const recusando = entregas.discoBaixo.recusando === true;
        const freeMb = Math.max(0, Math.floor((Number(entregas.discoBaixo.freeBytes) || 0) / (1024 * 1024)));
        items.push({
            id: 'entregas_disco_baixo', tipo: 'entregas_disco_baixo',
            titulo: recusando ? 'Disco cheio: os alunos não conseguem enviar trabalhos' : 'Pouco espaço no disco para os trabalhos dos alunos',
            detalhe: `${sizeText(entregas.discoBaixo.freeBytes)} livres; abaixo de ${sizeText(entregas.discoBaixo.minFreeBytes)} os envios são recusados. Libere espaço no disco deste computador · Sistema → Armazenamento`,
            count: freeMb, tone: recusando ? 'danger' : 'warning', ...(recusando ? { adiavel: false } : {}), ...common,
        });
    }
    return items;
}

function countOf(list) {
    return Array.isArray(list) ? list.length : 0;
}

// Texto do item de senhas erradas, como o selo (web/src/features/admin/loginProtection.jsx):
// "o login espera" só enquanto alguma conta da lista ainda espera agora (waiting: as que
// esperam; sem a lista, de uma rota antiga, vale como antes). Passada a espera, a conta
// continua na lista até ser liberada ou sair da memória, e a próxima senha errada volta a
// atrasar: o texto diz isso em vez de prometer uma espera que já acabou (sobra do H5b, J2).
function loginDelayText(waiting, total) {
    const waitingCount = Array.isArray(waiting) ? waiting.length : total;
    if (waitingCount >= total) return 'o login espera antes de tentar de novo';
    if (waitingCount > 0) return `${waitingCount} ${waitingCount === 1 ? 'espera' : 'esperam'} para tentar de novo; nas outras a espera acabou, mas a próxima senha errada volta a atrasar`;
    return '5 senhas erradas seguidas ou mais; a espera acabou, mas a próxima senha errada volta a atrasar';
}

function securityQueueItems(security) {
    if (!security || typeof security !== 'object') return [];
    const items = [];
    const recovery = countOf(security.recoveryEmails);
    if (recovery) {
        items.push({
            id: 'senhas_pedidas', tipo: 'senhas_pedidas',
            titulo: 'Alunos pediram nova senha',
            detalhe: 'gere uma senha temporária em Redefinir senha · Alunos',
            count: recovery, tone: 'warning', href: '/alunos', permissao: 'page.students',
        });
    }
    const delayed = countOf(security.delayedEmails);
    if (delayed) {
        items.push({
            id: 'login_tentativas', tipo: 'login_tentativas',
            titulo: 'Alunos com muitas senhas erradas',
            detalhe: `${loginDelayText(security.waitingEmails, delayed)}; libere em Alunos → Liberar login`,
            count: delayed, tone: 'danger', href: '/alunos', permissao: 'page.students',
        });
    }
    const delayedAccounts = countOf(security.delayedAccounts);
    if (delayedAccounts) {
        items.push({
            id: 'login_tentativas_contas', tipo: 'login_tentativas',
            titulo: 'Contas de instrutor com muitas senhas erradas',
            detalhe: `${loginDelayText(security.waitingAccounts, delayedAccounts)}; libere em Contas → Liberar login`,
            count: delayedAccounts, tone: 'danger', href: '/admins', permissao: 'page.accounts',
        });
    }
    const alerts = Array.isArray(security.ipAlerts) ? security.ipAlerts.filter(alert => alert && alert.ip) : [];
    if (alerts.length) {
        const first = alerts[0];
        items.push({
            id: 'login_ip_alerta', tipo: 'login_ip_alerta',
            titulo: 'Muitas senhas erradas vindas do mesmo endereço',
            detalhe: alerts.length === 1
                ? `${first.count || 50} tentativas em 10 min do IP ${first.ip} · confira os selos em Alunos`
                : `${alerts.length} endereços nas últimas 24 h (o último: ${first.ip}) · confira os selos em Alunos`,
            count: alerts.length, tone: 'danger', href: '/alunos', permissao: 'page.accounts',
            at: Number(first.at) || null,
        });
    }
    return items;
}

// ---------------------------------------------------------------------------
// PULSO — 3 métricas com tendência (janela móvel de 30 dias vs. 30 anteriores).
// Série: 6 fatias de 5 dias, para a sparkline ter eixo temporal real.
// ---------------------------------------------------------------------------
// withGrades === false (conta que não lê nota, como o Professor auxiliar;
// canReadStudentGrades em adminPermissions.js): a média das provas sai vazia (valores
// null, base zerada) e a resposta leva gradesHidden: true; frequência, disciplinas e
// engajamento ficam iguais. timezone: o fuso da escola para os dias sem acesso (padrão:
// o de Sistema, schoolTime.js).
function computeTrends({ memory, students, course, cls, now, withGrades = true, timezone = undefined }) {
    const emails = emailSet(students);
    const courseId = course ? String(course.id) : '';
    const inWin = (ts, startDaysAgo, endDaysAgo) =>
        ts != null && ts > now - startDaysAgo * DIA_MS && ts <= now - endDaysAgo * DIA_MS;
    const sliceLabel = (startDaysAgo) => {
        const d = new Date(now - startDaysAgo * DIA_MS);
        return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    };

    // ---- Frequência (por aula; dedupe por aluno+data; escopo do curso) ----
    const attScoped = (memory.attendance || []).filter(a => emails.has(lower(a.studentEmail))
        && (!courseId || !a.courseId || String(a.courseId) === courseId));
    const attByStudent = new Map();
    attScoped.forEach(a => {
        const e = lower(a.studentEmail);
        if (!attByStudent.has(e)) attByStudent.set(e, []);
        attByStudent.get(e).push(a);
    });
    const dedupedAll = [];
    attByStudent.forEach(list => { attendanceUtil.dedupeByDate(list).forEach(r => dedupedAll.push(r)); });

    const freqPct = (records) => {
        const stats = attendanceUtil.computeAttendanceStats(records);
        return stats.frequenciaGeral; // null quando não há aulas na janela
    };
    const recIn = (startDaysAgo, endDaysAgo) =>
        dedupedAll.filter(r => inWin(tsOf(`${r.date}T12:00:00Z`), startDaysAgo, endDaysAgo));
    const freqAtual = freqPct(recIn(30, 0));
    const freqAnterior = freqPct(recIn(60, 30));
    const freqSerie = [];
    for (let i = 5; i >= 0; i--) freqSerie.push({ label: sliceLabel(i * 5 + 5), valor: freqPct(recIn(i * 5 + 5, i * 5)) });
    const comChamada = new Set(dedupedAll.map(r => lower(r.studentEmail))).size;

    // ---- Média das provas (timestamp ISO normalizado na entrada) ----
    // A mesma consolidação de Resultados, do quadro, da ficha e do boletim
    // (backend/utils/gradebook.js): cada aplicação da prova conta uma vez por aluno, pela
    // regra escolhida (maior, última, média ou escolhida), e nota inválida de registro
    // antigo fica fora. Antes era a média simples de todas as entregas: o aluno com várias
    // tentativas pesava várias vezes. A nota consolidada entra na janela da última tentativa.
    const subsScoped = scopeSubmissionsToContext(
        (memory.submissions || []).filter(s => s.student && emails.has(lower(s.student.email))),
        { courseId, studentClass: cls ? cls.name : '', students: memory.students || [], classes: memory.classes || [] },
    );
    const gradedGroups = withGrades ? buildGradeGroups(subsScoped).filter(group => group.score !== null) : [];
    const mediaOf = (groups) => {
        if (!groups.length) return null;
        return Math.round(groups.reduce((a, group) => a + group.score, 0) / groups.length / 10 * 10) / 10;
    };
    const groupsIn = (startDaysAgo, endDaysAgo) => gradedGroups.filter(group => inWin(group.lastAt, startDaysAgo, endDaysAgo));
    const mediaAtual = mediaOf(groupsIn(30, 0));
    const mediaAnterior = mediaOf(groupsIn(60, 30));
    const mediaSerie = [];
    for (let i = 5; i >= 0; i--) mediaSerie.push({ label: sliceLabel(i * 5 + 5), valor: mediaOf(groupsIn(i * 5 + 5, i * 5)) });
    const alunosAvaliados = new Set(gradedGroups.map(group => group.email)).size;

    // ---- Engajamento (moduleAccess em ms + presença como acesso) ----
    const accScoped = (memory.moduleAccess || []).filter(m => emails.has(lower(m.studentEmail)));
    const distinctIn = (startDaysAgo, endDaysAgo) =>
        new Set(accScoped.filter(m => inWin(tsOf(m.timestamp), startDaysAgo, endDaysAgo)).map(m => lower(m.studentEmail))).size;
    const engAtual = distinctIn(7, 0);
    const engAnterior = distinctIn(14, 7);
    const engSerie = [];
    for (let i = 5; i >= 0; i--) engSerie.push({ label: sliceLabel(i * 7 + 7), valor: distinctIn(i * 7 + 7, i * 7) });
    // Sem acesso há 14 dias ou mais: a mesma conta do relatório "Sem acesso há N dias" com
    // N = 14 (utils/studentLastAccess.js): o último acesso (login, apostila aberta e presença
    // da sessão do portal), os dias de calendário da escola até hoje e só os alunos ativos
    // (o cadastro desligado ou anonimizado não entra no portal e não conta aqui).
    const accessIndex = moduleAccessIndex(memory, emails);
    const hoje = schoolTime.schoolDateOf(now, timezone);
    const semAcessoMais14d = students.filter(studentCountsForAccess).filter(s => {
        const { days } = daysWithoutAccess(memory, s, { index: accessIndex, hoje, fuso: timezone });
        return days === null || days >= SEM_ACESSO_DIAS;
    }).length;

    // ---- Frequência por disciplina (D5: condicionada à cobertura) ----
    // Só faz sentido exibir se a maioria dos registros tiver disciplinaId —
    // senão o recorte mostraria 16 de 223 aulas como se fosse a turma inteira.
    const limiar = attendanceUtil.effectiveAttendanceConfig(cls).limiarRiscoPct;
    const statsAll = attendanceUtil.computeAttendanceStats(dedupedAll);
    let comDisciplina = 0, totalAulasReg = 0;
    dedupedAll.forEach(r => attendanceUtil.recordAulas(r).forEach(a => { totalAulasReg++; if (a.disciplinaId) comDisciplina++; }));
    const discNomes = discNameMap(course);
    const disciplinas = {
        cobertura: { comDisciplina, total: totalAulasReg },
        exibir: totalAulasReg > 0 && comDisciplina / totalAulasReg >= 0.5,
        limiar,
        itens: Object.entries(statsAll.porDisciplina || {})
            .filter(([did]) => did)
            .map(([did, v]) => ({
                disciplinaId: did, nome: discNomes[did] || did,
                frequencia: v.frequencia, presentes: v.presentes, faltas: v.faltas, total: v.total,
                emRisco: v.frequencia != null && v.frequencia < limiar,
            }))
            .sort((a, b) => (a.frequencia ?? 101) - (b.frequencia ?? 101)),
    };

    const round1 = v => v == null ? null : Math.round(v * 10) / 10;
    return {
        ...(withGrades ? {} : { gradesHidden: true }),
        disciplinas,
        frequencia: {
            atual: freqAtual, anterior: freqAnterior,
            deltaPP: (freqAtual != null && freqAnterior != null) ? freqAtual - freqAnterior : null,
            serie: freqSerie, base: { comChamada, total: students.length },
        },
        media: {
            atual: mediaAtual, anterior: mediaAnterior,
            delta: (mediaAtual != null && mediaAnterior != null) ? round1(mediaAtual - mediaAnterior) : null,
            serie: mediaSerie, base: { provas: gradedGroups.length, alunos: alunosAvaliados },
        },
        engajamento: {
            atual: engAtual, total: students.length, anterior: engAnterior,
            serie: engSerie, semAcessoMais14d,
        },
    };
}

module.exports = { computeNow, computeQueue, computeTrends };
