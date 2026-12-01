import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Licenças do IClass /licencas (fase 3, A21b / P6-S10: OPS-21, CRIT-12): página pública com a
// licença de uso e os avisos de terceiros, lidos de /iclass-licencas.txt em texto puro.

const mocks = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../lib/api', () => ({ api: { get: mocks.get } }))

import LicencasPage, { LICENSES_PATH } from './LicencasPage'

const TEXT = 'LICENÇAS DO ICLASS\n\nLICENÇA DE USO DO IClass\nVersão desta licença: 1\n\n<script>alert(1)</script>\n' + '='.repeat(78) + '\nexpress 5.2.1 (MIT)'

function renderPage() {
  return render(<MemoryRouter initialEntries={['/licencas']}><LicencasPage /></MemoryRouter>)
}

beforeEach(() => { vi.clearAllMocks() })
afterEach(() => cleanup())

describe('[UC-LICENCA-001] página /licencas', () => {
  it('mostra o texto puro (sem interpretar HTML), sem login, com o link para baixar', async () => {
    mocks.get.mockResolvedValue(TEXT)
    renderPage()
    const pre = await screen.findByTestId('licencas-texto')
    expect(mocks.get).toHaveBeenCalledWith(LICENSES_PATH, { auth: false, raw: true })
    expect(pre.textContent).toBe(TEXT)
    expect(pre.querySelector('script')).toBeNull()
    expect(pre.className).toContain('whitespace-pre-wrap')
    expect(screen.getByRole('heading', { name: /Licenças do IClass/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Baixar o texto/ })).toHaveAttribute('href', '/iclass-licencas.txt')
    expect(screen.getByRole('link', { name: /Voltar ao IClass/ })).toHaveAttribute('href', '/')
    expect(document.title).toBe('Licenças do IClass')
  })

  it('sem resposta: mostra o erro e "Tentar de novo" pede de novo', async () => {
    mocks.get.mockRejectedValueOnce(new Error('Sem conexão com o servidor do IClass. Confira a rede e tente de novo.'))
    mocks.get.mockResolvedValueOnce(TEXT)
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('Sem conexão com o servidor do IClass.')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByTestId('licencas-texto')).toHaveTextContent('LICENÇA DE USO DO IClass')
  })
})
