import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import AjudaAlunoPage from './AjudaAlunoPage'
import aluno from './conteudo/aluno.md?raw'
import { parseHelpDocument } from './helpDocs'

const mocks = vi.hoisted(() => ({ auth: {}, markdown: null }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))
// Com mocks.markdown, a tela recebe esse texto no lugar do aluno.md (para o caso do tema que
// existe mas ainda está vazio, que some do aluno.md real conforme os grupos escrevem).
vi.mock('./helpDocs', async (importOriginal) => {
  const real = await importOriginal()
  return { ...real, loadHelpDoc: (id) => (mocks.markdown == null ? real.loadHelpDoc(id) : Promise.resolve(real.parseHelpDocument(mocks.markdown))) }
})

function renderAt(entry) {
  return render(<MemoryRouter initialEntries={[entry]}><AjudaAlunoPage /></MemoryRouter>)
}

// Ajuda do aluno, /ajuda/aluno (fase 3, A1 / P6-S9: OPS-13): abre sem login, com os temas
// de quem não consegue entrar, cada um recolhível.
describe('[UC-AJUDA-001] ajuda do aluno', () => {
  afterEach(() => { cleanup(); mocks.auth = {}; mocks.markdown = null })

  it('abre sem login, com os temas de entrar recolhidos e o link de volta para a entrada', async () => {
    renderAt('/ajuda/aluno')
    expect(await screen.findByRole('heading', { level: 1, name: 'Ajuda para o aluno' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Voltar para a entrada' })).toHaveAttribute('href', '/login')
    // O título aparece antes do texto chegar (import sob demanda): espera os temas.
    await screen.findByText('Esqueci a senha', { selector: 'summary span' }, { timeout: 5000 })
    ;['Como achar o endereço do IClass', 'Esqueci a senha', 'Troca de senha obrigatória', 'A prova travou ou a conexão caiu'].forEach((name) => {
      expect(screen.getByText(name, { selector: 'summary span' })).toBeInTheDocument()
    })
    // Cada tema com texto vira uma seção; tema ainda sem texto não aparece (a lista vem do
    // próprio aluno.md, para valer enquanto os grupos escrevem os temas deles).
    for (const section of parseHelpDocument(aluno).secoes) {
      const summary = document.querySelector(`details#${section.id} summary span`)
      if (section.corpo) expect(summary?.textContent, section.id).toBe(section.titulo)
      else expect(summary, section.id).toBeNull()
    }
    expect(screen.getByText('Mensagens', { selector: 'summary span' })).toBeInTheDocument()
    expect(screen.getByText('Dúvidas', { selector: 'summary span' })).toBeInTheDocument()
    const details = document.getElementById('esqueci-a-senha')
    expect(details.open).toBe(false)
    await userEvent.setup().click(screen.getByText('Esqueci a senha', { selector: 'summary span' }))
    await waitFor(() => expect(document.getElementById('esqueci-a-senha').open).toBe(true))
    expect(screen.getByText(/Solicitar nova senha/)).toBeInTheDocument()
    expect(document.title).toBe('Ajuda para o aluno')
  })

  it('a âncora abre o tema certo; aluno logado volta ao portal', async () => {
    mocks.auth = { role: 'student' }
    renderAt('/ajuda/aluno#prova-e-conexao')
    await screen.findByRole('heading', { level: 1, name: 'Ajuda para o aluno' })
    await waitFor(() => expect(document.getElementById('prova-e-conexao')?.open).toBe(true), { timeout: 5000 })
    expect(document.getElementById('endereco').open).toBe(false)
    expect(screen.getByRole('link', { name: 'Voltar ao portal' })).toHaveAttribute('href', '/aluno')
    expect(screen.queryByText(/ainda está sendo escrito/)).not.toBeInTheDocument()
  })

  it('âncora de tema ainda sem texto (ou que não existe) avisa e mostra os outros temas', async () => {
    renderAt('/ajuda/aluno#tema-que-ainda-nao-existe')
    const notice = await screen.findByText('O texto sobre este assunto ainda está sendo escrito. Veja os outros temas abaixo.', {}, { timeout: 5000 })
    expect(notice).toHaveAttribute('role', 'status')
    expect(screen.getByText('Esqueci a senha', { selector: 'summary span' })).toBeInTheDocument()
  })

  it('âncora de tema que existe mas ainda está sem texto (só o comentário do dono) avisa, e o tema não aparece', async () => {
    mocks.markdown = '# Ajuda para o aluno\n\n## Esqueci a senha {#esqueci-a-senha}\n\nPeça ao professor.\n\n## Frequência {#frequencia}\n\n<!-- P4 (B18) escreve aqui. -->\n'
    renderAt('/ajuda/aluno#frequencia')
    const notice = await screen.findByText('O texto sobre este assunto ainda está sendo escrito. Veja os outros temas abaixo.', {}, { timeout: 5000 })
    expect(notice).toHaveAttribute('role', 'status')
    expect(document.getElementById('frequencia')).toBeNull()
    expect(screen.getByText('Esqueci a senha', { selector: 'summary span' })).toBeInTheDocument()
  })

  it('hash malformado na URL não derruba a tela: abre a ajuda sem âncora', async () => {
    renderAt('/ajuda/aluno#%E0%A4%A')
    await screen.findByText('Esqueci a senha', { selector: 'summary span' }, { timeout: 5000 })
    expect(screen.getByRole('heading', { level: 1, name: 'Ajuda para o aluno' })).toBeInTheDocument()
    expect(screen.queryByText(/ainda está sendo escrito/)).not.toBeInTheDocument()
    expect(document.getElementById('esqueci-a-senha').open).toBe(false)
  })
})
