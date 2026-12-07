import { useEffect, useRef } from 'react'
import { announce } from '../../../lib/announce'
import { plural } from '../../../lib/plural'

// Sala de espera da prova lida por minuto (fase 4, C1; ACS-12, D6 do G1, contrato M-ANUNCIO).
//
// A contagem por segundo ("02:55 tempo para liberação") continua na tela, mas fica fora de
// região viva: antes a sala de espera do ExamRunner era aria-live="polite" e o leitor de tela
// do aluno lia "02:55", "02:54", "02:53"... sem parar. Agora o anunciador único
// (lib/announce.js) diz o tempo arredondado ao minuto, uma vez na entrada da sala ("Sala de
// espera: a prova começa em 3 minutos.") e de novo só quando o minuto muda ("A prova começa
// em 2 minutos.", "... em menos de 1 minuto."). A faixa "Prova disponível" do portal
// (StudentExamAvailability) usa o mesmo texto do minuto.

// Diferença, em segundos, que a sincronização com o servidor pode trazer para cima na
// contagem local (o tique de 1 s e a consulta não andam juntos). Acima disso, o início da
// prova mudou de verdade (o professor mudou a sala de espera) e o minuto novo é lido.
export const WAITING_SYNC_JITTER_SECONDS = 5

function wholeSeconds(seconds) {
  return Math.max(0, Math.ceil(Number(seconds) || 0))
}

// Minuto da contagem: 3 de 2:01 a 3:00; 1 no último minuto (de 0:00 a 1:00).
export function waitingMinuteBucket(seconds) {
  const safe = wholeSeconds(seconds)
  return safe <= 60 ? 1 : Math.ceil(safe / 60)
}

// '3 minutos' de 2:01 a 3:00 e 'menos de 1 minuto' no último minuto.
export function waitingMinutesText(seconds) {
  const safe = wholeSeconds(seconds)
  if (safe <= 60) return 'menos de 1 minuto'
  return plural(waitingMinuteBucket(safe), 'minuto', 'minutos')
}

// Um passo da contagem da sala de espera da prova: recebe o que foi visto antes (null na
// entrada da sala) e os segundos de agora; devolve o estado novo e a frase para o leitor de
// tela (null quando nada é lido). O minuto só é lido quando desce, ou quando sobe porque o
// início mudou de verdade; a volta de 1 s que a sincronização traz não repete o minuto.
export function waitingRoomStep(previous, seconds) {
  const safe = wholeSeconds(seconds)
  const bucket = waitingMinuteBucket(safe)
  if (!previous) {
    return { state: { bucket, seconds: safe }, text: `Sala de espera: a prova começa em ${waitingMinutesText(safe)}.` }
  }
  const startMoved = safe > previous.seconds + WAITING_SYNC_JITTER_SECONDS
  if (bucket < previous.bucket || (startMoved && bucket !== previous.bucket)) {
    return { state: { bucket, seconds: safe }, text: `A prova começa em ${waitingMinutesText(safe)}.` }
  }
  return { state: { bucket: previous.bucket, seconds: safe }, text: null }
}

// Contagem da sala de espera do ExamRunner: desce 1 por segundo na tela, sincroniza quando
// chega a zero (a prova é liberada) e lê o minuto pelo anunciador. phase e waitingRemaining
// são o estado do ExamRunner; setWaitingRemaining é o setter dele; sync, a sincronização.
export function useWaitingRoomCountdown({ phase, waitingRemaining, setWaitingRemaining, sync }) {
  const counting = phase === 'waiting' && waitingRemaining != null

  useEffect(() => {
    if (!counting) return undefined
    const id = setInterval(() => setWaitingRemaining((value) => (value == null ? value : Math.max(0, value - 1))), 1000)
    return () => clearInterval(id)
  }, [counting, setWaitingRemaining])

  useEffect(() => {
    if (phase === 'waiting' && waitingRemaining === 0) sync()
  }, [phase, waitingRemaining, sync])

  const stepRef = useRef(null)
  useEffect(() => {
    // Fora da sala de espera: a próxima entrada é lida de novo desde o começo.
    if (!counting) {
      stepRef.current = null
      return
    }
    const { state, text } = waitingRoomStep(stepRef.current, waitingRemaining)
    stepRef.current = state
    if (text) announce(text)
  }, [counting, waitingRemaining])
}
