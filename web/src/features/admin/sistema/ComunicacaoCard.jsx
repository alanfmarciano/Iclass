// Cartão "Comunicação com o responsável" da tela Sistema (fase 3, B19 / P5-S8, D1 do P5;
// P-C1 sem resposta do Alan: ligado por padrão). Liga ou desliga os botões "Abrir no
// WhatsApp" e "Abrir no e-mail" do aviso ao responsável (settings.comunicacao.linksExternos).
// O botão abre o aplicativo do aparelho de quem clica; o IClass não usa a internet nem
// manda nada sozinho. Salva só o bloco comunicacao (POST /api/admin/settings, system.manage).
import { useEffect, useState } from 'react'
import { MessageCircle } from 'lucide-react'
import { Card, CardHeader, CardBody } from '../../../components/ui/Card'
import { Switch } from '../../../components/ui/Switch'
import { useApi } from '../../../hooks/useApi'
import { api } from '../../../lib/api'
import { useToast } from '../../../context/ToastProvider'

export const COMUNICACAO_LABEL = 'Mostrar Abrir no WhatsApp e no e-mail'
export const COMUNICACAO_HINT = 'O botão abre o aplicativo do aparelho de quem clica. O IClass não usa a internet e não manda nada sozinho: quem envia é a pessoa, pelo próprio WhatsApp ou e-mail. Desligado, o aviso ao responsável continua com Copiar e Imprimir bilhete.'

export function ComunicacaoCard() {
  const { data, refetch } = useApi('/api/admin/settings')
  const toast = useToast()
  const [enabled, setEnabled] = useState(true)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (data) setEnabled(data?.comunicacao?.linksExternos !== false)
  }, [data])

  async function change(next) {
    if (saving) return
    const before = enabled
    setEnabled(next)
    setSaving(true)
    try {
      const res = await api.post('/api/admin/settings', { comunicacao: { linksExternos: next } })
      setEnabled(res?.settings?.comunicacao?.linksExternos !== false)
      toast.success(next ? 'Botões do WhatsApp e do e-mail ligados' : 'Botões do WhatsApp e do e-mail desligados')
      refetch?.()
    } catch (e) {
      setEnabled(before)
      toast.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader title={<span className="inline-flex items-center gap-2"><MessageCircle size={16} aria-hidden="true" /> Comunicação com o responsável</span>} />
      <CardBody className="space-y-2">
        <Switch id="comunicacao-links" checked={enabled} disabled={saving || !data} onChange={change} label={COMUNICACAO_LABEL} />
        <p className="text-xs text-subtle">{COMUNICACAO_HINT}</p>
      </CardBody>
    </Card>
  )
}
