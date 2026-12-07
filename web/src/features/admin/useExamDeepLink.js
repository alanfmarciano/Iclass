import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'

// Link direto para uma prova na tela Provas (fase 4, C2; contrato C12 do G4):
// /provas?prova=<chave> abre a prova. A paleta Ctrl+K e a busca do painel levam para lá.
//
//   useExamDeepLink({ modules, examKey, onOpen, onMissing, ready })
//
// - modules: os módulos com provas da turma ({ id, exams: [{ key }] }); enquanto a
//   estrutura do curso não chega (lista vazia), o link espera;
// - ready: false enquanto a estrutura na tela é de outro curso (o curso trocou junto com o
//   link, como na busca do painel): o link espera a estrutura certa, em vez de procurar a
//   prova no curso antigo e tirar o ?prova= (ajuste 1 do C2);
// - onOpen(moduleId, examKey): abre a prova do link, uma vez por chave;
// - onMissing(examKey): a chave não está em nenhum módulo deste curso (o link tira o
//   ?prova= para não tentar de novo);
// - a URL acompanha a prova aberta (troca sem nova entrada no histórico): abrir pela lista
//   põe ?prova=<chave>, "Voltar para provas" tira. Recarregar a página volta à mesma prova.
export const EXAM_PARAM = 'prova'

export function findExamModule(modules, examKey) {
  if (!examKey || !Array.isArray(modules)) return null
  return modules.find((mod) => (mod?.exams || []).some((exam) => exam?.key === examKey))?.id || null
}

export function useExamDeepLink({ modules, examKey, onOpen, onMissing, ready = true }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const wanted = searchParams.get(EXAM_PARAM) || ''
  // Chave que a tela já tratou: a do link aplicado ou a da prova aberta.
  const handledRef = useRef('')
  const callbacks = useRef({ onOpen, onMissing })
  callbacks.current = { onOpen, onMissing }
  const replaceParam = (value) => setSearchParams((current) => {
    const next = new URLSearchParams(current)
    if (value) next.set(EXAM_PARAM, value)
    else next.delete(EXAM_PARAM)
    return next
  }, { replace: true })

  useEffect(() => {
    if (!ready || !wanted || handledRef.current === wanted || !Array.isArray(modules) || modules.length === 0) return
    handledRef.current = wanted
    const moduleId = findExamModule(modules, wanted)
    if (moduleId) {
      callbacks.current.onOpen(moduleId, wanted)
      return
    }
    handledRef.current = ''
    replaceParam('')
    callbacks.current.onMissing?.(wanted)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, modules, ready])

  useEffect(() => {
    // O link ainda não foi aplicado (estrutura carregando): a URL fica como veio.
    if (wanted && handledRef.current !== wanted && !examKey) return
    if ((examKey || '') === wanted) return
    handledRef.current = examKey || ''
    replaceParam(examKey || '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examKey])
}
