import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Frequência do aluno (fase 3, B18 / P4-S13; FUN-17). Antes não havia página: o Início só
// mostrava a porcentagem geral.
const mocks = vi.hoisted(() => ({ data: null, error: null, urls: [], student: { email: 'ana@x.local', studentClass: '1DES', courseId: 'DES' } }))
vi.mock('./useStudent', () => ({ useStudent: () => mocks.student }))
vi.mock('../../hooks/useApi', () => ({
  useApi: (url) => {
    mocks.urls.push(url)
    return { data: url ? mocks.data : null, loading: false, error: url ? mocks.error : null, refetch: vi.fn() }
  },
}))

import FrequenciaPage, { AUTOMATIC_NOTE, automaticSummary, dayLabel, remainingText } from './FrequenciaPage'

const DATA = {
  frequencia: 72,
  limite: 75,
  limiteOrigem: 'criterios',
  abaixoDoLimite: true,
  aulas: 25,
  presencas: 18,
  faltasTotal: 7,
  justificadas: 2,
  faltasPermitidasRestantes: 3,
  porDisciplina: [
    { id: 'LOG', nome: 'Lógica', aulas: 15, presencas: 12, faltas: 3, justificadas: 1, frequencia: 80, aulasPrevistas: 40, faltasPermitidasRestantes: 4 },
    { id: 'RED', nome: 'Redes', aulas: 10, presencas: 6, faltas: 4, justificadas: 1, frequencia: 60, aulasPrevistas: 20, faltasPermitidasRestantes: 0 },
    { id: 'BDD', nome: 'Banco de dados', aulas: 0, presencas: 0, faltas: 0, justificadas: 0, frequencia: null, aulasPrevistas: null, faltasPermitidasRestantes: null },
  ],
  faltas: [
    { date: '2026-03-12', aulas: [{ ordem: 2, disciplinaId: 'RED', disciplina: 'Redes', status: 'falta', contaComoFalta: true }], justificativa: null },
    { date: '2026-03-10', aulas: [{ ordem: 1, disciplinaId: 'LOG', disciplina: 'Lógica', status: 'justificada', contaComoFalta: false }], justificativa: { tipo: 'atestado', tipoRotulo: 'Atestado', abonado: true } },
    { date: '2026-03-05', aulas: [{ ordem: 1, disciplinaId: 'RED', disciplina: 'Redes', status: 'justificada', contaComoFalta: true }], justificativa: { tipo: 'responsavel', tipoRotulo: 'Justificativa do responsável', abonado: false } },
  ],
}

afterEach(() => {
  cleanup()
  mocks.data = null
  mocks.error = null
  mocks.urls = []
  mocks.student = { email: 'ana@x.local', studentClass: '1DES', courseId: 'DES' }
})

describe('[UC-CONTA-004] Frequência do aluno', () => {
  it('mostra a geral com o limite, cada disciplina com as faltas que ainda pode ter e os dias com falta', () => {
    mocks.data = DATA
    render(<MemoryRouter><FrequenciaPage /></MemoryRouter>)
    expect(mocks.urls).toContain('/api/student/attendance?courseId=DES&studentClass=1DES')
    expect(screen.getByText('72%')).toBeInTheDocument()
    expect(screen.getByText('Abaixo do mínimo de 75%')).toBeInTheDocument()
    expect(screen.getByText('Pode faltar mais 3 aulas no período letivo.')).toBeInTheDocument()
    const logica = screen.getByRole('heading', { name: 'Lógica' }).closest('li')
    expect(within(logica).getByText('80%')).toBeInTheDocument()
    expect(within(logica).getByText('Pode faltar mais 4 aulas')).toBeInTheDocument()
    expect(logica).toHaveTextContent('12 presenças e 3 faltas em 15 aulas · 1 abonada · 40 aulas previstas')
    const redes = screen.getByRole('heading', { name: 'Redes' }).closest('li')
    expect(within(redes).getByText('Não pode faltar mais')).toBeInTheDocument()
    const banco = screen.getByRole('heading', { name: 'Banco de dados' }).closest('li')
    expect(banco).toHaveTextContent('Nenhuma aula lançada ainda')
    expect(screen.getByText('2ª aula · Redes: falta')).toBeInTheDocument()
    expect(screen.getByText('1ª aula · Lógica: abonada')).toBeInTheDocument()
    expect(screen.getByText('1ª aula · Redes: justificada (conta como falta)')).toBeInTheDocument()
    expect(screen.getByText('Atestado · abonada')).toBeInTheDocument()
    expect(screen.getByText('Justificativa do responsável')).toBeInTheDocument()
    // O "?" leva à ajuda do aluno (junção J3, leve do B18).
    expect(screen.getByRole('link', { name: 'Ajuda sobre esta tela' })).toHaveAttribute('href', '/ajuda/aluno#frequencia')
  })

  // Ajuste 1 do B18: a falta criada pela hora do acesso aparecia igual à da chamada.
  // Ajuste 2 do B18: o aviso dizia que as faltas "ainda esperam a chamada" mesmo de dias de
  // semanas atrás, que nunca tiveram chamada; agora diz só o que é fato (dia sem chamada).
  it('falta só pela hora do acesso: diz que o dia não teve chamada e que o professor pode corrigir', () => {
    mocks.data = {
      ...DATA,
      faltasAutomaticas: 2,
      faltas: [
        { date: '2026-03-13', automatica: true, aulas: [{ ordem: 1, disciplinaId: 'LOG', disciplina: 'Lógica', status: 'falta', contaComoFalta: true }, { ordem: 2, disciplinaId: 'RED', disciplina: 'Redes', status: 'falta', contaComoFalta: true }], justificativa: null },
        ...DATA.faltas.map((dia) => ({ ...dia, automatica: false })),
      ],
    }
    render(<MemoryRouter><FrequenciaPage /></MemoryRouter>)
    expect(screen.getByText('2 faltas foram marcadas pela hora do seu acesso, em dias sem chamada do professor.')).toBeInTheDocument()
    expect(screen.queryByText(/ainda esper/)).toBeNull()
    expect(AUTOMATIC_NOTE).not.toMatch(/ainda/)
    expect(screen.getAllByText('Pelo seu acesso')).toHaveLength(1)
    const dia = screen.getByText('1ª aula · Lógica: falta').closest('li').parentElement.closest('li')
    expect(dia).toHaveTextContent(AUTOMATIC_NOTE)
    expect(screen.getAllByText(AUTOMATIC_NOTE)).toHaveLength(1)
  })

  it('sem critérios, explica que o mínimo é o aviso da turma; sem faltas, diz isso', () => {
    mocks.data = { ...DATA, limite: 80, limiteOrigem: 'turma', abaixoDoLimite: false, frequencia: 90, faltas: [], faltasPermitidasRestantes: null }
    render(<MemoryRouter><FrequenciaPage /></MemoryRouter>)
    expect(screen.getByText('Mínimo: 80%')).toBeInTheDocument()
    expect(screen.getByText(/é o aviso da sua turma/)).toBeInTheDocument()
    expect(screen.getByText('Nenhuma falta no último ano.')).toBeInTheDocument()
    expect(screen.queryByText(/no período letivo/)).toBeNull()
  })

  it('sem turma escolhida não pede nada ao servidor; erro mostra "Tentar novamente"', () => {
    mocks.student = { email: 'ana@x.local', studentClass: '', courseId: '' }
    render(<MemoryRouter><FrequenciaPage /></MemoryRouter>)
    expect(mocks.urls.every((url) => url === null)).toBe(true)
    expect(screen.getByText('Escolha uma turma para ver a frequência.')).toBeInTheDocument()
    cleanup()
    mocks.student = { email: 'ana@x.local', studentClass: '1DES', courseId: 'DES' }
    mocks.error = new Error('Sem conexão')
    render(<MemoryRouter><FrequenciaPage /></MemoryRouter>)
    expect(screen.getByText('Sem conexão')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument()
  })

  it('formata o dia e o "pode faltar mais"', () => {
    expect(dayLabel('2026-03-10')).toMatch(/10\/03\/2026$/)
    expect(remainingText(1)).toBe('Pode faltar mais 1 aula')
    expect(remainingText(0)).toBe('Não pode faltar mais')
    expect(remainingText(null)).toBe('')
  })

  // Ajuste 2 do B18: o desenho pede texto de 14 px no celular; os selos saíam com 12 px.
  it('selos da página (mínimo, pelo seu acesso, justificativa) com 14 px, não 12 px', () => {
    mocks.data = {
      ...DATA,
      faltasAutomaticas: 1,
      faltas: [{ date: '2026-03-13', automatica: true, aulas: [{ ordem: 1, disciplinaId: 'LOG', disciplina: 'Lógica', status: 'falta', contaComoFalta: true }], justificativa: null }, ...DATA.faltas],
    }
    render(<MemoryRouter><FrequenciaPage /></MemoryRouter>)
    const selos = [screen.getByText(/^Abaixo do mínimo de|^Mínimo:/), screen.getByText('Pelo seu acesso'), screen.getByText('Atestado · abonada')]
    selos.forEach((selo) => {
      expect(selo.className).toMatch(/(^|\s)text-sm(\s|$)/)
      expect(selo.className).not.toMatch(/(^|\s)text-xs(\s|$)/)
    })
    expect(automaticSummary(1)).toBe('1 falta foi marcada pela hora do seu acesso, em dia sem chamada do professor.')
    expect(automaticSummary(0)).toBe('')
  })
})
