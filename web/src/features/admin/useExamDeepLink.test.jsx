import { act, cleanup, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { findExamModule, useExamDeepLink } from './useExamDeepLink'

// Fase 4, C2 (contrato C12 do G4): /provas?prova=<chave> abre a prova; a URL acompanha a
// prova aberta, para o link ser copiado e a página recarregada na mesma prova.
const MODULES = [
  { id: 'm1', exams: [{ key: 'Avaliacao_1' }] },
  { id: 'm2', exams: [{ key: 'Avaliacao_2' }, { key: 'Avaliacao_3' }] },
]

let api = {}
function Harness({ modules, onOpen = vi.fn(), onMissing = vi.fn(), ready }) {
  const [examKey, setExamKey] = useState('')
  const location = useLocation()
  const navigate = useNavigate()
  useExamDeepLink({ modules, examKey, onOpen: (moduleId, key) => { onOpen(moduleId, key); setExamKey(key) }, onMissing, ready })
  api = { setExamKey, navigate }
  return <p data-testid="estado">{`${examKey}|${location.search}`}</p>
}

const estado = () => screen.getByTestId('estado').textContent

describe('[UC-APLICACAO-004] Provas · link direto para a prova (?prova=)', () => {
  afterEach(cleanup)

  it('findExamModule acha o módulo da prova; chave vazia ou ausente dá null', () => {
    expect(findExamModule(MODULES, 'Avaliacao_3')).toBe('m2')
    expect(findExamModule(MODULES, 'Outra')).toBeNull()
    expect(findExamModule(MODULES, '')).toBeNull()
    expect(findExamModule(null, 'Avaliacao_1')).toBeNull()
  })

  it('espera a estrutura do curso e abre a prova do link uma vez', () => {
    const onOpen = vi.fn()
    const { rerender } = render(<MemoryRouter initialEntries={['/provas?prova=Avaliacao_3']}><Harness modules={[]} onOpen={onOpen} /></MemoryRouter>)
    expect(onOpen).not.toHaveBeenCalled()
    expect(estado()).toBe('|?prova=Avaliacao_3')
    rerender(<MemoryRouter initialEntries={['/provas?prova=Avaliacao_3']}><Harness modules={MODULES} onOpen={onOpen} /></MemoryRouter>)
    expect(onOpen).toHaveBeenCalledWith('m2', 'Avaliacao_3')
    expect(estado()).toBe('Avaliacao_3|?prova=Avaliacao_3')
    rerender(<MemoryRouter initialEntries={['/provas?prova=Avaliacao_3']}><Harness modules={[...MODULES]} onOpen={onOpen} /></MemoryRouter>)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('voltar para a lista tira o ?prova=; abrir outra prova põe a chave dela; o link novo abre a prova dele', () => {
    const onOpen = vi.fn()
    render(<MemoryRouter initialEntries={['/provas?prova=Avaliacao_1']}><Harness modules={MODULES} onOpen={onOpen} /></MemoryRouter>)
    expect(estado()).toBe('Avaliacao_1|?prova=Avaliacao_1')
    act(() => api.setExamKey(''))
    expect(estado()).toBe('|')
    expect(onOpen).toHaveBeenCalledTimes(1)
    act(() => api.setExamKey('Avaliacao_2'))
    expect(estado()).toBe('Avaliacao_2|?prova=Avaliacao_2')
    expect(onOpen).toHaveBeenCalledTimes(1)
    // A busca do painel leva para outra prova com a tela aberta.
    act(() => api.navigate('/provas?prova=Avaliacao_3'))
    expect(onOpen).toHaveBeenLastCalledWith('m2', 'Avaliacao_3')
    expect(estado()).toBe('Avaliacao_3|?prova=Avaliacao_3')
  })

  it('prova que não está no curso: avisa e tira o ?prova= da URL', () => {
    const onOpen = vi.fn()
    const onMissing = vi.fn()
    render(<MemoryRouter initialEntries={['/provas?prova=Avaliacao_9']}><Harness modules={MODULES} onOpen={onOpen} onMissing={onMissing} /></MemoryRouter>)
    expect(onOpen).not.toHaveBeenCalled()
    expect(onMissing).toHaveBeenCalledWith('Avaliacao_9')
    expect(estado()).toBe('|')
  })

  it('curso trocado junto com o link: espera a estrutura do curso novo, sem procurar a prova no antigo', () => {
    const onOpen = vi.fn()
    const onMissing = vi.fn()
    const OUTRO_CURSO = [{ id: 'm9', exams: [{ key: 'Avaliacao_9' }] }]
    const tela = (modules, ready) => <MemoryRouter initialEntries={['/provas?prova=Avaliacao_9']}><Harness modules={modules} ready={ready} onOpen={onOpen} onMissing={onMissing} /></MemoryRouter>
    // A estrutura na tela ainda é a do curso antigo (MODULES), que não tem a Avaliacao_9.
    const { rerender } = render(tela(MODULES, false))
    expect(onMissing).not.toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()
    expect(estado()).toBe('|?prova=Avaliacao_9')
    rerender(tela(OUTRO_CURSO, true))
    expect(onMissing).not.toHaveBeenCalled()
    expect(onOpen).toHaveBeenCalledWith('m9', 'Avaliacao_9')
    expect(estado()).toBe('Avaliacao_9|?prova=Avaliacao_9')
  })

  it('sem ?prova= nada abre e a URL fica limpa', () => {
    const onOpen = vi.fn()
    render(<MemoryRouter initialEntries={['/provas?outro=1']}><Harness modules={MODULES} onOpen={onOpen} /></MemoryRouter>)
    expect(onOpen).not.toHaveBeenCalled()
    expect(estado()).toBe('|?outro=1')
    act(() => api.setExamKey('Avaliacao_1'))
    expect(estado()).toBe('Avaliacao_1|?outro=1&prova=Avaliacao_1')
  })
})
