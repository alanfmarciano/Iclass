import { useCallback, useMemo, useSyncExternalStore } from 'react'

// Media query que acompanha a tela (fase 4, AG12; decisão D9 do G2; ACS-X1).
//
// AppShell e StudentShell liam matchMedia('(min-width: 768px)') uma vez só, no useState:
// quem abria a 700 px e alargava a janela ficava com o menu lateral visível, mas inerte
// (sem clique, sem Tab, escondido do leitor de tela). Este hook devolve se a media query
// vale AGORA e renderiza de novo quando ela muda (girar o celular, alargar a janela, zoom):
//
//   const isDesktop = useMediaQuery(MEDIA_DESKTOP)
//   const reduzir = useMediaQuery('(prefers-reduced-motion: reduce)')
//
// - pelo useSyncExternalStore: a primeira renderização já sai com o valor certo (sem
//   piscar) e nenhuma renderização usa um valor velho;
// - navegador sem matchMedia (ou que lança erro com a query): devolve defaultValue (false);
// - Safari antigo (iOS 13 e anteriores) só tem addListener/removeListener: usa esses;
// - trocar a query troca a inscrição; desmontar tira o ouvinte.

// Largura a partir da qual o menu lateral fica fixo (md do Tailwind).
export const MEDIA_DESKTOP = '(min-width: 768px)'
export const MEDIA_REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

export function mediaQueryList(query) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  if (typeof query !== 'string' || !query.trim()) return null
  try {
    return window.matchMedia(query) || null
  } catch {
    return null
  }
}

// Valor da media query agora, fora do React.
export function matchesMediaQuery(query, defaultValue = false) {
  const list = mediaQueryList(query)
  return list ? !!list.matches : !!defaultValue
}

function listen(list, onChange) {
  if (typeof list.addEventListener === 'function') {
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }
  if (typeof list.addListener === 'function') {
    list.addListener(onChange)
    return () => list.removeListener(onChange)
  }
  return () => {}
}

export function useMediaQuery(query, { defaultValue = false } = {}) {
  const list = useMemo(() => mediaQueryList(query), [query])
  const subscribe = useCallback((onChange) => (list ? listen(list, onChange) : () => {}), [list])
  const getSnapshot = () => (list ? !!list.matches : !!defaultValue)
  const getServerSnapshot = () => !!defaultValue
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
