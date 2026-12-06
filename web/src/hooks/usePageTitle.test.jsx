import { StrictMode, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { usePageTitle } from './usePageTitle'
import { DEFAULT_BRAND_NAME, currentPageTitle, formatPageTitle, getBrandName, setBrandName, setPageTitle } from '../lib/pageTitle'

// Fase 4, AG12 (contrato C-PAGETITLE; ACS-11): a aba dizia sempre "IClass" ou o nome da
// escola. Agora é "Página · Escola", escrito só por lib/pageTitle.js.

function Titulo({ title, children }) {
  usePageTitle(title)
  return children || null
}

// Casca com a página dentro, como StudentShell → ProvasPage.
function Casca({ pagina }) {
  usePageTitle('Início')
  return <main>{pagina ? <Titulo title={pagina} /> : null}</main>
}

function Trocador() {
  const [rota, setRota] = useState('alunos')
  return (
    <div>
      <button type="button" onClick={() => setRota(rota === 'alunos' ? 'chamada' : 'alunos')}>Trocar</button>
      {rota === 'alunos' ? <Titulo key="alunos" title="Alunos" /> : <Titulo key="chamada" title="Chamada" />}
    </div>
  )
}

describe('[UC-CASCA-002] pageTitle e usePageTitle: título da aba "Página · Escola"', () => {
  beforeEach(() => {
    setPageTitle('')
    setBrandName('Escola Técnica Modelo')
  })
  afterEach(() => {
    cleanup()
    setPageTitle('')
    setBrandName('')
  })

  it('formatPageTitle: página e escola com " · ", sem página só a escola, sem escola "IClass"', () => {
    expect(formatPageTitle('Alunos', 'Escola X')).toBe('Alunos · Escola X')
    expect(formatPageTitle('', 'Escola X')).toBe('Escola X')
    expect(formatPageTitle('Alunos', '')).toBe('Alunos · IClass')
    expect(formatPageTitle('', '')).toBe('IClass')
    expect(formatPageTitle('IClass', 'IClass')).toBe('IClass')
    expect(formatPageTitle('  Prova:\n Lógica   I ', ' Escola  X ')).toBe('Prova: Lógica I · Escola X')
    // Sem escola informada, usa a registrada por setBrandName.
    expect(formatPageTitle('Notas')).toBe('Notas · Escola Técnica Modelo')
    expect(formatPageTitle(null, undefined)).toBe('Escola Técnica Modelo')
  })

  it('setBrandName: nome da escola sozinho na aba; vazio volta para "IClass"', () => {
    expect(document.title).toBe('Escola Técnica Modelo')
    setBrandName('   ')
    expect(getBrandName()).toBe(DEFAULT_BRAND_NAME)
    expect(document.title).toBe('IClass')
  })

  it('a tela montada põe o título dela e, ao sair, a aba volta ao nome da escola', () => {
    const { unmount } = render(<Titulo title="Alunos" />)
    expect(document.title).toBe('Alunos · Escola Técnica Modelo')
    unmount()
    expect(document.title).toBe('Escola Técnica Modelo')
  })

  it('a escola que carrega depois muda a aba sem a tela montar de novo', () => {
    render(<Titulo title="Chamada" />)
    expect(document.title).toBe('Chamada · Escola Técnica Modelo')
    act(() => setBrandName('Colégio Novo'))
    expect(document.title).toBe('Chamada · Colégio Novo')
  })

  it('título que muda (a prova carregou) muda a aba', () => {
    const { rerender } = render(<Titulo title="" />)
    expect(document.title).toBe('Escola Técnica Modelo')
    rerender(<Titulo title="Prova: Lógica de Programação" />)
    expect(document.title).toBe('Prova: Lógica de Programação · Escola Técnica Modelo')
  })

  it('o título que muda numa tela montada escreve a aba uma vez só, sem passar pela casca', () => {
    const proto = Object.getOwnPropertyDescriptor(Document.prototype, 'title')
    const escritas = []
    Object.defineProperty(document, 'title', {
      configurable: true,
      get() { return proto.get.call(this) },
      set(v) { escritas.push(v); proto.set.call(this, v) },
    })
    try {
      const { rerender } = render(<Casca pagina="Alunos" />)
      expect(document.title).toBe('Alunos · Escola Técnica Modelo')
      escritas.length = 0
      rerender(<Casca pagina="Alunos (3)" />)
      expect(escritas).toEqual(['Alunos (3) · Escola Técnica Modelo'])
    } finally {
      delete document.title
    }
    expect(document.title).toBe('Alunos (3) · Escola Técnica Modelo')
  })

  it('a página dentro da casca vence a casca, mesmo com o efeito da casca rodando depois', () => {
    render(<Casca pagina="Provas" />)
    expect(currentPageTitle()).toBe('Provas')
    expect(document.title).toBe('Provas · Escola Técnica Modelo')
  })

  it('página com título vazio (carregando) deixa valer o título da casca', () => {
    const { rerender } = render(<Casca pagina="" />)
    expect(document.title).toBe('Início · Escola Técnica Modelo')
    rerender(<Casca pagina="Notas" />)
    expect(document.title).toBe('Notas · Escola Técnica Modelo')
    rerender(<Casca />)
    expect(document.title).toBe('Início · Escola Técnica Modelo')
  })

  it('trocar de rota: a página nova vence e a velha não deixa rastro', () => {
    render(<Trocador />)
    expect(document.title).toBe('Alunos · Escola Técnica Modelo')
    fireEvent.click(screen.getByRole('button', { name: 'Trocar' }))
    expect(document.title).toBe('Chamada · Escola Técnica Modelo')
    fireEvent.click(screen.getByRole('button', { name: 'Trocar' }))
    expect(document.title).toBe('Alunos · Escola Técnica Modelo')
  })

  it('setPageTitle é a base: vale sem tela montada e volta quando a tela sai', () => {
    setPageTitle('Entrar')
    expect(document.title).toBe('Entrar · Escola Técnica Modelo')
    const { unmount } = render(<Titulo title="Alunos" />)
    expect(document.title).toBe('Alunos · Escola Técnica Modelo')
    unmount()
    expect(document.title).toBe('Entrar · Escola Técnica Modelo')
  })

  it('funciona no StrictMode (efeitos montados, desmontados e montados de novo)', () => {
    const { unmount } = render(<StrictMode><Casca pagina="Resultados" /></StrictMode>)
    expect(document.title).toBe('Resultados · Escola Técnica Modelo')
    unmount()
    expect(document.title).toBe('Escola Técnica Modelo')
  })
})
