import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FileUp } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EmptyState } from './EmptyState'

afterEach(() => cleanup())

// Fase 4, B7 (ACS-10; contrato C-PRIMITIVOS do G2): o título do estado vazio era sempre um
// <h3>, que pulava níveis (axe heading-order em Tarefas, Editor, Atividades e Busca do aluno)
// e aparecia na lista de títulos do leitor de tela como uma parte da página.
describe('[UC-PRIMITIVO-006] EmptyState: título sem virar título de seção', () => {
  it('não gera heading: o título é um parágrafo com o mesmo destaque', () => {
    render(<EmptyState title="Nenhuma tarefa nesta turma" description="Crie a primeira." />)
    expect(screen.queryAllByRole('heading')).toHaveLength(0)
    const titulo = screen.getByText('Nenhuma tarefa nesta turma')
    expect(titulo.tagName).toBe('P')
    expect(titulo).toHaveClass('font-semibold', 'text-text')
    expect(screen.getByText('Crie a primeira.')).toBeInTheDocument()
  })

  it('headingLevel de 2 a 6 vira o título do nível pedido; valor fora disso fica parágrafo', () => {
    const { rerender } = render(<EmptyState title="Calendário" headingLevel={2} />)
    expect(screen.getByRole('heading', { level: 2, name: 'Calendário' })).toBeInTheDocument()
    rerender(<EmptyState title="Calendário" headingLevel="3" />)
    expect(screen.getByRole('heading', { level: 3, name: 'Calendário' })).toBeInTheDocument()
    for (const invalido of [1, 7, 2.5, 'h2', null]) {
      rerender(<EmptyState title="Calendário" headingLevel={invalido} />)
      expect(screen.queryAllByRole('heading')).toHaveLength(0)
    }
  })

  it('o ícone é enfeite e a ação continua sendo um botão', async () => {
    const onAction = vi.fn()
    const { container } = render(<EmptyState icon={FileUp} title="Sem envios" action="Nova tarefa" onAction={onAction} />)
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Nova tarefa' }))
    expect(onAction).toHaveBeenCalledTimes(1)
  })
})
