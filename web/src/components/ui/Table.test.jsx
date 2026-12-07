import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { compareTableValues, DataTable } from './Table'

afterEach(cleanup)

const columns = [{ key: 'name', label: 'Nome' }, { key: 'turma', label: 'Turma' }, { key: 'faltas', label: 'Faltas' }]
const rows = [
  { id: 1, name: 'Zélia', turma: 'Turma 10', faltas: 2 },
  { id: 2, name: 'Bruno', turma: 'Turma 2', faltas: 10 },
  { id: 3, name: 'ana', turma: 'Turma 1', faltas: 0 },
  { id: 4, name: 'Érica', faltas: 1 },
  { id: 5, name: 'Ângela', turma: 'Turma 3', faltas: null },
  { id: 6, name: 'João Carlos', turma: 'Turma 2', faltas: 3 },
]

function names() {
  return screen.getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent)
}

// Fase 3, C0a (CRIT-07): a tabela padrão buscava com toLowerCase().includes (sem tirar o
// acento, e campo ausente virava 'undefined') e ordenava pelo código Unicode
// ("Bruno, Carlos, Zélia, ana, Ângela, Érica").
describe('[UC-BUSCA-001] DataTable: busca sem acento e ordem pt-BR', () => {
  it('"joao" acha "João Carlos" e a busca vale por palavras em colunas diferentes', () => {
    render(<DataTable columns={columns} rows={rows} searchKeys={['name', 'turma']} />)
    const search = screen.getByRole('textbox', { name: 'Buscar' })
    fireEvent.change(search, { target: { value: 'joao' } })
    expect(names()).toEqual(['João Carlos'])
    fireEvent.change(search, { target: { value: 'ANGELA' } })
    expect(names()).toEqual(['Ângela'])
    fireEvent.change(search, { target: { value: 'carlos turma 2' } })
    expect(names()).toEqual(['João Carlos'])
  })

  it('valor ausente não casa com "und" nem com "null"', () => {
    render(<DataTable columns={columns} rows={rows} searchKeys={['turma']} />)
    const search = screen.getByRole('textbox', { name: 'Buscar' })
    fireEvent.change(search, { target: { value: 'und' } })
    expect(screen.queryAllByRole('row').slice(1)).toHaveLength(0)
    expect(screen.getByText('Nenhum registro')).toBeInTheDocument()
    fireEvent.change(search, { target: { value: 'null' } })
    expect(screen.queryAllByRole('row').slice(1)).toHaveLength(0)
  })

  it('ordena como no português nas duas direções, com números pelo valor e vazios no fim', () => {
    render(<DataTable columns={columns} rows={rows} />)
    fireEvent.click(screen.getByRole('button', { name: /Nome/ }))
    expect(names()).toEqual(['ana', 'Ângela', 'Bruno', 'Érica', 'João Carlos', 'Zélia'])
    fireEvent.click(screen.getByRole('button', { name: /Nome/ }))
    expect(names()).toEqual(['Zélia', 'João Carlos', 'Érica', 'Bruno', 'Ângela', 'ana'])
    fireEvent.click(screen.getByRole('button', { name: /Turma/ }))
    // "Turma 2" antes de "Turma 10"; a linha sem turma fica no fim; empate mantém a ordem recebida.
    expect(names()).toEqual(['ana', 'Bruno', 'João Carlos', 'Ângela', 'Zélia', 'Érica'])
    fireEvent.click(screen.getByRole('button', { name: /Turma/ }))
    expect(names()).toEqual(['Zélia', 'Ângela', 'Bruno', 'João Carlos', 'ana', 'Érica'])
    fireEvent.click(screen.getByRole('button', { name: /Faltas/ }))
    expect(names()).toEqual(['ana', 'Érica', 'Zélia', 'João Carlos', 'Bruno', 'Ângela'])
  })

  it('compareTableValues: número com número, texto pt-BR, vazio no fim nas duas direções', () => {
    expect(compareTableValues(2, 10)).toBeLessThan(0)
    expect(compareTableValues(2, 10, -1)).toBeGreaterThan(0)
    expect(compareTableValues('', 'a')).toBeGreaterThan(0)
    expect(compareTableValues('', 'a', -1)).toBeGreaterThan(0)
    expect(compareTableValues(undefined, null)).toBe(0)
    expect(compareTableValues('Érica', 'Eduardo')).toBeGreaterThan(0)
  })
})

// Fase 4, B7 (ACS-14, ACS-21, ACS-10 e ACS-04; contrato C-PRIMITIVOS do G2; G5-S3b só o
// cabeçalho): o th não dizia a ordem (aria-sort em lugar nenhum), coluna que não ordena tinha
// um botão que não fazia nada (e sem texto na coluna sem rótulo de Resultados: button-name),
// o th da coluna de ações era vazio (empty-table-header), todo botão de ações se chamava só
// "Ações" (quatro iguais em Alunos) e a linha com onRowClick só abria com o mouse.
describe('[UC-PRIMITIVO-005] DataTable: aria-sort, cabeçalho sem botão quando não ordena, ações com o nome da linha e linha aberta pelo teclado', () => {
  const pessoas = [
    { id: 'a', name: 'Bruno Lima', email: 'bruno@x.local' },
    { id: 'b', name: 'Ana Souza', email: 'ana@x.local' },
    { id: 'c', name: 'Carla Dias', email: 'carla@x.local' },
  ]
  const colunas = [
    { key: 'name', label: 'Nome' },
    { key: 'email', label: 'E-mail', sortable: false },
    { key: 'open', label: '', render: () => '›' },
  ]

  it('th com aria-sort: none até escolher, depois ascending e descending; só a coluna escolhida muda', async () => {
    const user = userEvent.setup()
    render(<DataTable columns={columns} rows={rows} />)
    const nome = screen.getByRole('columnheader', { name: /Nome/ })
    const turma = screen.getByRole('columnheader', { name: /Turma/ })
    expect(nome).toHaveAttribute('aria-sort', 'none')
    expect(turma).toHaveAttribute('aria-sort', 'none')
    await user.click(within(nome).getByRole('button', { name: 'Nome' }))
    expect(nome).toHaveAttribute('aria-sort', 'ascending')
    expect(turma).toHaveAttribute('aria-sort', 'none')
    await user.click(within(nome).getByRole('button', { name: 'Nome' }))
    expect(nome).toHaveAttribute('aria-sort', 'descending')
    await user.click(within(turma).getByRole('button', { name: 'Turma' }))
    expect(nome).toHaveAttribute('aria-sort', 'none')
    expect(turma).toHaveAttribute('aria-sort', 'ascending')
    // O botão de ordenar é do tipo button (não envia formulário) e o ícone não entra no nome.
    expect(within(turma).getByRole('button')).toHaveAttribute('type', 'button')
    expect(within(turma).getByRole('button').querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('coluna com sortable: false tem só o texto, sem botão nem aria-sort; coluna sem rótulo não ordena e não vira th vazio', () => {
    const { container } = render(<DataTable columns={colunas} rows={pessoas} />)
    const email = screen.getByRole('columnheader', { name: 'E-mail' })
    expect(within(email).queryByRole('button')).toBeNull()
    expect(email).not.toHaveAttribute('aria-sort')
    expect(email).toHaveAttribute('scope', 'col')
    // Só "Nome" ordena: um botão no cabeçalho inteiro.
    const thead = container.querySelector('thead')
    expect(within(thead).getAllByRole('button').map((b) => b.textContent)).toEqual(['Nome'])
    // A coluna sem rótulo: célula comum no cabeçalho (nenhum th sem texto).
    const cabecalho = [...thead.querySelectorAll('tr > *')]
    expect(cabecalho.map((cell) => cell.tagName)).toEqual(['TH', 'TH', 'TD'])
    thead.querySelectorAll('th').forEach((th) => expect(th.textContent.trim()).not.toBe(''))
  })

  it('getRowLabel: "Ações de <nome>" em cada linha, th da coluna com o texto "Ações" e seleção com o nome', async () => {
    const user = userEvent.setup()
    const rowActions = vi.fn()
    const { container } = render(
      <DataTable columns={colunas} rows={pessoas} rowActions={rowActions} getRowLabel={(r) => r.name}
        selectable selectedIds={[]} onSelectionChange={() => {}} />,
    )
    expect(screen.getAllByRole('button', { name: /^Ações/ }).map((b) => b.getAttribute('aria-label')))
      .toEqual(['Ações de Bruno Lima', 'Ações de Ana Souza', 'Ações de Carla Dias'])
    const thAcoes = [...container.querySelectorAll('thead th')].pop()
    expect(thAcoes).toHaveTextContent('Ações')
    expect(within(thAcoes).getByText('Ações')).toHaveClass('sr-only')
    expect(screen.getByRole('checkbox', { name: 'Selecionar Ana Souza' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ações de Ana Souza' }))
    expect(rowActions).toHaveBeenCalledTimes(1)
    expect(rowActions).toHaveBeenCalledWith(pessoas[1])
  })

  it('sem getRowLabel (ou com nome vazio), "Ações da linha N" pela posição na lista filtrada, contando as páginas', async () => {
    const user = userEvent.setup()
    const muitas = Array.from({ length: 27 }, (_, i) => ({ id: i + 1, name: `Pessoa ${String(i + 1).padStart(2, '0')}` }))
    render(<DataTable columns={[{ key: 'name', label: 'Nome' }]} rows={muitas} rowActions={() => {}} paginated pageSize={25}
      getRowLabel={(r) => (r.id === 2 ? '   ' : undefined)} />)
    const nomes = () => screen.getAllByRole('button', { name: /^Ações/ }).map((b) => b.getAttribute('aria-label'))
    expect(nomes().slice(0, 3)).toEqual(['Ações da linha 1', 'Ações da linha 2', 'Ações da linha 3'])
    await user.click(screen.getByRole('button', { name: 'Próxima' }))
    expect(nomes()).toEqual(['Ações da linha 26', 'Ações da linha 27'])
    // A seleção sem getRowLabel continua com o nome (ou o id) da linha, como antes.
    cleanup()
    render(<DataTable columns={[{ key: 'name', label: 'Nome' }]} rows={pessoas} selectable selectedIds={[]} onSelectionChange={() => {}} />)
    expect(screen.getByRole('checkbox', { name: 'Selecionar Ana Souza' })).toBeInTheDocument()
  })

  it('com onRowClick, a primeira célula tem o botão "Abrir <nome>" que abre a linha uma vez só, pelo teclado', async () => {
    const user = userEvent.setup()
    const onRowClick = vi.fn()
    render(<DataTable columns={colunas} rows={pessoas} onRowClick={onRowClick} getRowLabel={(r) => r.name} />)
    const abrir = screen.getByRole('button', { name: 'Abrir Ana Souza' })
    // O botão fica na primeira célula da linha e escondido até receber o foco.
    const linha = screen.getAllByRole('row')[2]
    expect(within(linha).getAllByRole('cell')[0]).toContainElement(abrir)
    expect(abrir).toHaveClass('sr-only', 'focus:not-sr-only')
    abrir.focus()
    await user.keyboard('{Enter}')
    expect(onRowClick).toHaveBeenCalledTimes(1)
    expect(onRowClick).toHaveBeenCalledWith(pessoas[1])
    // O clique na linha com o mouse continua valendo.
    await user.click(within(linha).getByText('ana@x.local'))
    expect(onRowClick).toHaveBeenCalledTimes(2)
  })

  it('sem onRowClick não há botão "Abrir"; sem getRowLabel o botão diz a posição', () => {
    render(<DataTable columns={colunas} rows={pessoas} />)
    expect(screen.queryByRole('button', { name: /^Abrir/ })).toBeNull()
    cleanup()
    render(<DataTable columns={colunas} rows={pessoas} onRowClick={() => {}} />)
    expect(screen.getAllByRole('button', { name: /^Abrir/ }).map((b) => b.textContent))
      .toEqual(['Abrir a linha 1', 'Abrir a linha 2', 'Abrir a linha 3'])
  })

  it('o texto escondido fica preso na caixa que rola (relative), sem esticar a página no celular', () => {
    const { container } = render(<DataTable columns={colunas} rows={pessoas} rowActions={() => {}} onRowClick={() => {}} />)
    // sr-only é position absolute: sem um ancestral posicionado dentro da caixa com
    // overflow-x-auto, o "Ações" do th da última coluna saía da caixa e a página de Alunos
    // rolava para o lado a 375 px (varredura de acessibilidade, rolagem-lateral).
    const caixa = container.querySelector('table').parentElement
    expect(caixa).toHaveClass('relative', 'overflow-x-auto')
    container.querySelectorAll('table .sr-only').forEach((escondido) => expect(caixa).toContainElement(escondido))
  })

  it('o botão de ações não abre a linha (não propaga o clique)', async () => {
    const user = userEvent.setup()
    const onRowClick = vi.fn()
    const rowActions = vi.fn()
    render(<DataTable columns={colunas} rows={pessoas} onRowClick={onRowClick} rowActions={rowActions} getRowLabel={(r) => r.name} />)
    await user.click(screen.getByRole('button', { name: 'Ações de Carla Dias' }))
    expect(rowActions).toHaveBeenCalledTimes(1)
    expect(onRowClick).not.toHaveBeenCalled()
  })
})
