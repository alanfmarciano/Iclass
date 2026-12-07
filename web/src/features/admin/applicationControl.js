// Mensagem mostrada ao professor depois de uma ação de controle da aplicação (Monitor e
// Provas). Quando o servidor responde unchanged, a aplicação já estava encerrada (por
// exemplo, em outra aba): a escolha desta tela não foi aplicada e vale a decisão do
// primeiro encerramento, o que o professor precisa saber.
const ACTION_MESSAGES = {
  start: 'Prova iniciada. O aviso já está disponível para os alunos.',
  running: 'Prova em andamento.',
  resume: 'Prova retomada. O aviso aos alunos continua ativo.',
  pause: 'Prova pausada. Os alunos verão o estado de pausa.',
  paused: 'Prova pausada. Os alunos verão o estado de pausa.',
  waiting: 'Sala de espera aberta. Os alunos já podem entrar.',
  adjust_waiting: 'Tempo da sala de espera ajustado.',
  cancel: 'Aplicação cancelada.',
}

const FINISH_ACTIONS = new Set(['finish', 'stop', 'finished'])

function previousDecision(policy) {
  if (policy === 'submit') return ', com as respostas em andamento salvas como entrega'
  if (policy === 'discard') return ', com as respostas em andamento desconsideradas'
  return ''
}

export function controlResultMessage(action, response, fallback = 'Estado atualizado.') {
  if (response?.unchanged) {
    const application = response.application || {}
    if (application.status === 'cancelled') {
      return { tone: 'info', text: 'Esta aplicação já estava cancelada. Nada foi alterado.' }
    }
    return {
      tone: 'info',
      text: `Esta aplicação já tinha sido encerrada${previousDecision(application.finishResolution?.policy)}. Nada foi alterado: vale a decisão do primeiro encerramento.`,
    }
  }
  if (FINISH_ACTIONS.has(action)) {
    const finish = response?.finish || {}
    if (Number(finish.submitted) > 0) return { tone: 'success', text: 'Aplicação encerrada. As respostas em andamento foram salvas como entrega.' }
    const restored = Number(finish.restoredDeliveries) || 0
    if (restored > 0) {
      const kept = restored === 1
        ? '1 tentativa reaberta com o tempo extra ficou com a entrega do fim do tempo'
        : `${restored} tentativas reabertas com o tempo extra ficaram com a entrega do fim do tempo`
      return { tone: 'success', text: Number(finish.discarded) > 0
        ? `Aplicação encerrada. As tentativas em andamento foram desconsideradas; ${kept}.`
        : `Aplicação encerrada. ${kept.charAt(0).toUpperCase()}${kept.slice(1)}.` }
    }
    if (Number(finish.discarded) > 0) return { tone: 'success', text: 'Aplicação encerrada. As tentativas em andamento foram desconsideradas.' }
    return { tone: 'success', text: 'Aplicação encerrada.' }
  }
  return { tone: 'success', text: ACTION_MESSAGES[action] || fallback }
}

// Controles que cabem em cada estado da aplicação (fase 4, C2; G4-S9, D11 do G4: UXI-19).
// Monitor e Provas mostravam Pausar, Retomar, Finalizar e Bloquear sempre, também na prova
// ainda não iniciada (e o Provas, sem aplicação, caía na rota antiga server-exam-control,
// que ignora a aplicação e gravava a turma como pausada). As duas telas passam a perguntar
// aqui o que oferecer, pelas mesmas transições do servidor (TRANSITIONS em
// backend/utils/examApplications.js): preparada abre (ou vai para a sala de espera) e pode
// ser cancelada; em espera, em andamento e pausada pode ser encerrada; encerrada e
// cancelada não mudam mais.
//
//   controlsFor(application, { now }) => {
//     estado:    'sem_aplicacao' | 'rascunho' | 'preparada' | 'agendada' | 'espera' |
//                'ativa' | 'pausada' | 'finalizada' | 'cancelada',
//     rotulo:    o estado em português ('Em andamento'),
//     principal: o controle da ação de estado (o botão em destaque) ou null,
//     controles: os controles que cabem, na ordem da tela,
//     rotulos:   { [controle]: texto do botão },
//   }
//
// A sala de espera cujo horário de início já passou conta como em andamento (o aluno já
// pode começar e o Monitor mostra "Prova liberada"). Na sala de espera não há "Redefinir
// espera": o servidor não muda nada quando a aplicação já está em espera (a ação voltava
// como "sem mudança"); quem ajusta a espera são os botões -1 min e +1 min do Monitor. A preparada com horário marcado
// (agendaView.estado 'agendada') abre sozinha; a que perdeu o horário ('perdida') volta a
// ser só preparada.
export const CONTROL_IDS = Object.freeze(['iniciar', 'retomar', 'pausar', 'espera', 'maisTempo', 'aviso', 'liberarNotas', 'resultados', 'cancelar', 'finalizar'])

const STATE_TABLE = Object.freeze({
  sem_aplicacao: { rotulo: 'Sem aplicação', principal: null, controles: [] },
  rascunho: { rotulo: 'Rascunho', principal: null, controles: ['cancelar'] },
  preparada: { rotulo: 'Preparada', principal: 'iniciar', controles: ['iniciar', 'espera', 'maisTempo', 'aviso', 'cancelar'] },
  agendada: { rotulo: 'Agendada', principal: 'iniciar', controles: ['iniciar', 'espera', 'maisTempo', 'aviso', 'cancelar'] },
  espera: { rotulo: 'Sala de espera', principal: 'iniciar', controles: ['iniciar', 'pausar', 'maisTempo', 'aviso', 'finalizar'] },
  ativa: { rotulo: 'Em andamento', principal: 'pausar', controles: ['pausar', 'maisTempo', 'aviso', 'finalizar'] },
  pausada: { rotulo: 'Pausada', principal: 'retomar', controles: ['retomar', 'maisTempo', 'aviso', 'finalizar'] },
  finalizada: { rotulo: 'Finalizada', principal: 'liberarNotas', controles: ['liberarNotas', 'resultados'] },
  cancelada: { rotulo: 'Cancelada', principal: null, controles: [] },
})

const BASE_LABELS = Object.freeze({
  iniciar: 'Iniciar prova e avisar alunos',
  retomar: 'Retomar prova',
  pausar: 'Pausar',
  espera: 'Sala de espera',
  maisTempo: '+5 min',
  aviso: 'Aviso à turma',
  liberarNotas: 'Liberar nota para o aluno',
  resultados: 'Ver resultados',
  cancelar: 'Cancelar aplicação',
  finalizar: 'Finalizar',
})

export function applicationState(application, { now = Date.now() } = {}) {
  if (!application || typeof application !== 'object') return 'sem_aplicacao'
  const status = application.status
  if (status === 'draft') return 'rascunho'
  if (status === 'prepared') return application.agendaView?.estado === 'agendada' ? 'agendada' : 'preparada'
  if (status === 'waiting') {
    const startsAt = Number(application.startsAt ?? application.startTime ?? 0)
    return startsAt > 0 && Number(now) >= startsAt ? 'ativa' : 'espera'
  }
  if (status === 'running') return 'ativa'
  if (status === 'paused') return 'pausada'
  if (status === 'finished') return 'finalizada'
  if (status === 'cancelled') return 'cancelada'
  // Status desconhecido (dado de uma versão futura ou estragado): nenhum controle, para
  // não mandar ao servidor uma transição que ele recusaria.
  return 'sem_aplicacao'
}

export function controlsFor(application, options = {}) {
  const estado = applicationState(application, options)
  const entry = STATE_TABLE[estado]
  const rotulos = {}
  for (const id of entry.controles) rotulos[id] = BASE_LABELS[id]
  if (estado === 'espera') rotulos.iniciar = 'Iniciar agora'
  return { estado, rotulo: entry.rotulo, principal: entry.principal, controles: [...entry.controles], rotulos }
}

export function hasControl(controls, id) {
  return Array.isArray(controls?.controles) && controls.controles.includes(id)
}
