import { History } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { useToastBottomSpace } from '../../../hooks/useToastBottomSpace'

// Altura do botão (h-8) e a folga até a pilha de avisos, acima dos 1rem de margem que a pilha
// já tem: a pilha começa 0,5rem acima do botão.
export const EXAM_MESSAGES_BUTTON_SPACE = '2.5rem'

// Botão fixo "Mensagens" das telas de estado da prova (sala de espera, instruções, pausa,
// entregue...), que abre o histórico de mensagens do professor. Enquanto ele está na tela, a
// pilha de avisos sobe para não cobri-lo (fase 4, C1): o erro não some mais sozinho e, no
// celular, ocupa a largura toda; antes o botão ficava atrás do erro até o aluno fechá-lo.
export function ExamMessagesButton({ onClick }) {
  useToastBottomSpace(EXAM_MESSAGES_BUTTON_SPACE)
  return (
    <Button className="fixed bottom-4 left-4 z-[9000]" size="sm" variant="secondary" icon={History} onClick={onClick}>
      Mensagens
    </Button>
  )
}
