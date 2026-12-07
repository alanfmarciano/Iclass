import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 4, B1 (G2-S5; contrato C-PAGETITLE, ACS-11): o BrandingProvider escrevia o
// document.title com o nome da escola a cada carga da marca, por cima do título da tela
// aberta ("Alunos · Escola" virava só "Escola"). Agora ele só passa o nome da escola para o
// lib/pageTitle.js (setBrandName), que monta "Página · Escola".
const apiGet = vi.hoisted(() => vi.fn())
vi.mock('../lib/api', () => ({ api: { get: apiGet } }))
const authState = vi.hoisted(() => ({ auth: { role: 'admin', activeWorkspace: null } }))
vi.mock('./AuthProvider', () => ({ useAuth: () => authState }))
vi.mock('./ThemeProvider', () => ({ useTheme: () => ({ setTheme: () => {} }) }))

import { BrandingProvider, useBranding } from './BrandingProvider'
import { usePageTitle } from '../hooks/usePageTitle'
import { setBrandName } from '../lib/pageTitle'

let refresh = null
function Tela({ titulo }) {
  usePageTitle(titulo)
  refresh = useBranding().refreshBranding
  return <p>{titulo || 'sem título'}</p>
}

function renderComMarca(titulo = 'Alunos') {
  return render(<BrandingProvider><Tela titulo={titulo} /></BrandingProvider>)
}

describe('[UC-CASCA-015] BrandingProvider · título da aba sem apagar o da tela', () => {
  beforeEach(() => {
    apiGet.mockReset()
    document.title = 'IClass'
    refresh = null
  })
  afterEach(() => {
    cleanup()
    setBrandName('')
  })

  it('com a marca carregada, a aba diz "Página · Escola"', async () => {
    apiGet.mockResolvedValue({ displayName: 'Escola Aurora', primaryColor: '#2563eb' })
    renderComMarca()
    expect(await screen.findByText('Alunos')).toBeInTheDocument()
    expect(document.title).toBe('Alunos · Escola Aurora')
  })

  it('recarregar a marca (nome novo da escola) troca só o nome da escola e mantém o título da tela', async () => {
    apiGet.mockResolvedValueOnce({ displayName: 'Escola Aurora' })
    renderComMarca()
    await screen.findByText('Alunos')
    expect(document.title).toBe('Alunos · Escola Aurora')
    apiGet.mockResolvedValueOnce({ displayName: 'Escola Nova Aurora' })
    await act(async () => { refresh() })
    expect(document.title).toBe('Alunos · Escola Nova Aurora')
  })

  it('sem nome da escola ou sem marca (servidor fora), vale "IClass"; tela sem título fica só com a escola', async () => {
    apiGet.mockResolvedValueOnce({ displayName: '' })
    renderComMarca()
    await screen.findByText('Alunos')
    expect(document.title).toBe('Alunos · IClass')
    cleanup()
    apiGet.mockRejectedValueOnce(new Error('sem rede'))
    renderComMarca()
    await screen.findByText('Alunos')
    expect(document.title).toBe('Alunos · IClass')
    cleanup()
    apiGet.mockResolvedValueOnce({ displayName: 'Escola Aurora' })
    renderComMarca('')
    await screen.findByText('sem título')
    expect(document.title).toBe('Escola Aurora')
  })
})
