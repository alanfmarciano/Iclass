import { Modal } from './Modal'
import { Button } from './Button'

// Diálogo da guarda de saída (fase 4, AG4; contrato M-GUARDA). Recebe o que o
// useUnsavedChangesGuard devolve: <UnsavedChangesDialog {...guard} title="…" />.
// Três escolhas, com o foco começando em "Continuar aqui" (a que não perde nada):
// - "Salvar e sair" (só quando a tela passou onSave), que grava e segue;
// - "Sair sem salvar";
// - "Continuar aqui", que também é o Esc e o X.
// O erro da gravação aparece em role=alert. Construído sobre o Modal, como o
// ConfirmDialog (que tem só dois botões).
export function UnsavedChangesDialog({
  open,
  title = 'Há alterações não salvas',
  message,
  error,
  saving = false,
  canSave = false,
  stay,
  leave,
  saveAndLeave,
  saveLabel = 'Salvar e sair',
  leaveLabel = 'Sair sem salvar',
  stayLabel = 'Continuar aqui',
}) {
  return (
    <Modal
      open={!!open}
      onClose={() => stay?.()}
      title={title}
      description={message || undefined}
      footer={
        // Os três botões quebram linha no celular de 375 px (o rodapé do Modal não quebra).
        <div className="flex w-full flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => leave?.()}>{leaveLabel}</Button>
          <Button variant={canSave ? 'secondary' : 'primary'} autoFocus onClick={() => stay?.()}>{stayLabel}</Button>
          {canSave && <Button onClick={() => saveAndLeave?.()} loading={saving}>{saving ? 'Salvando…' : saveLabel}</Button>}
        </div>
      }
    >
      <div className="space-y-3">
        <p role="status" className="text-sm text-muted empty:hidden">{saving ? 'Salvando antes de sair…' : ''}</p>
        {error && <p role="alert" className="text-sm text-danger break-words">{error}</p>}
      </div>
    </Modal>
  )
}

export default UnsavedChangesDialog
