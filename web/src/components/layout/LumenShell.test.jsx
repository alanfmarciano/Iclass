import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { LumenShell } from './LumenShell'
import { getAdminNavGroups } from './Sidebar'

vi.mock('../ui/ThemeToggle', () => ({ ThemeToggle: () => null }))

// Fase 3, C14 (P5-S7b; FUN-14), revisão da rodada 2: no modo instituição o professor tem só
// 4 itens no menu, e "Mensagens" fica na barra de cima e na de baixo do Lumen. Essas barras
// não desenhavam o número, e o ponto do "Mais" só soma os itens escondidos: o professor não
// via que tinha mensagem nova sem abrir o menu completo.
function renderShell(auth, newMessages, pathname = '/') {
  const groups = getAdminNavGroups(auth, 0, newMessages)
  return render(
    <MemoryRouter initialEntries={[pathname]}>
      <LumenShell navGroups={groups} pathname={pathname} onLogout={() => {}}><p>conteúdo</p></LumenShell>
    </MemoryRouter>,
  )
}

const professorSemTurma = { accountRole: 'professor', additionalPermissions: [], activeWorkspace: null }

describe('[UC-MENSAGEM-006] visual Lumen · número de Mensagens nas barras', () => {
  afterEach(() => cleanup())

  it('professor sem turma: Mensagens está nas barras de cima e de baixo com o número', () => {
    renderShell(professorSemTurma, 1)
    const top = screen.getByRole('navigation', { name: 'Navegação principal' })
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    for (const nav of [top, bottom]) {
      const link = within(nav).getAllByRole('link').find((item) => item.getAttribute('href') === '/mensagens')
      expect(link).toBeTruthy()
      expect(link).toHaveTextContent('1, 1 conversa com mensagem nova')
    }
    // Nada escondido no menu completo: o "Mais" fica sem o ponto.
    expect(screen.getByRole('button', { name: 'Abrir todos os módulos' })).toBeInTheDocument()
  })

  it('sem mensagem nova, as barras mostram só o nome; com mais de 99, "99+"', () => {
    renderShell(professorSemTurma, 0)
    const top = screen.getByRole('navigation', { name: 'Navegação principal' })
    const link = within(top).getAllByRole('link').find((item) => item.getAttribute('href') === '/mensagens')
    expect(link).toHaveTextContent(/^Mensagens$/)
    cleanup()
    renderShell(professorSemTurma, 120)
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    const many = within(bottom).getAllByRole('link').find((item) => item.getAttribute('href') === '/mensagens')
    expect(many).toHaveTextContent('99+')
    expect(many).toHaveTextContent('120 conversas com mensagem nova')
  })

  it('administrador: Mensagens fica no menu completo e o "Mais" ganha o ponto, como antes', () => {
    renderShell({ accountRole: 'admin', activeWorkspace: null }, 2)
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    expect(within(bottom).getAllByRole('link').some((item) => item.getAttribute('href') === '/mensagens')).toBe(false)
    expect(screen.getByRole('button', { name: 'Mais (há novidades no menu)' })).toBeInTheDocument()
  })
})

// Fase 4, F2b (ACS-09), revisão: com o rótulo da barra de baixo no piso de 0,75rem (antes 8 px),
// em 5 colunas "Dashboard" e "Matrículas" não cabem inteiros num celular de 320 px (nem a 360 px
// com a fonte em 125%): quebravam no meio da palavra. Quando a barra fica estreita (@container
// lumen-barra em lumen.css, em rem), um atalho sai dela e continua no menu completo; o "Mais"
// passa a avisar o número dele. Sai o 4º, ou o 3º quando o 4º é a página aberta (rodada 2: o
// aluno em /aluno/provas ficava sem nenhum item marcado na barra). O jsdom não aplica o CSS:
// aqui vale a marcação que o CSS usa; a medida real (5 itens a 360 px, nenhuma palavra quebrada
// de 320 a 414 px, com a fonte em 100% e 125%) fica no test/e2e/fonte-rem.spec.js.
describe('[UC-CONTRASTE-013] visual Lumen · barra de baixo estreita', () => {
  afterEach(() => cleanup())

  const adminNaTurma = { accountRole: 'admin', activeWorkspace: { courseId: 'c1', className: '1DES' } }

  it('só o 4º atalho é opcional (sai da barra estreita); a barra de cima não muda', () => {
    renderShell(adminNaTurma, 0)
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    const links = within(bottom).getAllByRole('link')
    expect(links).toHaveLength(4)
    expect(links.map((link) => link.classList.contains('lumen-bottom-optional'))).toEqual([false, false, false, true])
    expect(within(screen.getByRole('navigation', { name: 'Navegação principal' })).getAllByRole('link')
      .some((link) => link.classList.contains('lumen-bottom-optional'))).toBe(false)
    // Sem número em lugar nenhum: o "Mais" não ganha ponto nem aviso.
    const mais = within(bottom).getByRole('button', { name: 'Mais' })
    expect(mais.querySelector('.lumen-more-dot')).toBeNull()
  })

  it('4º atalho com número (Mensagens do professor): o "Mais" ganha o ponto e o aviso só da barra estreita', () => {
    renderShell(professorSemTurma, 3)
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    const quarto = within(bottom).getAllByRole('link')[3]
    expect(quarto).toHaveAttribute('href', '/mensagens')
    expect(quarto).toHaveClass('lumen-bottom-optional')
    const mais = within(bottom).getByRole('button', { name: /^Mais/ })
    expect(mais.querySelector('i.lumen-more-dot.lumen-narrow-only')).not.toBeNull()
    expect(mais.querySelector('.sr-only.lumen-narrow-only')).toHaveTextContent('(há novidades no menu)')
    // Fora da barra estreita o CSS esconde os dois; o ponto de sempre não aparece.
    expect(mais.querySelectorAll('.lumen-more-dot:not(.lumen-narrow-only)')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Abrir todos os módulos' })).toBeInTheDocument()
  })

  it('número num item que só está no menu completo: ponto e aviso de sempre, sem repetir o da barra estreita', () => {
    renderShell({ accountRole: 'admin', activeWorkspace: null }, 2)
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    const mais = within(bottom).getByRole('button', { name: 'Mais (há novidades no menu)' })
    expect(mais.querySelectorAll('.lumen-more-dot')).toHaveLength(1)
    expect(mais.querySelector('.lumen-narrow-only')).toBeNull()
  })

  it('4º atalho aberto: quem sai da barra estreita é o 3º, e o 4º continua marcado (rodada 2)', () => {
    renderShell(adminNaTurma, 0)
    const quarto = within(screen.getByRole('navigation', { name: 'Navegação móvel' })).getAllByRole('link')[3]
    const rota = quarto.getAttribute('href')
    cleanup()
    renderShell(adminNaTurma, 0, rota)
    const links = within(screen.getByRole('navigation', { name: 'Navegação móvel' })).getAllByRole('link')
    expect(links.map((link) => link.classList.contains('lumen-bottom-optional'))).toEqual([false, false, true, false])
    expect(links[3]).toHaveAttribute('href', rota)
    expect(links[3]).toHaveClass('is-active')
  })

  it('aluno em /aluno/provas: Provas fica na barra e marcado; Biblioteca é a que sai quando estreita', () => {
    const navAluno = [{ label: 'Aluno', items: [
      { to: '/aluno', icon: () => null, text: 'Início', end: true },
      { to: '/aluno/modulos', icon: () => null, text: 'Módulos' },
      { to: '/aluno/biblioteca', icon: () => null, text: 'Biblioteca' },
      { to: '/aluno/provas', icon: () => null, text: 'Provas' },
      { to: '/aluno/atividades', icon: () => null, text: 'Atividades' },
    ] }]
    const renderAluno = (pathname) => render(
      <MemoryRouter initialEntries={[pathname]}>
        <LumenShell navGroups={navAluno} pathname={pathname} onLogout={() => {}}><p>conteúdo</p></LumenShell>
      </MemoryRouter>,
    )
    renderAluno('/aluno/provas/abc')
    let links = within(screen.getByRole('navigation', { name: 'Navegação móvel' })).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual(['Início', 'Módulos', 'Biblioteca', 'Provas'])
    expect(links.map((link) => link.classList.contains('lumen-bottom-optional'))).toEqual([false, false, true, false])
    expect(links[3]).toHaveClass('is-active')
    cleanup()
    // Em qualquer outra tela, o opcional volta a ser o 4º.
    renderAluno('/aluno/biblioteca')
    links = within(screen.getByRole('navigation', { name: 'Navegação móvel' })).getAllByRole('link')
    expect(links.map((link) => link.classList.contains('lumen-bottom-optional'))).toEqual([false, false, false, true])
    expect(links[2]).toHaveClass('is-active')
  })
})
