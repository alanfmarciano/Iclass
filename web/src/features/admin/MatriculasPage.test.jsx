import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MatriculasPage from './MatriculasPage'

// Matrículas: o pedido que a mesclagem de cadastros cancelou (C22 / P4-S4, cancelReason)
// não aparece como "Cancelada pelo aluno"; o motivo aparece. O cancelado pelo aluno fica
// como sempre.
const REQUESTS = [
  { id: 'enr-1', studentName: 'Ana Souza', studentEmail: 'ana@x.local', courseId: 'c1', courseName: 'Curso', requestedClassName: '1A', status: 'cancelled', cancelReason: 'Cancelada na mesclagem de cadastros: o cadastro que ficou já está matriculado neste curso ou já tinha um pedido para ele.', createdAt: 1 },
  { id: 'enr-2', studentName: 'Bruno Alves', studentEmail: 'bruno@x.local', courseId: 'c1', courseName: 'Curso', requestedClassName: '1A', status: 'cancelled', createdAt: 2 },
]
vi.mock('../../lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))
vi.mock('../../hooks/useAdminWorkspace', () => ({ useAdminWorkspace: () => ({ courseId: 'c1', courseName: 'Curso', className: '1A' }) }))
vi.mock('../../hooks/useApi', () => ({
  useApi: (path) => ({ data: String(path).startsWith('/api/admin/enrollment-requests') ? { requests: REQUESTS, pendingCount: 0 } : [], loading: false, error: null, refetch: vi.fn() }),
}))
afterEach(cleanup)

describe('[UC-IDENT-004] Matrículas: pedido cancelado na mesclagem de cadastros', () => {
  it('mostra "Cancelada" com o motivo, e o cancelado pelo aluno continua "Cancelada pelo aluno"', async () => {
    render(<MatriculasPage />)
    await userEvent.selectOptions(screen.getByLabelText('Filtrar situação'), 'cancelled')
    expect(screen.getByText(/Motivo: Cancelada na mesclagem de cadastros/)).toBeTruthy()
    expect(screen.getAllByText('Cancelada pelo aluno')).toHaveLength(1)
    expect(screen.getByText('Cancelada')).toBeTruthy()
  })
})
