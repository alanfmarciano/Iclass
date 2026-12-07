import { ConfirmDialog } from '../../components/ui/ConfirmDialog'

// Cancelar a aplicação que ainda não começou (preparada ou agendada), no Monitor e em
// Provas (fase 4, C2; D11 do G4). Substitui o "Bloquear" de Provas, que cancelava,
// encerrava ou só escondia a prova da turma conforme o caso, sem dizer qual.
// onConfirm faz o pedido; a resposta null ou false (o servidor recusou e o aviso de erro
// já saiu) deixa o diálogo aberto.
export function CancelApplicationDialog({ open, onClose, onConfirm }) {
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      onConfirm={async () => {
        const result = await onConfirm()
        if (result !== null && result !== false) onClose()
      }}
      tone="danger"
      title="Cancelar esta aplicação?"
      message="A prova ainda não começou e não aparece mais para os alunos. A montagem continua salva em Provas, em Aplicações anteriores, para preparar de novo."
      confirmLabel="Cancelar aplicação"
      cancelLabel="Voltar"
    />
  )
}
