import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { api } from '../../lib/api'
import { DemoModeNotice } from '../ui/DemoModeNotice'

// Aviso do modo demonstração no alto da tela de login (fase 4, D0b). Montado no main.jsx,
// ao lado da faixa de conexão, e não dentro do LoginPage.jsx, que é da trilha B até a J1
// (o D15, depois da J1, pode levá-lo para dentro do cartão). Só em /login e só quando o
// servidor diz que está no modo demonstração (GET /api/test-mode → enabled, TEST_MODE=1);
// fora disso, ou sem resposta, nada. Pergunta uma vez, quando a tela de login aparece.
export const DEMO_NOTICE_PATHS = Object.freeze(['/login'])

export function DemoLoginNotice() {
  const { pathname } = useLocation()
  const onLogin = DEMO_NOTICE_PATHS.includes(pathname)
  const [enabled, setEnabled] = useState(null)
  useEffect(() => {
    if (!onLogin || enabled !== null) return undefined
    let active = true
    api.get('/api/test-mode', { auth: false })
      .then((r) => { if (active) setEnabled(r?.enabled === true) })
      .catch(() => { if (active) setEnabled(false) })
    return () => { active = false }
  }, [onLogin, enabled])
  if (!onLogin || !enabled) return null
  return (
    <div className="px-5 pt-4 lg:px-12">
      <DemoModeNotice className="mx-auto max-w-[1360px]" />
    </div>
  )
}
