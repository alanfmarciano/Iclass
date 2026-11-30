// Comunicado aos responsáveis em lote, impresso (fase 3, B20 / P5-S9, FUN-11).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GuardianLetterDialog, letterQuery, monthOf, namesSummary } from './GuardianLetterDialog'
import { guardianLetterPrintOptions } from './guardianLetterPrint'
import { printDocumentHtml } from '../../lib/printDocument'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), success: vi.fn(), error: vi.fn(), print: vi.fn(() => true) }))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => ({ success: mocks.success, error: mocks.error }) }))
vi.mock('./guardianLetterPrint', async (importOriginal) => ({ ...(await importOriginal()), printGuardianLetters: mocks.print }))

function aviso(email, nome, extra = {}) {
  return {
    aluno: { email, nomeExibido: nome, maiorDeIdade: false, idade: 15 },
    turma: { courseId: 'curso1', studentClass: '1DES', curso: 'Informática' },
    responsavel: { nome: `Mãe de ${nome}`, parentesco: 'Mãe', telefone: '(11) 98888-1100', email: '', temContato: true },
    motivo: 'faltas',
    motivoTexto: 'Faltas',
    periodo: { de: '2026-10-01', ate: '2026-10-31' },
    faltas: [{ data: '2026-10-19', aulas: [{ ordem: 1 }, { ordem: 2 }] }],
    resumo: { faltasNoPeriodo: 2, aulasNoPeriodo: 10, frequenciaPct: 80 },
    texto: `Olá, Mãe de ${nome}.\nInformamos que ${nome} teve 2 faltas.`,
    avisos: [],
    ultimoContatoNoPeriodo: null,
    identidade: { displayName: 'IClass Escola', schoolName: 'Escola Modelo', institution: { tradeName: 'Escola Modelo' } },
    fuso: 'America/Sao_Paulo',
    ...extra,
  }
}

const ANA = aviso('ana@x.local', 'Ana Souza')
const BRUNO = aviso('bruno@x.local', 'Bruno Lima', { responsavel: { nome: '', parentesco: '', telefone: '', email: '', temContato: false }, avisos: ['sem_contato'] })
const CAIO = aviso('caio@x.local', 'Caio Prado', { aluno: { email: 'caio@x.local', nomeExibido: 'Caio Prado', maiorDeIdade: true, idade: 19 }, avisos: ['maior_de_idade'] })

function classResponse(avisos, extra = {}) {
  return { success: true, periodo: { de: '2026-10-01', ate: '2026-10-31' }, motivo: 'faltas', avisos, resumo: { alunos: avisos.length, maioresForaDaLista: 0, ...extra } }
}

const classCalls = () => mocks.get.mock.calls.map(([url]) => url).filter((url) => url.startsWith('/api/admin/guardian-notices/class'))
const lastParams = () => new URLSearchParams(classCalls().at(-1).split('?')[1])

function renderDialog(props = {}) {
  return render(<GuardianLetterDialog open onClose={() => {}} courseId="curso1" studentClass="1DES" courseName="Informática" initial={{ de: '2026-10-01', ate: '2026-10-31', motivo: 'faltas' }} {...props} />)
}

beforeEach(() => {
  mocks.get.mockImplementation(async (url) => {
    if (!url.startsWith('/api/admin/guardian-notices/class')) return {}
    const params = new URLSearchParams(url.split('?')[1])
    return params.get('maiores') === '1' ? classResponse([ANA, BRUNO, CAIO]) : classResponse([ANA, BRUNO], { maioresForaDaLista: 1 })
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('[UC-RESPONSAVEL-005] comunicado aos responsáveis (tela)', () => {
  it('prévia: período, motivo e filtros vão ao aviso da turma; diz quantas folhas, quantos sem contato e os maiores que ficaram de fora', async () => {
    renderDialog()
    expect(await screen.findByText('2 folhas, 1 sem contato do responsável')).toBeInTheDocument()
    const params = lastParams()
    expect(params.get('courseId')).toBe('curso1')
    expect(params.get('studentClass')).toBe('1DES')
    expect(params.get('motivo')).toBe('faltas')
    expect(params.get('de')).toBe('2026-10-01')
    expect(params.get('ate')).toBe('2026-10-31')
    expect(params.get('somente')).toBe('faltosos')
    expect(params.get('maiores')).toBe('0')
    expect(screen.getByText(/1 maior de idade ficou de fora/)).toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Alunos do comunicado' })
    expect(within(list).getByText('Ana Souza')).toBeInTheDocument()
    expect(within(list).getByText('sem contato')).toBeInTheDocument()
    expect(within(list).getByText(/2 faltas · frequência 80% · Mãe de Ana Souza/)).toBeInTheDocument()
    // Incluir os maiores: a prévia pede maiores=1 e avisa da autorização.
    fireEvent.click(screen.getByLabelText('Incluir maiores de idade'))
    expect(await screen.findByText('3 folhas, 1 sem contato do responsável')).toBeInTheDocument()
    expect(lastParams().get('maiores')).toBe('1')
    expect(screen.getByText(/1 aluno maior de idade está na lista/)).toBeInTheDocument()
    // "Só alunos com falta" desligado: a turma inteira.
    fireEvent.click(screen.getByLabelText(/Só alunos com falta no período/))
    await waitFor(() => expect(lastParams().get('somente')).toBe('todos'))
  })

  it('reunião: a turma inteira por padrão, com data, hora e local na consulta', async () => {
    renderDialog()
    await screen.findByText('2 folhas, 1 sem contato do responsável')
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'reuniao' } })
    fireEvent.change(screen.getByLabelText('Data da reunião'), { target: { value: '2026-11-10' } })
    fireEvent.change(screen.getByLabelText('Hora'), { target: { value: '19:00' } })
    fireEvent.change(screen.getByLabelText('Local'), { target: { value: 'Auditório' } })
    await waitFor(() => expect(lastParams().get('reuniaoLocal')).toBe('Auditório'))
    const params = lastParams()
    expect(params.get('motivo')).toBe('reuniao')
    expect(params.get('somente')).toBe('todos')
    expect(params.get('reuniaoData')).toBe('2026-11-10')
    expect(params.get('reuniaoHora')).toBe('19:00')
  })

  it('tirar um aluno da lista: imprime só os marcados, uma folha por aluno', async () => {
    renderDialog()
    await screen.findByText('2 folhas, 1 sem contato do responsável')
    fireEvent.click(screen.getByLabelText('Incluir Bruno Lima'))
    expect(screen.getByText('1 folha')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir (1 folha)' }))
    expect(mocks.print).toHaveBeenCalledTimes(1)
    expect(mocks.print.mock.calls[0][0].map((item) => item.aluno.email)).toEqual(['ana@x.local'])
    expect(screen.getByText(/Depois de entregar as folhas/)).toBeInTheDocument()
  })

  it('"Marcar como entregues" grava o lote com os marcados, o canal e o período; o maior de idade só com a marca de autorização', async () => {
    mocks.post.mockResolvedValue({
      success: true, registrados: 2, lote: 'gcl_1',
      contatos: [{ id: 'gc_1', studentEmail: 'ana@x.local', canal: 'impresso', canalTexto: 'Bilhete impresso', motivo: 'faltas', registradoEm: 1 }, { id: 'gc_2', studentEmail: 'bruno@x.local', canal: 'impresso', motivo: 'faltas', registradoEm: 1 }],
      ignorados: [{ email: 'caio@x.local', motivo: 'maior_de_idade' }],
    })
    renderDialog()
    await screen.findByText('2 folhas, 1 sem contato do responsável')
    fireEvent.click(screen.getByLabelText('Incluir maiores de idade'))
    await screen.findByText('3 folhas, 1 sem contato do responsável')
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir (3 folhas)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como entregues' }))
    expect(screen.getByText('Registrar a entrega para 3 alunos')).toBeInTheDocument()
    expect(screen.getByLabelText('Os alunos maiores de idade desta lista autorizaram o contato com o responsável')).not.toBeChecked()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Registrar a entrega' })) })
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/guardian-contacts/batch', {
      courseId: 'curso1', studentClass: '1DES', emails: ['ana@x.local', 'bruno@x.local', 'caio@x.local'], motivo: 'faltas', canal: 'impresso', de: '2026-10-01', ate: '2026-10-31', autorizados: [],
    })
    expect(await screen.findByText('2 entregas registradas.')).toBeInTheDocument()
    expect(screen.getByText('Caio Prado: ficou sem registro (maior de idade sem a autorização marcada).')).toBeInTheDocument()
    expect(screen.getAllByText('entregue')).toHaveLength(2)
    expect(mocks.success).toHaveBeenCalledWith('2 entregas registradas')

    // De novo, com a marca e pessoalmente: Ana e Bruno já têm a entrega e ficam de fora
    // (o histórico não repete); o maior vai em autorizados.
    expect(screen.getByText(/2 já têm contato registrado neste período/)).toBeInTheDocument()
    mocks.post.mockResolvedValue({ success: true, registrados: 1, contatos: [{ id: 'gc_3', studentEmail: 'caio@x.local', canal: 'pessoalmente', motivo: 'faltas', registradoEm: 2 }], ignorados: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como entregues' }))
    expect(screen.getByText('Registrar a entrega para 1 aluno')).toBeInTheDocument()
    expect(screen.getByText(/Ana Souza e Bruno Lima já têm contato registrado com este motivo neste período\. Ficam fora deste registro/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Como entregou'), { target: { value: 'pessoalmente' } })
    fireEvent.click(screen.getByLabelText('Os alunos maiores de idade desta lista autorizaram o contato com o responsável'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Registrar a entrega' })) })
    expect(mocks.post.mock.calls.at(-1)[1]).toMatchObject({ emails: ['caio@x.local'], canal: 'pessoalmente', autorizados: ['caio@x.local'] })
    expect(await screen.findByText('1 entrega registrada.')).toBeInTheDocument()
    expect(screen.getByText('2 alunos já tinham contato registrado neste período e ficaram fora deste registro.')).toBeInTheDocument()
  })

  it('todos da lista já com a entrega no período: avisa, não registra de novo sem pedir; "Registrar de novo" grava outra entrega para eles', async () => {
    const entregue = { id: 'gc_1', registradoEm: 1, canal: 'impresso', canalTexto: 'Bilhete impresso', motivo: 'faltas' }
    mocks.get.mockResolvedValue(classResponse([aviso('ana@x.local', 'Ana Souza', { ultimoContatoNoPeriodo: entregue }), aviso('davi@x.local', 'Davi Reis', { ultimoContatoNoPeriodo: { ...entregue, id: 'gc_2', canal: 'whatsapp' } })]))
    mocks.post.mockResolvedValue({ success: true, registrados: 2, contatos: [{ id: 'gc_5', studentEmail: 'ana@x.local', canal: 'impresso', motivo: 'faltas', registradoEm: 3 }, { id: 'gc_6', studentEmail: 'davi@x.local', canal: 'impresso', motivo: 'faltas', registradoEm: 3 }], ignorados: [] })
    renderDialog()
    expect(await screen.findByText(/2 já têm contato registrado neste período/)).toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Alunos do comunicado' })
    expect(within(list).getByText('entregue')).toBeInTheDocument()
    expect(within(list).getByText('avisado')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como entregues' }))
    expect(screen.getByText('Nenhum aluno para registrar')).toBeInTheDocument()
    expect(screen.getByText(/Todos os 2 alunos da lista já têm contato registrado com este motivo neste período \(Ana Souza e Davi Reis\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Registrar a entrega' })).toBeDisabled()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Registrar a entrega' })) })
    expect(mocks.post).not.toHaveBeenCalled()
    // Entregou outra vez: pede de propósito.
    fireEvent.click(screen.getByLabelText('Registrar de novo também para eles (entreguei outra vez)'))
    expect(screen.getByText('Registrar a entrega para 2 alunos')).toBeInTheDocument()
    expect(screen.getByText(/Cada um ganha outro registro no histórico\./)).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Registrar a entrega' })) })
    expect(mocks.post.mock.calls.at(-1)[1]).toMatchObject({ emails: ['ana@x.local', 'davi@x.local'], canal: 'impresso' })
    expect(await screen.findByText('2 entregas registradas.')).toBeInTheDocument()
    // Fechar o formulário e abrir de novo: a marca de repetir volta desligada.
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como entregues' }))
    expect(screen.getByLabelText('Registrar de novo também para eles (entreguei outra vez)')).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Registrar a entrega' })).toBeDisabled()
  })

  it('erro ao registrar aparece no formulário e nada é marcado; a Coordenação imprime, mas não registra', async () => {
    mocks.post.mockRejectedValue(new Error('Sem conexão com o servidor.'))
    renderDialog()
    await screen.findByText('2 folhas, 1 sem contato do responsável')
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como entregues' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Registrar a entrega' })) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Sem conexão com o servidor.')
    expect(screen.queryByText('entregue')).not.toBeInTheDocument()
    cleanup()
    renderDialog({ readOnly: true })
    await screen.findByText('2 folhas, 1 sem contato do responsável')
    expect(screen.queryByRole('button', { name: 'Marcar como entregues' })).not.toBeInTheDocument()
    expect(screen.getByText('Sua conta é só de consulta: imprime, mas não registra a entrega.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Imprimir (2 folhas)' })).toBeEnabled()
  })

  it('do relatório: o mínimo de faltas e o grupo vão na consulta; sem aluno, a lista diz por quê e não imprime', async () => {
    mocks.get.mockResolvedValue(classResponse([]))
    renderDialog({ minFaltas: 3, groupId: 'grp_1', groupName: 'Laboratório A' })
    expect(await screen.findByText('Nenhum aluno com falta no período.')).toBeInTheDocument()
    expect(lastParams().get('minFaltas')).toBe('3')
    expect(lastParams().get('groupId')).toBe('grp_1')
    expect(screen.getByText(/grupo Laboratório A/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Imprimir (0 folhas)' })).toBeDisabled()
  })

  it('namesSummary: até 3 nomes e "mais N"', () => {
    expect(namesSummary([])).toBe('')
    expect(namesSummary(['Ana'])).toBe('Ana')
    expect(namesSummary(['Ana', 'Bruno'])).toBe('Ana e Bruno')
    expect(namesSummary(['Ana', 'Bruno', 'Caio'])).toBe('Ana, Bruno e Caio')
    expect(namesSummary(['Ana', 'Bruno', 'Caio', 'Davi', 'Eva'])).toBe('Ana, Bruno, Caio e mais 2')
  })

  it('letterQuery e monthOf', () => {
    expect(monthOf('2026-02-14')).toEqual({ de: '2026-02-01', ate: '2026-02-28' })
    expect(monthOf('x')).toEqual({ de: '', ate: '' })
    const form = { motivo: 'faltas', de: '2026-10-01', ate: '2026-10-31', soFaltosos: false, maiores: false }
    expect(new URLSearchParams(letterQuery({ courseId: 'c', studentClass: 't', form, minFaltas: 3 })).get('minFaltas')).toBe(null)
  })
})

describe('[UC-RESPONSAVEL-005] comunicado impresso (printDocument)', () => {
  it('uma folha por aluno, com o cabeçalho da escola, o texto escapado e o canhoto destacável', () => {
    const hostil = aviso('eva@x.local', '<img src=x onerror=alert(1)>', { texto: 'Olá.\n<script>alert(1)</script>' })
    const out = printDocumentHtml(guardianLetterPrintOptions([ANA, hostil, BRUNO]))
    expect(out.match(/<article class="folha/g)).toHaveLength(3)
    expect(out.match(/<article class="folha nova-folha"/g)).toHaveLength(2)
    expect(out.match(/class="canhoto"/g)).toHaveLength(3)
    expect(out).toContain('Comunicado aos responsáveis')
    expect(out).toContain('Escola Modelo')
    expect(out).toContain('Recebi o comunicado sobre faltas de <b>Ana Souza</b>, turma 1DES (01/10/2026 a 31/10/2026).')
    expect(out).toContain('Recorte aqui e devolva à escola')
    expect(out).toContain('Assinatura do responsável')
    expect(out).toContain('Mãe de Ana Souza (Mãe)')
    expect(out).toContain('<th>Responsável</th><td>Não informado no cadastro</td>')
    expect(out).not.toContain('<script>alert(1)</script>')
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(out).not.toContain('<img src=x')
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(out).not.toContain('Gerado pelo IClass')
    expect(out).toContain('Gerado por IClass Escola em')
  })

  it('convite para a reunião: canhoto do convite, sem a linha do período', () => {
    const reuniao = aviso('ana@x.local', 'Ana Souza', { motivo: 'reuniao', motivoTexto: 'Reunião de pais e responsáveis' })
    const out = printDocumentHtml(guardianLetterPrintOptions([reuniao]))
    expect(out).toContain('Recebi o convite para a reunião de pais e responsáveis de <b>Ana Souza</b>, turma 1DES.')
    expect(out).not.toContain('<th>Período</th>')
  })
})
