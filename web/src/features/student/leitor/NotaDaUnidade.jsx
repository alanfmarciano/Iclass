import { useCallback, useEffect, useRef, useState } from 'react'
import { Save } from 'lucide-react'
import { Card, CardBody, CardHeader } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { Textarea } from '../../../components/ui/Textarea'
import { SaveStatus } from '../../../components/ui/SaveStatus'
import { UnsavedChangesDialog } from '../../../components/ui/UnsavedChangesDialog'
import { api } from '../../../lib/api'
import { PREVIEW_DISABLED_TEXT } from '../../../lib/previewSession'
import { NOTE_COUNTER_FROM, NOTE_MAX_CHARS } from '../../../lib/textLimits'
import { autosaveRequestOptions, useAutosave } from '../../../hooks/useAutosave'
import { useUnsavedChangesGuard } from '../../../hooks/useUnsavedChangesGuard'
import { PreviewDisabledNote } from '../PreviewBanner'
import { UNIT_PARAM } from '../unitLinks'

// Nota do caderno do aluno que se salva sozinha (fase 4, AG4; UXA-18, D6 do G3), usada pelo
// "Caderno desta unidade" no leitor (abaixo) e pela nota geral do Caderno (CadernoPage):
// - lê a nota da chave (notes/get) e só deixa escrever depois de ler, para o texto que
//   ainda não veio do servidor nunca ser gravado por cima dele (antes, a leitura que
//   falhava deixava o campo vazio e o Salvar apagava a nota);
// - grava 1,5 s depois da última tecla (useAutosave), na chave em que o texto foi digitado;
// - sair da tela (menu, voltar, outra unidade) grava antes; se não der, o diálogo
//   "Você tem anotações não salvas" pergunta (useUnsavedChangesGuard, contrato M-GUARDA),
//   e "Sair sem salvar" não grava mais nada ao sair (autosave.discard);
// - na pré-visualização como aluno lê e não grava nada.
// Mesmas rotas e tetos de antes (notes/get e notes/save, 50.000 caracteres, H9b).
export const NOTE_LEAVE_TITLE = 'Você tem anotações não salvas'
export const NOTE_LEAVE_MESSAGE = 'O que você escreveu no caderno ainda não chegou ao servidor. Se sair agora, pode se perder.'

export function useNotaDoCaderno({ email, moduleKey, preview = false, sameScreen }) {
  const [note, setNote] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const keyRef = useRef(moduleKey)
  keyRef.current = moduleKey

  const load = useCallback(async () => {
    const wanted = moduleKey
    setLoadError('')
    try {
      const r = await api.post('/api/student/notes/get', { email, moduleKey })
      if (keyRef.current !== wanted) return
      setNote(r && typeof r.note === 'string' ? r.note : '')
      setLoaded(true)
    } catch (error) {
      if (keyRef.current !== wanted) return
      setLoadError((error && error.message) || 'Não foi possível abrir o caderno.')
    }
  }, [email, moduleKey])

  useEffect(() => {
    setLoaded(false)
    setNote('')
    load()
  }, [load])

  // A chave vem de quem chamou o save (a da digitação), não da tela de agora.
  const save = useCallback((value, key, options) => {
    const body = { email, moduleKey: key, note: value }
    return api.post('/api/student/notes/save', body, autosaveRequestOptions(body, options))
  }, [email])

  const autosave = useAutosave({ value: note, saveKey: moduleKey, save, enabled: loaded && !preview })
  const guard = useUnsavedChangesGuard({ when: !preview && autosave.pendente, message: NOTE_LEAVE_MESSAGE, onSave: autosave.flush, saveFirst: true, sameScreen, onDiscard: autosave.discard })
  return { note, setNote, loaded, loadError, reload: load, autosave, guard }
}

// Erro ao ler a nota: o campo fica travado e o aluno tenta de novo.
export function NotaLoadError({ message, onRetry }) {
  if (!message) return null
  return (
    <div role="alert" className="mb-2 flex flex-wrap items-center gap-2 text-sm text-danger">
      <span className="min-w-0 flex-1 break-words">Não foi possível abrir o caderno: {String(message).replace(/\s*\.?\s*$/, '.')}</span>
      <Button size="sm" variant="secondary" onClick={onRetry}>Tentar de novo</Button>
    </div>
  )
}

// O endereço continua na mesma unidade (?unidade= igual, como o leitor a encontra): tirar o
// destaque da busca ou ir a um parágrafo da mesma apostila não é sair da tela, e a guarda
// não grava nem pergunta por isso.
export function sameUnitScreen(unitKey, currentLocation, nextLocation) {
  if (!currentLocation || !nextLocation || currentLocation.pathname !== nextLocation.pathname) return false
  const wanted = String(unitKey || '')
  const next = new URLSearchParams(nextLocation.search || '').get(UNIT_PARAM) || ''
  return !!wanted && (next === wanted || next.toLowerCase() === wanted.toLowerCase())
}

// "Caderno desta unidade" no leitor. Quem usa monta com key={unitKey}: trocar de unidade
// desmonta esta nota, e o que ficou pendente vai com a chave da unidade em que foi digitado.
// O "Salvo às 14:32" sai no fuso da escola (o SaveStatus busca o fuso quando timeZone não vem).
export default function NotaDaUnidade({ unitKey, email, preview = false, timeZone }) {
  const sameScreen = useCallback((current, next) => sameUnitScreen(unitKey, current, next), [unitKey])
  const { note, setNote, loaded, loadError, reload, autosave, guard } = useNotaDoCaderno({ email, moduleKey: unitKey, preview, sameScreen })
  return (
    <Card>
      <CardHeader
        title="Caderno desta unidade"
        action={<Button size="sm" variant="secondary" icon={Save} className="shrink-0 whitespace-nowrap" disabled={!!preview || !loaded} title={preview ? PREVIEW_DISABLED_TEXT : undefined} onClick={() => { autosave.flush() }}>Salvar agora</Button>}
      />
      <CardBody>
        <NotaLoadError message={loadError} onRetry={reload} />
        <Textarea
          id="unit-note"
          aria-label="Caderno desta unidade"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          disabled={!loaded}
          maxLength={NOTE_MAX_CHARS}
          counterFrom={NOTE_COUNTER_FROM}
          className="min-h-[180px]"
          placeholder={loaded ? 'Suas anotações...' : 'Carregando…'}
        />
        {!preview && <SaveStatus className="mt-2" status={autosave.status} savedAt={autosave.savedAt} error={autosave.error} onRetry={autosave.retry} timeZone={timeZone} />}
        <PreviewDisabledNote className="mt-2" />
      </CardBody>
      <UnsavedChangesDialog {...guard} title={NOTE_LEAVE_TITLE} />
    </Card>
  )
}
