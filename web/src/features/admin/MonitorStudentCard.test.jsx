import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MonitorStudentCard, StudentQuickActions } from './MonitorStudentCard'
import { MonitorStudentList } from './MonitorStudentList'

// Fase 4, C2 (G4-S9; D10 do G4: UXI-19, UXI-06): a linha do aluno no Monitor fica enxuta
// (Ver respostas em ícone, Foco só com a prova travada, o resto no menu), IP e Versão só
// viram colunas a partir de xl (1280 px) e, abaixo de lg (1024 px), cada aluno é um cartão
// (com o menu lateral fixo, a tabela não cabia entre 768 e 1023 px).
const elisa = { email: 'elisa@x.local', name: 'Elisa', status: 'online', ip: '10.0.0.7', progress: '2/4', keystrokeCount: 3, suspiciousCount: 1, logs: [], assignedVersion: 'B' }
const bruno = { email: 'bruno@x.local', name: 'Bruno', status: 'focus_locked', focusLocked: true, focusLockReason: 'outro_login', ip: '10.0.0.8', progress: '1/4', keystrokeCount: 0, logs: [] }
const originalMatchMedia = window.matchMedia

// Largura da janela para as media queries (o jsdom não tem matchMedia).
function setWidth(width) {
  window.matchMedia = vi.fn((query) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] || 0)
    return { matches: width >= min, media: query, addEventListener: () => {}, removeEventListener: () => {} }
  })
}

function renderList(width, props = {}) {
  setWidth(width)
  const handlers = { onAnswers: vi.fn(), onUnlock: vi.fn(), onAssignVersion: vi.fn(), onOpenKeystrokes: vi.fn() }
  const menuItemsFor = vi.fn((row, { withVersion } = {}) => [
    { id: 'tempo', label: 'Ajustar tempo', onSelect: vi.fn() },
    withVersion && { id: 'versao', label: `Versão da prova: ${row.assignedVersion || 'A'}`, onSelect: vi.fn() },
  ].filter(Boolean))
  render(
    <MonitorStudentList
      rows={[elisa, bruno]}
      monitorTimer={{}}
      format={(sec) => String(sec)}
      keystrokeMode="atalhos"
      keystrokeLegacy={false}
      canSeeAnswers
      finished={false}
      menuItemsFor={menuItemsFor}
      {...handlers}
      {...props}
    />,
  )
  return { ...handlers, menuItemsFor }
}

describe('[UC-MONITOR-002] Monitor · linha enxuta, colunas por largura e cartões no celular e no tablet', () => {
  afterEach(() => {
    cleanup()
    window.matchMedia = originalMatchMedia
  })

  it('linha: Ver respostas em ícone com o nome, Foco só na prova travada e o menu do aluno', () => {
    const { onAnswers, onUnlock } = renderList(1440)
    const table = screen.getByRole('table', { name: 'Alunos desta aplicação' })
    const [, elisaRow, brunoRow] = within(table).getAllByRole('row')
    expect(within(elisaRow).getAllByRole('button').map((button) => button.getAttribute('aria-label') || button.textContent))
      .toEqual(['Versão da prova de Elisa: B', 'Atalhos de Elisa: 3, 1 suspeito', 'Ver respostas de Elisa', 'Mais ações de Elisa'])
    expect(within(elisaRow).queryByRole('button', { name: /Foco/ })).toBeNull()
    expect(within(elisaRow).getByRole('button', { name: 'Ver respostas de Elisa' })).toHaveTextContent('')
    fireEvent.click(within(elisaRow).getByRole('button', { name: 'Ver respostas de Elisa' }))
    expect(onAnswers).toHaveBeenCalledWith(elisa)
    fireEvent.click(within(brunoRow).getByRole('button', { name: 'Liberar foco de Bruno' }))
    expect(onUnlock).toHaveBeenCalledWith('bruno@x.local')
    // Sem botões de texto "Tempo" e "Msg" na linha: ficam no menu.
    for (const name of ['Tempo', 'Msg', 'Ver respostas']) expect(screen.queryByRole('button', { name })).toBeNull()
  })

  it('a partir de xl (1280 px): colunas IP e Versão, e a versão fora do menu da linha', () => {
    const { menuItemsFor, onAssignVersion } = renderList(1280)
    const headers = screen.getAllByRole('columnheader').map((cell) => cell.textContent)
    expect(headers).toEqual(['Aluno', 'IP', 'Status', 'Versão', 'Tempo', 'Progresso', 'Atalhos', 'Foco', 'Ações'])
    expect(menuItemsFor).toHaveBeenCalledWith(elisa, { withVersion: false })
    fireEvent.click(screen.getByRole('button', { name: 'Versão da prova de Elisa: B' }))
    expect(onAssignVersion).toHaveBeenCalledWith(elisa)
  })

  it('entre lg e xl (1024 px): sem as colunas IP e Versão; o IP vai para baixo do nome e a versão para o menu', () => {
    const { menuItemsFor } = renderList(1024)
    const headers = screen.getAllByRole('columnheader').map((cell) => cell.textContent)
    expect(headers).toEqual(['Aluno', 'Status', 'Tempo', 'Progresso', 'Atalhos', 'Foco', 'Ações'])
    const elisaRow = screen.getAllByRole('row')[1]
    expect(within(elisaRow).getAllByRole('cell')[0]).toHaveTextContent('10.0.0.7')
    expect(screen.queryByRole('button', { name: /Versão da prova de/ })).toBeNull()
    expect(menuItemsFor).toHaveBeenCalledWith(elisa, { withVersion: true })
    fireEvent.click(within(elisaRow).getByRole('button', { name: 'Mais ações de Elisa' }))
    expect(screen.getByRole('menuitem', { name: 'Versão da prova: B' })).toBeInTheDocument()
  })

  it('tablet (900 px): cartões, dois por linha, sem a tabela que rolava de lado', () => {
    renderList(900)
    expect(screen.queryByRole('table')).toBeNull()
    const list = screen.getByRole('region', { name: 'Alunos desta aplicação' })
    expect(within(list).getByRole('list').className).toContain('sm:grid-cols-2')
    expect(within(list).getAllByRole('article')).toHaveLength(2)
  })

  it('celular (375 px): um cartão por aluno, sem tabela, com as ações de 44 px', () => {
    const { onUnlock, onOpenKeystrokes } = renderList(375)
    expect(screen.queryByRole('table')).toBeNull()
    const list = screen.getByRole('region', { name: 'Alunos desta aplicação' })
    const cards = within(list).getAllByRole('article')
    expect(cards.map((card) => card.getAttribute('aria-labelledby') && within(card).getByRole('heading').textContent)).toEqual(['Elisa', 'Bruno'])
    expect(cards[0]).toHaveAccessibleName('Elisa')
    expect(within(cards[0]).getByText('10.0.0.7')).toBeInTheDocument()
    expect(within(cards[0]).getByText('2/4')).toBeInTheDocument()
    expect(within(cards[0]).getByRole('button', { name: 'Ver respostas de Elisa' }).className).toContain('h-11')
    fireEvent.click(within(cards[0]).getByRole('button', { name: 'Atalhos de Elisa: 3, 1 suspeito' }))
    expect(onOpenKeystrokes).toHaveBeenCalledWith(elisa)
    expect(within(cards[1]).getByText('Bloqueado')).toBeInTheDocument()
    fireEvent.click(within(cards[1]).getByRole('button', { name: 'Liberar foco de Bruno' }))
    expect(onUnlock).toHaveBeenCalledWith('bruno@x.local')
    fireEvent.click(within(cards[1]).getByRole('button', { name: 'Mais ações de Bruno' }))
    expect(screen.getByRole('menuitem', { name: 'Versão da prova: A' })).toBeInTheDocument()
  })

  it('sem alunos: o aviso aparece na tabela e no celular', () => {
    renderList(1440, { rows: [] })
    expect(screen.getByText('Nenhum aluno cadastrado nesta turma.')).toBeInTheDocument()
    cleanup()
    renderList(375, { rows: [] })
    expect(screen.getByText('Nenhum aluno cadastrado nesta turma.')).toBeInTheDocument()
  })

  it('aplicação encerrada: sem Foco; sem permissão de notas: sem Ver respostas; sem itens: sem menu', () => {
    render(<StudentQuickActions row={bruno} canSeeAnswers={false} finished menuItems={[]} onAnswers={vi.fn()} onUnlock={vi.fn()} />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('cartão com o teclado desligado mostra "Desligado"', () => {
    render(<MonitorStudentCard row={elisa} timerText="Não iniciou" notStarted keystrokeMode="nada" keystrokeLegacy={false} onOpenKeystrokes={vi.fn()} actions={null} />)
    const card = screen.getByRole('article', { name: 'Elisa' })
    expect(within(card).getByText('Desligado')).toBeInTheDocument()
    expect(within(card).getByText('Não iniciou')).toBeInTheDocument()
  })
})
