import { useState, useMemo, useEffect } from 'react'
import { Search, ArrowUpDown, ArrowUp, ArrowDown, MoreVertical } from 'lucide-react'
import { EmptyState } from './EmptyState'
import { compareText, matchesSearch } from '../../lib/textSearch'

// Valor sem conteúdo para ordenar (fica no fim da lista nas duas direções).
function isBlank(value) {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
}

// Ordem de duas linhas pela coluna: número com número pelo valor; o resto em ordem
// alfabética do português (compareText: "ana, Ângela, Bruno", "Turma 2" antes de
// "Turma 10"). Vazio vai para o fim nas duas direções; empate mantém a ordem recebida.
export function compareTableValues(a, b, dir = 1) {
  const blankA = isBlank(a)
  const blankB = isBlank(b)
  if (blankA || blankB) return blankA === blankB ? 0 : (blankA ? 1 : -1)
  if (typeof a === 'number' && typeof b === 'number') return (a - b) * dir
  if (typeof a === 'boolean' && typeof b === 'boolean') return (Number(a) - Number(b)) * dir
  if (a instanceof Date && b instanceof Date) return ((a.getTime() || 0) - (b.getTime() || 0)) * dir
  return compareText(a, b) * dir
}

// Caixa de seleção com área de toque de 44 px (celular, desenho P4 'Alunos da turma'): o
// rótulo inteiro marca a caixa; a caixa visível tem 20 px.
const CHECK_TARGET = 'inline-flex items-center justify-center w-11 h-11 -my-1.5 cursor-pointer rounded-md hover:bg-surface-2'
const CHECK_BOX = 'accent-primary w-5 h-5 cursor-pointer'
// Botão "Abrir <linha>" da primeira célula: fora da tela até receber o foco; com o foco,
// cobre a célula (que fica relative) com o nome da linha, sem empurrar o resto da tabela.
const OPEN_ROW_BUTTON = 'sr-only focus:not-sr-only focus:absolute focus:inset-1 focus:z-10 focus:flex focus:items-center focus:rounded-md focus:bg-surface focus:px-3 focus:text-left focus:text-sm focus:font-medium focus:text-text'

// Coluna sem rótulo (só ícone, como a seta de "abrir" de Resultados): não ordena e o
// cabeçalho dela é uma célula comum (td), porque um th vazio não diz nada ao leitor de tela.
function hasLabel(column) {
  const { label } = column
  if (label === null || label === undefined || label === false) return false
  return typeof label !== 'string' || label.trim() !== ''
}

// Nome da linha para os botões dela (getRowLabel da tela; texto vazio se não vier).
function rowLabelOf(getRowLabel, row) {
  if (!getRowLabel) return ''
  const label = getRowLabel(row)
  return typeof label === 'string' || typeof label === 'number' ? String(label).trim() : ''
}

const SORT_STATE = { 1: 'ascending', [-1]: 'descending' }

// Tabela padrão: busca + ordenação + estado vazio + ações em linha (menu ⋯). Busca e
// ordem pela regra única de web/src/lib/textSearch.js (CRIT-07).
// Seleção (selectable) e paginação (paginated) são opcionais e desligadas por padrão,
// para não alterar o comportamento das telas que já usam este componente.
//
// Acessibilidade (fase 4, B7; contrato C-PRIMITIVOS do G2: ACS-14, ACS-21, ACS-10, ACS-04):
// - coluna que ordena tem o rótulo como botão e aria-sort no th ('none' até ser escolhida,
//   depois 'ascending' ou 'descending'); coluna com sortable: false tem só o texto, sem
//   botão (antes era um botão que não fazia nada); coluna sem rótulo não ordena;
// - getRowLabel(row) dá o nome da linha: o botão de ações vira "Ações de <nome>" e a caixa
//   de seleção "Selecionar <nome>". Sem ele, "Ações da linha N" (N é a posição na lista
//   filtrada, contando as páginas anteriores). Telas com ações por linha passam getRowLabel;
// - o cabeçalho da coluna de ações tem o texto "Ações" para o leitor de tela;
// - com onRowClick, a primeira célula ganha o botão "Abrir <nome>" (ou "Abrir a linha N"),
//   escondido até receber o foco pelo teclado: a linha inteira continua clicável com o
//   mouse, e quem usa só o teclado também abre a linha (o botão não embrulha o conteúdo da
//   célula, que pode ter botão próprio, como o "Liberar login" de Administradores).
export function DataTable({
  columns, rows, searchKeys = [], rowActions, onRowClick, getRowLabel, emptyTitle = 'Nenhum registro', emptyDesc,
  selectable = false, selectedIds = [], onSelectionChange,
  paginated = false, pageSize = 25,
}) {
  const [q, setQ] = useState('')
  const [sort, setSort] = useState({ key: null, dir: 1 })
  const [page, setPage] = useState(1)
  const filtered = useMemo(() => {
    let r = rows
    // Busca sem acento e por palavras (matchesSearch): "joao" acha "João"; campo ausente
    // não vira o texto 'undefined' (antes, "und" casava com toda linha sem o campo).
    if (q && searchKeys.length) r = r.filter((x) => matchesSearch(searchKeys.map((k) => x[k]), q))
    if (sort.key) r = [...r].sort((a, b) => compareTableValues(a[sort.key], b[sort.key], sort.dir))
    return r
  }, [rows, q, sort, searchKeys])

  const totalPages = paginated ? Math.max(1, Math.ceil(filtered.length / pageSize)) : 1
  // A busca/filtro pode encolher a lista abaixo da página atual — volta para uma página válida.
  useEffect(() => { setPage((p) => Math.min(p, totalPages)) }, [totalPages])
  const visible = paginated ? filtered.slice((page - 1) * pageSize, page * pageSize) : filtered

  // "Selecionar tudo" cobre todo o resultado filtrado, não só a página visível:
  // o fluxo esperado é filtrar → selecionar tudo → agir em lote.
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])
  const allSelected = filtered.length > 0 && filtered.every((r) => selected.has(r.id))
  const toggleAll = () => onSelectionChange && onSelectionChange(allSelected ? [] : filtered.map((r) => r.id))
  const toggleOne = (id) => {
    if (!onSelectionChange) return
    const next = new Set(selected)
    if (next.has(id)) next.delete(id); else next.add(id)
    onSelectionChange([...next])
  }

  const colCount = columns.length + (selectable ? 1 : 0) + (rowActions ? 1 : 0)

  return (
    <div>
      {searchKeys.length > 0 && (
        <div className="flex items-center gap-2 mb-3 h-[38px] px-3 rounded-md bg-surface border border-border max-w-xs">
          <Search size={16} className="text-subtle" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} placeholder="Buscar…"
            className="bg-transparent text-sm text-text placeholder:text-subtle w-full" aria-label="Buscar" />
        </div>
      )}
      {/* relative: o texto escondido do leitor de tela (sr-only, position absolute) fica preso
          nesta caixa que rola; sem isso, o "Ações" do th da última coluna de uma tabela larga
          esticava a página para o lado no celular. */}
      <div className="relative overflow-x-auto border border-border rounded-lg">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-surface-2">
              {selectable && (
                <th className="w-12 px-1">
                  <label className={CHECK_TARGET}>
                    <input type="checkbox" checked={allSelected} onChange={toggleAll}
                      className={CHECK_BOX} aria-label="Selecionar todos" />
                  </label>
                </th>
              )}
              {columns.map((c) => {
                const headClass = 'text-left font-semibold text-muted px-4 py-3 whitespace-nowrap'
                if (!hasLabel(c)) return <td key={c.key} className={headClass} />
                if (c.sortable === false) return <th key={c.key} scope="col" className={headClass}>{c.label}</th>
                const sorted = sort.key === c.key
                const SortIcon = sorted ? (sort.dir === 1 ? ArrowUp : ArrowDown) : ArrowUpDown
                return (
                  <th key={c.key} scope="col" aria-sort={sorted ? SORT_STATE[sort.dir] : 'none'} className={headClass}>
                    <button type="button" className="inline-flex items-center gap-1 hover:text-text"
                      onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? -s.dir : 1 }))}>
                      {c.label}<SortIcon size={12} className={sorted ? 'text-text' : 'text-subtle'} aria-hidden="true" />
                    </button>
                  </th>
                )
              })}
              {rowActions && <th scope="col" className="w-10"><span className="sr-only">Ações</span></th>}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, index) => {
              const rowLabel = rowLabelOf(getRowLabel, row)
              const position = (paginated ? (page - 1) * pageSize : 0) + index + 1
              return (
                <tr key={row.id} onClick={() => onRowClick && onRowClick(row)}
                  className={`border-b border-border last:border-0 hover:bg-surface-2/60 ${onRowClick ? 'cursor-pointer' : ''} ${selected.has(row.id) ? 'bg-primary-soft' : ''}`}>
                  {selectable && (
                    <td className="px-1" onClick={(e) => e.stopPropagation()}>
                      <label className={CHECK_TARGET}>
                        <input type="checkbox" checked={selected.has(row.id)} onChange={() => toggleOne(row.id)}
                          className={CHECK_BOX} aria-label={`Selecionar ${rowLabel || row.name || row.id}`} />
                      </label>
                    </td>
                  )}
                  {columns.map((c, columnIndex) => (
                    <td key={c.key} className={`px-4 py-3 text-text${onRowClick && columnIndex === 0 ? ' relative' : ''}`}>
                      {onRowClick && columnIndex === 0 && (
                        <button type="button" className={OPEN_ROW_BUTTON}
                          onClick={(e) => { e.stopPropagation(); onRowClick(row) }}>
                          <span className="min-w-0 truncate">{rowLabel ? `Abrir ${rowLabel}` : `Abrir a linha ${position}`}</span>
                        </button>
                      )}
                      {c.render ? c.render(row) : row[c.key]}
                    </td>
                  ))}
                  {rowActions && (
                    <td className="px-2 text-right">
                      <button type="button" className="p-1.5 rounded-md text-subtle hover:bg-surface-2 hover:text-text"
                        aria-label={rowLabel ? `Ações de ${rowLabel}` : `Ações da linha ${position}`}
                        onClick={(e) => { e.stopPropagation(); rowActions(row) }}><MoreVertical size={16} aria-hidden="true" /></button>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
          {paginated && filtered.length > 0 && (
            <tfoot>
              <tr className="border-t border-border bg-surface-2">
                <td colSpan={colCount} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3 text-xs text-muted">
                    <span>Mostrando {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filtered.length)} de {filtered.length}</span>
                    <div className="flex items-center gap-2">
                      <button type="button" className="px-2 py-1 rounded-md border border-border disabled:opacity-40 hover:text-text"
                        onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>Anterior</button>
                      <span className="tabular-nums">{page} / {totalPages}</span>
                      <button type="button" className="px-2 py-1 rounded-md border border-border disabled:opacity-40 hover:text-text"
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}>Próxima</button>
                    </div>
                  </div>
                </td>
              </tr>
            </tfoot>
          )}
        </table>
        {filtered.length === 0 && <EmptyState title={emptyTitle} description={emptyDesc} />}
      </div>
    </div>
  )
}
