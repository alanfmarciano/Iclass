// Telas da regra de foco da prova (fase 4, C3 ajustes 1 e 2; contrato C4 do G1), fora do
// ExamRunner.jsx (R8: o arquivo está no teto):
// - FocusExitNotice: o item das instruções com o prazo da aplicação ('tela cheia' em negrito);
// - ExamFocusPause: a tela "Prova pausada" com o prazo para voltar sem o professor e o botão
//   "Voltar à prova" (useExamFocusReturn.js), ou o aviso de que só o professor libera.
// A contagem do prazo muda na tela a cada segundo, mas não fica em região viva (ACS-12): o
// leitor de tela ouve uma frase quando a situação muda (anunciador único, lib/announce.js).
import { Fragment, useEffect, useRef } from 'react'
import { ArrowLeft, Loader2, Play, ShieldAlert } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { announce } from '../../../lib/announce'
import { focusExitNoticeParts, normalizeFocusRule, returnWindowText, secondsLeftText } from './examRuleNotices'
import { RETURNABLE_STATUSES } from './useExamFocusReturn'

export function FocusExitNotice({ rule, noFullscreen = false }) {
  return focusExitNoticeParts(rule, { noFullscreen }).map((part, index) => (
    <Fragment key={index}>{part.strong ? <strong>{part.text}</strong> : part.text}</Fragment>
  ))
}

const SAVED = 'Suas respostas foram salvas.'

// Texto da situação da volta e a frase lida uma vez pelo leitor de tela.
export function focusPauseText({ status, secondsLeft, rule }) {
  const { returnSeconds } = normalizeFocusRule(rule)
  if (status === 'returnable') {
    return {
      text: `Volte à prova em até ${secondsLeftText(secondsLeft)} para continuar sem esperar o professor. ${SAVED}`,
      spoken: `Prova pausada. Volte à prova em até ${returnWindowText(secondsLeft)} para continuar sem esperar o professor.`,
    }
  }
  // Sem saber quanto falta (servidor sem o campo, C3 ajuste 2): o botão tenta e o servidor
  // confere; o texto não promete que a prova continua.
  if (status === 'unknown') {
    const text = `Toque em Voltar à prova: se ainda estiver dentro do prazo desta aplicação (${returnWindowText(returnSeconds)} depois de sair), a prova continua sem esperar o professor; se não, aguarde a liberação dele. ${SAVED}`
    return { text, spoken: `Prova pausada. ${text}` }
  }
  if (status === 'unlocked') return { text: 'Voltando à prova...', spoken: '' }
  if (status === 'expired') {
    return {
      text: `O prazo para voltar sem o professor terminou. Aguarde a liberação dele para continuar. ${SAVED}`,
      spoken: 'O prazo para voltar sem o professor terminou. Aguarde a liberação dele.',
    }
  }
  return { text: `Aguarde a liberação do professor para continuar. ${SAVED}`, spoken: 'Prova pausada. Aguarde a liberação do professor.' }
}

// focusReturn: o que useExamFocusReturn devolve; onLeave: "Sair e voltar às provas".
export function ExamFocusPause({ lockReason, focusReturn, rule, onLeave }) {
  const { status, secondsLeft, busy, fullscreenFailed, returnNow } = focusReturn
  const canReturn = RETURNABLE_STATUSES.includes(status)
  const { text, spoken } = focusPauseText({ status, secondsLeft, rule })
  // Uma frase por mudança de situação (a contagem por segundo não é lida).
  const spokenRef = useRef(spoken)
  spokenRef.current = spoken
  useEffect(() => {
    if (spokenRef.current) announce(spokenRef.current)
  }, [status])
  return (
    <div className="fixed inset-0 z-[9999] grid place-items-center bg-bg/95 backdrop-blur-sm p-4">
      <div className="text-center max-w-md">
        <div className="w-16 h-16 grid place-items-center rounded-full bg-danger-soft text-danger mb-4 mx-auto"><ShieldAlert size={32} aria-hidden="true" /></div>
        <h2 className="text-xl font-bold text-text">Prova pausada</h2>
        {lockReason === 'session_replaced'
          ? <p className="text-sm text-muted mt-2">Esta prova foi aberta em outro aparelho com a sua conta. Por segurança, a prova foi pausada e o instrutor foi notificado.</p>
          : <p className="text-sm text-muted mt-2">Detectamos que você saiu da tela cheia, da aba ou da janela da prova. Por segurança, a prova foi pausada e o instrutor foi notificado.</p>}
        <p className="text-sm text-text mt-2" data-testid="focus-return-status">{text}</p>
        {canReturn && <Button className="mt-6" icon={Play} loading={busy} onClick={returnNow}>Voltar à prova</Button>}
        {canReturn && fullscreenFailed && <p className="mt-2 text-sm text-danger" role="alert">Não foi possível voltar à tela cheia. Toque em Voltar à prova de novo.</p>}
        {!canReturn && status !== 'unlocked' && <div className="mt-4 flex items-center justify-center gap-2 text-warning"><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> <span className="text-sm">Aguardando liberação...</span></div>}
        <div className={canReturn ? 'mt-3' : 'mt-6'}><Button variant="secondary" icon={ArrowLeft} onClick={onLeave}>Sair e voltar às provas</Button></div>
      </div>
    </div>
  )
}
