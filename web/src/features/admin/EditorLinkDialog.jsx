import { useId, useState } from 'react'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'

// Diálogo do botão "Link" do Editor de conteúdo (fase 4, AG8a; UXI-09 do G4-S7). Fica no
// lugar da caixa do navegador, que congelava a página, não dizia o que aceitava e deixava
// gravar um endereço que o leitor depois apaga (javascript:, data:...).
//
// - initialUrl: endereço do link onde o cursor está (editar um link que já existe).
// - askText: sem texto selecionado no editor, pede também o texto do link (vazio = o
//   próprio endereço). atEnd: o cursor não estava no editor e o link vai para o fim.
// - onSubmit({ url, text }): recebe o endereço já conferido por normalizeLinkUrl; quem
//   chama insere o link e fecha o diálogo.

// Esquemas que o leitor mantém (SAFE_URL_RE de lib/contentMarkdown.js). Outro esquema
// some do link na hora de exibir a apostila, então é recusado aqui, com o motivo.
const KEPT_SCHEME_RE = /^(https?:|mailto:|tel:)/i
const ANY_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i
// "localhost:3000/x" e "192.168.0.10:3000" parecem esquema, mas são endereço com porta.
const HOST_WITH_PORT_RE = /^[a-z0-9.-]+:\d{1,5}([/?#]|$)/i
// Domínio digitado sem o https:// ("www.exemplo.com", "exemplo.com.br/pagina"). Só com os
// finais mais comuns, para "anexo.pdf" ou "SA1/apostila.md" continuarem caminho da apostila.
const BARE_DOMAIN_RE = /^(www\.[a-z0-9-]+(\.[a-z0-9-]+)+|[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|net|org|edu|gov|br|io|dev|app|info)(\.[a-z]{2})?)(:\d{1,5})?([/?#]|$)/i

export const LINK_URL_MAX = 2000

// Confere e completa o endereço digitado. Devolve { url } ou { error } (texto da tela).
export function normalizeLinkUrl(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return { error: 'Informe o endereço do link.' }
  if (raw.length > LINK_URL_MAX) return { error: `O endereço pode ter no máximo ${LINK_URL_MAX} caracteres.` }
  if (/\s/.test(raw)) return { error: 'O endereço não pode ter espaços. Copie o endereço inteiro da barra do navegador.' }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f<>"`]/.test(raw)) return { error: 'O endereço tem caracteres que não podem ir num link.' }

  if (KEPT_SCHEME_RE.test(raw)) {
    if (/^https?:/i.test(raw)) {
      let parsed = null
      try { parsed = new URL(raw) } catch { parsed = null }
      if (!parsed || !parsed.hostname) return { error: 'Endereço incompleto. Exemplo: https://exemplo.com.br/aula' }
    } else if (/^(mailto|tel):$/i.test(raw)) {
      return { error: 'Complete o endereço depois de mailto: ou tel:.' }
    }
    return { url: raw }
  }
  if (raw.startsWith('//')) return { url: `https:${raw}` }
  if (/^(#|\/|\.\.?\/)/.test(raw)) return { url: raw }
  if (HOST_WITH_PORT_RE.test(raw)) return { url: `http://${raw}` }
  if (ANY_SCHEME_RE.test(raw)) {
    return { error: 'Este tipo de endereço não abre na apostila. Use um que comece com http://, https://, mailto: ou tel:, ou um caminho como /uploads/arquivo.pdf.' }
  }
  if (BARE_DOMAIN_RE.test(raw)) return { url: `https://${raw}` }
  // Caminho relativo à apostila (anexo, outra página do pacote).
  return { url: raw }
}

export function EditorLinkDialog({ open, onClose, onSubmit, initialUrl = '', askText = false, atEnd = false }) {
  const formId = useId()
  const editing = !!initialUrl
  // O formulário só existe com o diálogo aberto: cada abertura começa do zero, já no
  // primeiro quadro, com o endereço do link onde o cursor está (ou vazio).
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Editar link' : 'Inserir link'}
      description={!askText ? 'O link vale para o texto que estava selecionado.'
        : atEnd ? 'O cursor não estava no texto: o link entra no fim da apostila.'
          : 'Nada estava selecionado no texto: o link entra onde o cursor estava.'}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button type="submit" form={formId}>{editing ? 'Salvar link' : 'Inserir link'}</Button>
      </>}
    >
      <LinkForm formId={formId} initialUrl={initialUrl} askText={askText} onSubmit={onSubmit} />
    </Modal>
  )
}

function LinkForm({ formId, initialUrl, askText, onSubmit }) {
  const urlId = useId()
  const urlHintId = useId()
  const textId = useId()
  const textHintId = useId()
  const [url, setUrl] = useState(initialUrl || '')
  const [text, setText] = useState('')
  const [error, setError] = useState('')

  function submit(event) {
    event.preventDefault()
    const result = normalizeLinkUrl(url)
    if (result.error) {
      setError(result.error)
      document.getElementById(urlId)?.focus()
      return
    }
    onSubmit?.({ url: result.url, text: askText ? text.trim() : '' })
  }

  // As dicas ficam fora do helper do Input (text-subtle não tem contraste sobre o fundo do
  // diálogo); o campo lê o erro (o span role=alert do Input) e depois a dica.
  return (
    <form id={formId} noValidate onSubmit={submit} className="space-y-3">
      <div className="space-y-1.5">
        <Input
          id={urlId}
          label="Endereço do link"
          value={url}
          onChange={(event) => { setUrl(event.target.value); if (error) setError('') }}
          error={error}
          aria-describedby={[error ? `${urlId}-help` : null, urlHintId].filter(Boolean).join(' ')}
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={LINK_URL_MAX}
          autoFocus
        />
        <p id={urlHintId} className="text-xs text-muted">Exemplos: https://exemplo.com.br/aula, mailto:nome@escola.com ou /uploads/arquivo.pdf.</p>
      </div>
      {askText && (
        <div className="space-y-1.5">
          <Input
            id={textId}
            label="Texto do link (opcional)"
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-describedby={textHintId}
            maxLength={300}
          />
          <p id={textHintId} className="text-xs text-muted">Em branco, o próprio endereço aparece como texto.</p>
        </div>
      )}
    </form>
  )
}
