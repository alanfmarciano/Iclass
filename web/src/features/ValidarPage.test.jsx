import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 3, B17 (P4-S12, FUN-07; D14 do P4): /validar e /validar/:codigo, páginas públicas
// abertas pelo QR do certificado. A consulta vai sem login para GET /api/public/certificates.
const mocks = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../lib/api', () => ({ api: { get: mocks.get } }))
vi.mock('../context/BrandingProvider', () => ({ useBranding: () => ({ branding: { displayName: 'Escola Aurora', logoLightUrl: '' } }) }))

import ValidarPage, { formatCodeInput, isCompleteCode, resultView } from './ValidarPage'

const VALID = {
  valido: true, situacao: 'Emitido', codigo: 'IC-7K3M-Q9XW-2HDA', nome: 'Ana Souza', nomeDisponivel: true,
  curso: 'Informática', cargaHoraria: 1200, dataConclusao: '2026-11-27', escola: 'Escola Modelo', emitidoEm: '2026-11-30', formatoAntigo: false,
}

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/validar" element={<ValidarPage />} />
        <Route path="/validar/:codigo" element={<ValidarPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}

beforeEach(() => { vi.clearAllMocks() })
afterEach(cleanup)

describe('[UC-CERT-007] validar certificado (/validar), sem login', () => {
  it('máscara: maiúsculas, IC- e hífens a cada 4; o código antigo CERT- fica como foi digitado', () => {
    expect(formatCodeInput('ic7k3mq9xw2hda')).toBe('IC-7K3M-Q9XW-2HDA')
    expect(formatCodeInput('7k3m q9xw')).toBe('IC-7K3M-Q9XW')
    expect(formatCodeInput('IC-7K3M-Q9XW-2HDA-EXTRA')).toBe('IC-7K3M-Q9XW-2HDA')
    expect(formatCodeInput('cert-abc-123')).toBe('CERT-ABC-123')
    expect(formatCodeInput('')).toBe('')
    expect(isCompleteCode('IC-7K3M-Q9XW-2HDA')).toBe(true)
    expect(isCompleteCode('IC-7K3M-Q9XW')).toBe(false)
    expect(isCompleteCode('CERT-ABC')).toBe(true)
  })

  it('o QR abre /validar/:codigo e mostra "Certificado válido" com o que foi impresso', async () => {
    mocks.get.mockResolvedValue(VALID)
    renderAt('/validar/IC-7K3M-Q9XW-2HDA')
    expect(await screen.findByRole('heading', { name: 'Certificado válido' })).toBeInTheDocument()
    expect(mocks.get).toHaveBeenCalledWith('/api/public/certificates/IC-7K3M-Q9XW-2HDA', { auth: false })
    expect(screen.getByText('Ana Souza')).toBeInTheDocument()
    expect(screen.getByText('1.200 horas')).toBeInTheDocument()
    expect(screen.getByText('27/11/2026')).toBeInTheDocument()
    expect(screen.getByLabelText('Código do certificado')).toHaveValue('IC-7K3M-Q9XW-2HDA')
    expect(document.title).toBe('Validar certificado · Escola Aurora')
  })

  it('cancelado aparece em vermelho, sem o nome do aluno', async () => {
    mocks.get.mockResolvedValue({ ...VALID, valido: false, situacao: 'Cancelado' })
    renderAt('/validar/IC-7K3M-Q9XW-2HDA')
    expect(await screen.findByRole('heading', { name: 'Certificado cancelado' })).toBeInTheDocument()
    expect(screen.queryByText('Ana Souza')).not.toBeInTheDocument()
    expect(screen.getByText('Informática')).toBeInTheDocument()
  })

  it('código digitado: Conferir só habilita com o código completo e leva para /validar/:codigo; 404 é "não encontrado"', async () => {
    mocks.get.mockRejectedValue(httpError(404, 'Certificado não encontrado.'))
    const user = userEvent.setup()
    renderAt('/validar')
    const button = screen.getByRole('button', { name: 'Conferir' })
    expect(button).toBeDisabled()
    await user.type(screen.getByLabelText('Código do certificado'), 'ic0000aaaa')
    expect(button).toBeDisabled()
    await user.type(screen.getByLabelText('Código do certificado'), 'bbbb')
    expect(screen.getByLabelText('Código do certificado')).toHaveValue('IC-0000-AAAA-BBBB')
    await user.click(button)
    expect(await screen.findByRole('heading', { name: 'Certificado não encontrado' })).toBeInTheDocument()
    expect(mocks.get).toHaveBeenCalledWith('/api/public/certificates/IC-0000-AAAA-BBBB', { auth: false })
    // Conferir de novo o mesmo código consulta outra vez.
    await user.click(screen.getByRole('button', { name: 'Conferir' }))
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
  })

  it('erro de rede ou limite de consultas não diz que o certificado é falso', async () => {
    mocks.get.mockRejectedValue(httpError(429, 'Muitas consultas. Tente de novo em 1 minuto.'))
    renderAt('/validar/IC-7K3M-Q9XW-2HDA')
    expect(await screen.findByRole('heading', { name: 'Não foi possível conferir' })).toBeInTheDocument()
    expect(screen.getByText('Muitas consultas. Tente de novo em 1 minuto.')).toBeInTheDocument()
  })

  it('formato antigo e cadastro encerrado', () => {
    const old = resultView({ kind: 'ok', data: { ...VALID, formatoAntigo: true, cargaHoraria: null, nome: null, nomeDisponivel: false } })
    expect(old.title).toBe('Certificado válido')
    expect(old.text).toMatch(/formato antigo/)
    expect(old.pairs.find(([label]) => label === 'Nome')[1]).toMatch(/Não disponível/)
    expect(old.pairs.find(([label]) => label === 'Carga horária')).toBeUndefined()
  })
})
