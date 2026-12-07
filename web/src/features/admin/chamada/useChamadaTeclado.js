import { useCallback, useEffect, useRef, useState } from 'react'

// Atalhos de teclado da Chamada (fase 4, C8 = G2-S8; ACS-15, ACS-04 e ACS-X4; decisão D12 do G2).
//
// Antes, a ChamadaPage ouvia o teclado da janela inteira: com o foco no botão de tema, na
// busca ou em qualquer controle fora da lista, a seta para baixo e depois F lançavam falta no
// aluno "selecionado". A seleção era só um fundo colorido (a linha era um <div onClick> fora
// da ordem do Tab), o leitor de tela não sabia qual aluno estava em foco nem ouvia a mudança,
// e as setas não rolavam a página. Agora:
// - os atalhos só valem com o foco dentro da lista (onKeyDown no contêiner, nunca no window);
// - cada linha é um grupo focável com tabIndex móvel (roving tabindex): só uma linha fica na
//   ordem do Tab (a última que teve o foco; ao abrir, a primeira), e ↑ ↓ Home End levam o
//   foco de linha em linha. Os botões de dentro das linhas continuam na ordem do Tab;
// - P A F J (status), S (saiu cedo), N (observação) e 1 a 9 (aula da chegada ou da saída)
//   valem para a linha onde está o foco, também com o foco num botão dela. Num campo de
//   texto, data, hora ou lista de escolha, o teclado é do campo;
// - Ctrl, Alt e Cmd nunca são atalho (Ctrl+F, Ctrl+P e os comandos do leitor de tela
//   continuam com o navegador);
// - a chave 'Atalhos de teclado' (preferência da conta CHAMADA_ATALHOS_PREF, ligada por
//   padrão) desliga tudo: as linhas saem da ordem do Tab e nenhuma tecla é tratada;
// - se a linha sai da lista depois do atalho (filtro "Atrasados" e P), o foco vai para a
//   linha que ficou no lugar dela, em vez de cair no começo da página.
// O que cada atalho muda e o texto que o leitor de tela ouve ("Ana Souza: falta.") saem de
// efeitoDoAtalho, uma função pura que a tela usa também nos cliques dos botões da linha.

export const CHAMADA_ATALHOS_PREF = 'chamada.atalhos'

// Preferência ausente (conta que nunca mexeu na chave, banco antigo) = ligada.
export const atalhosLigados = (valor) => valor !== false

export const STATUS_FALADO = Object.freeze({ p: 'presente', a: 'atrasado', f: 'falta', j: 'justificado' })

const TECLAS_DE_MOVER = { ArrowDown: 'proxima', ArrowUp: 'anterior', Home: 'primeira', End: 'ultima' }
const CAMPO = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

// O alvo da tecla é um campo onde se escreve ou se escolhe (a hora da chegada, a observação,
// a data da justificativa): a tecla é do campo, não da Chamada.
export function ehCampo(alvo) {
  return !!(alvo && typeof alvo.closest === 'function' && alvo.closest(CAMPO))
}

// O que a tecla pede, ou null quando ela não é atalho da Chamada.
export function acaoDaTecla(event) {
  if (!event || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return null
  if (ehCampo(event.target)) return null
  const key = event.key
  if (TECLAS_DE_MOVER[key]) return event.shiftKey ? null : { tipo: 'mover', para: TECLAS_DE_MOVER[key] }
  if (typeof key !== 'string' || key.length !== 1) return null
  const tecla = key.toLowerCase()
  if (STATUS_FALADO[tecla]) return { tipo: 'status', st: tecla }
  if (tecla === 's') return { tipo: 'saiuCedo' }
  if (tecla === 'n') return { tipo: 'observacao' }
  if (/^[1-9]$/.test(tecla)) return { tipo: 'aula', ordem: Number(tecla) }
  return null
}

// A situação do aluno em palavras (o nome acessível da linha e o fim de cada anúncio).
// arrOrdem é a primeira aula assistida; lvOrdem, a primeira aula perdida (buildAulas).
export function situacaoFalada(u = {}) {
  const partes = [STATUS_FALADO[u.st] || STATUS_FALADO.p]
  if (u.st === 'a') partes.push(u.arrOrdem ? `chegou na ${u.arrOrdem}ª aula` : u.arrHora ? `chegou às ${u.arrHora}` : 'sem a aula ou a hora da chegada')
  if (u.early) partes.push(u.lvOrdem ? `saiu antes da ${u.lvOrdem}ª aula` : u.lvHora ? `saiu às ${u.lvHora}` : 'saiu cedo, sem a aula ou a hora da saída')
  return partes.join(', ')
}

export const descreverLinha = (nome, u) => `${nome}, ${situacaoFalada(u)}`

// O que o atalho (ou o clique no botão equivalente) muda no estado da linha: { patch, aviso }.
// patch null = nada muda (a tela não fica "por salvar"); aviso é o que o leitor de tela
// ouve depois do nome ("Ana Souza: falta.").
export function efeitoDoAtalho(u = {}, acao, grade = []) {
  const status = STATUS_FALADO[u.st] || STATUS_FALADO.p
  const mudar = (patch) => ({ patch, aviso: situacaoFalada({ ...u, ...patch }) })
  switch (acao?.tipo) {
    case 'status': {
      if (!STATUS_FALADO[acao.st]) return { patch: null, aviso: '' }
      if (u.st === acao.st) return { patch: null, aviso: situacaoFalada(u) }
      const patch = { st: acao.st }
      if (acao.st !== 'a') Object.assign(patch, { arrOrdem: null, arrHora: '' })
      if (acao.st === 'f' || acao.st === 'j') Object.assign(patch, { early: false, lvOrdem: null, lvHora: '' })
      return mudar(patch)
    }
    case 'saiuCedo':
      if (u.st === 'f' || u.st === 'j') return { patch: null, aviso: `${status}; a saída antecipada vale só para presente ou atrasado` }
      return mudar({ early: !u.early })
    case 'observacao':
      if (u.st === 'j') return { patch: null, aviso: `${status}; escreva no campo da justificativa` }
      return { patch: { showNota: !u.showNota }, aviso: u.showNota ? 'observação fechada' : 'observação aberta' }
    case 'aula': {
      // O atalho vale para a chegada (atrasado) ou, senão, para a saída; o clique num botão
      // de aula diz o campo (acao.campo), porque o atrasado pode também ter saído cedo.
      const campo = acao.campo === 'lvOrdem' || (acao.campo !== 'arrOrdem' && u.st !== 'a') ? 'lvOrdem' : 'arrOrdem'
      if (campo === 'arrOrdem' ? u.st !== 'a' : !u.early) return { patch: null, aviso: `${status}; o número da aula vale para atrasado ou saiu cedo` }
      // Antes, 9 numa turma de 2 aulas gravava a chegada na 9ª aula: falta nas duas.
      if (!(grade || []).some((g) => Number(g?.ordem) === acao.ordem)) return { patch: null, aviso: `não há ${acao.ordem}ª aula neste dia` }
      return mudar({ [campo]: u[campo] === acao.ordem ? null : acao.ordem })
    }
    default:
      return { patch: null, aviso: '' }
  }
}

// O elemento está desabilitado (o próprio botão ou um fieldset desabilitado em volta).
const desabilitado = (el) => !!(el && typeof el.matches === 'function' && el.matches(':disabled'))

// Depois do atalho, o foco não está mais num lugar da lista onde as teclas funcionam.
export function focoPerdido(lista, ativo) {
  return !ativo || !lista || !lista.contains(ativo) || desabilitado(ativo)
}

function destino(para, atual, total) {
  if (para === 'primeira') return 0
  if (para === 'ultima') return total - 1
  if (para === 'anterior') return Math.max(0, atual - 1)
  return Math.min(total - 1, atual + 1)
}

// useChamadaTeclado({ total, ligado, onAcao }): total = linhas visíveis; onAcao(indice, acao)
// recebe os atalhos que mudam a linha (status, saiuCedo, observacao, aula). Devolve:
// - listaProps: { ref, onKeyDown, tabIndex } para o contêiner da lista (tabIndex -1: recebe o
//   foco só pelo código, quando a lista fica vazia depois de um atalho);
// - linhaProps(indice): { 'data-chamada-linha', tabIndex, onFocus, ref } para cada linha
//   (vazio com os atalhos desligados);
// - linhaAtiva: a linha que está na ordem do Tab (-1 sem linhas).
export function useChamadaTeclado({ total = 0, ligado = true, onAcao } = {}) {
  const [ativa, setAtiva] = useState(0)
  // Conta os atalhos aplicados: cada um gera uma renderização, mesmo quando nada muda na
  // linha, e o efeito abaixo confere o foco logo depois dela (e só dela).
  const [aplicados, setAplicados] = useState(0)
  const linhas = useRef(new Map())
  const listaRef = useRef(null)
  const refocar = useRef(null)
  const onAcaoRef = useRef(onAcao)
  useEffect(() => { onAcaoRef.current = onAcao }, [onAcao])
  const linhaAtiva = total > 0 ? Math.min(Math.max(ativa, 0), total - 1) : -1

  const focarLinha = useCallback((indice) => {
    const el = linhas.current.get(indice)
    if (!el) return false
    el.focus({ preventScroll: true })
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
    setAtiva(indice)
    return true
  }, [])

  // Depois de um atalho: se o foco saiu da lista (a linha sumiu pelo filtro, ou o botão em
  // foco deixou de existir) ou ficou num botão que o atalho desabilitou ("Saiu cedo" depois
  // de F ou J), ele vai para a linha que ficou no mesmo lugar (ou a última); com a lista
  // vazia (o último atrasado virou presente no filtro "Atrasados"), para a própria lista, que
  // diz "Nenhum aluno encontrado", em vez de cair no começo da página.
  // O botão desabilitado ainda é o activeElement quando este efeito roda; o Chrome só o
  // manda para o <body> um pouco depois, e aí as teclas paravam até o próximo Tab. Por isso
  // o efeito confere também :disabled e, num quadro seguinte, se o foco caiu no <body>.
  useEffect(() => {
    const indice = refocar.current
    if (indice === null) return undefined
    refocar.current = null
    const lista = listaRef.current
    if (!ligado || !lista || typeof document === 'undefined') return undefined
    const devolver = (n) => {
      if (n === 0) lista.focus({ preventScroll: true })
      else focarLinha(Math.min(indice, n - 1))
    }
    if (focoPerdido(lista, document.activeElement)) { devolver(total); return undefined }
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return undefined
    const quadro = window.requestAnimationFrame(() => {
      const ativo = document.activeElement
      if (lista.isConnected && (!ativo || ativo === document.body || (lista.contains(ativo) && desabilitado(ativo)))) devolver(linhas.current.size)
    })
    return () => window.cancelAnimationFrame?.(quadro)
  }, [aplicados]) // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = useCallback((event) => {
    if (!ligado || event.defaultPrevented) return
    const linha = typeof event.target?.closest === 'function' ? event.target.closest('[data-chamada-linha]') : null
    if (!linha || !event.currentTarget.contains(linha)) return
    const acao = acaoDaTecla(event)
    if (!acao) return
    event.preventDefault()
    const indice = Number(linha.getAttribute('data-chamada-linha'))
    if (acao.tipo === 'mover') { focarLinha(destino(acao.para, indice, total)); return }
    refocar.current = indice
    onAcaoRef.current?.(indice, acao)
    setAplicados((n) => n + 1)
  }, [ligado, total, focarLinha])

  const linhaProps = useCallback((indice) => {
    if (!ligado) return {}
    return {
      'data-chamada-linha': indice,
      tabIndex: indice === linhaAtiva ? 0 : -1,
      // O foco de um botão de dentro da linha também a torna a linha do Tab.
      onFocus: () => setAtiva(indice),
      ref: (el) => { if (el) linhas.current.set(indice, el); else linhas.current.delete(indice) },
    }
  }, [ligado, linhaAtiva])

  return { listaProps: { ref: listaRef, onKeyDown, tabIndex: ligado ? -1 : undefined }, linhaProps, linhaAtiva }
}
