import { FlaskConical } from 'lucide-react'

// Aviso fixo da tela de login quando o servidor está no modo demonstração (TEST_MODE=1,
// GET /api/test-mode → enabled; fase 4, D0b). A demonstração pode estar ligada no mesmo
// endereço do IClass de verdade (a opção [6] do ligarIclassV3.bat usa a porta 3000): o
// aviso deixa claro que ali tudo é de mentira, que nada vai para os dados de verdade (o
// servidor prende backup, destino externo e restauração nas pastas da demonstração) e que
// tudo some na próxima demonstração. Não fecha. role="note": texto fixo, lido na ordem da
// tela, sem interromper o leitor de tela.
export const DEMO_MODE_TITLE = 'Modo demonstração'
export const DEMO_MODE_TEXT = 'Os cursos, alunos e notas daqui são de mentira, e as senhas são “teste”. Nada vai para os dados de verdade da escola (os backups ficam só na pasta da demonstração), e tudo é apagado na próxima demonstração: não use em aula.'

export function DemoModeNotice({ className = '' }) {
  return (
    <div role="note" aria-label={DEMO_MODE_TITLE} data-testid="demo-mode-notice" className={`flex items-start gap-2.5 rounded-lg border border-warning bg-warning-soft px-4 py-3 text-sm text-text ${className}`}>
      <FlaskConical aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-warning" />
      <p className="min-w-0"><strong className="font-semibold">{DEMO_MODE_TITLE}.</strong> {DEMO_MODE_TEXT}</p>
    </div>
  )
}
