// Aviso ao responsável (fase 3, B19 / P5-S8, FUN-11).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChamadaGuardianBand, GuardianContactsHistory, GuardianNoticeDialog, GuardianNoticePanel, guardianNotePrintOptions, noticeLinks, shiftIsoDay } from './GuardianNoticePanel'
import { printDocumentHtml } from '../../lib/printDocument'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), copyText: vi.fn(), success: vi.fn(), error: vi.fn(), auth: null }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../../lib/clipboard', () => ({ copyText: mocks.copyText }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => ({ success: mocks.success, error: mocks.error }) }))

const TEXTO = 'Olá, Maria Souza.\nAqui é Prof. Ana, da Escola Modelo.\nInformamos que Ana Souza, da turma 1A, faltou no dia 02/03/2026: 1ª aula (Redes).'

function notice(extra = {}) {
  return {
    aluno: { email: 'ana@resp.local', nomeExibido: 'Ana Souza', maiorDeIdade: false, idade: 14, situacao: 'Ativo' },
    turma: { courseId: 'curso_resp', studentClass: '1A', curso: 'Informática' },
    responsavel: { nome: 'Maria Souza', parentesco: 'Mãe', telefone: '(11) 98888-1100', email: 'maria@familia.local', temContato: true },
    motivo: 'faltas',
    motivoTexto: 'Faltas',
    periodo: { de: '2026-03-02', ate: '2026-03-02' },
    faltas: [{ data: '2026-03-02', aulas: [{ ordem: 1, disciplina: 'Redes' }] }],
    texto: TEXTO,
    assunto: 'Faltas de Ana Souza',
    linksExternos: true,
    links: {
      whatsapp: `https://wa.me/5511988881100?text=${encodeURIComponent(TEXTO)}`,
      email: `mailto:maria@familia.local?subject=x&body=${encodeURIComponent(TEXTO)}`,
      telefone: 'tel:+5511988881100',
    },
    avisos: [],
    ultimoContatoNoPeriodo: null,
    identidade: { displayName: 'IClass Escola', schoolName: 'Escola Modelo', institution: { tradeName: 'Escola Modelo' } },
    fuso: 'America/Sao_Paulo',
    ...extra,
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.auth = null
})

describe('GuardianNoticePanel', () => {
  it('[UC-RESPONSAVEL-001] Copiar usa lib/clipboard; quando o navegador não deixa, abre o ManualCopyModal com a mensagem inteira', async () => {
    mocks.copyText.mockResolvedValueOnce('copied').mockResolvedValueOnce('manual')
    render(<GuardianNoticePanel notice={notice()} />)
    const field = screen.getByLabelText('Mensagem (confira e edite antes de mandar)')
    expect(field.value).toBe(TEXTO)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copiar' })) })
    expect(mocks.copyText).toHaveBeenCalledWith(TEXTO)
    expect(mocks.success).toHaveBeenCalledWith('Mensagem copiada')
    fireEvent.change(field, { target: { value: `${TEXTO}\nObrigado.` } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copiar' })) })
    expect(mocks.copyText).toHaveBeenLastCalledWith(`${TEXTO}\nObrigado.`)
    expect(await screen.findByText('Selecione e copie (Ctrl+C)')).toBeInTheDocument()
    const manual = document.getElementById('manual-copy-text')
    expect(manual.tagName).toBe('TEXTAREA')
    expect(manual.value).toBe(`${TEXTO}\nObrigado.`)
  })

  it('[UC-RESPONSAVEL-001] WhatsApp e e-mail só aparecem com a configuração ligada, e levam o texto editado', () => {
    const { unmount } = render(<GuardianNoticePanel notice={notice()} />)
    fireEvent.change(screen.getByLabelText('Mensagem (confira e edite antes de mandar)'), { target: { value: 'Texto novo & curto' } })
    const whatsapp = screen.getByRole('link', { name: /Abrir no WhatsApp/ })
    expect(whatsapp.getAttribute('href')).toBe(`https://wa.me/5511988881100?text=${encodeURIComponent('Texto novo & curto')}`)
    expect(whatsapp.getAttribute('rel')).toContain('noopener')
    expect(screen.getByRole('link', { name: /Abrir no e-mail/ }).getAttribute('href')).toBe(`mailto:maria@familia.local?subject=${encodeURIComponent('Faltas de Ana Souza')}&body=${encodeURIComponent('Texto novo & curto')}`)
    expect(screen.getByRole('link', { name: /Ligar/ }).getAttribute('href')).toBe('tel:+5511988881100')
    unmount()

    render(<GuardianNoticePanel notice={notice({ linksExternos: false, links: {} })} />)
    expect(screen.queryByRole('link', { name: /Abrir no WhatsApp/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Abrir no e-mail/ })).not.toBeInTheDocument()
    expect(screen.getByText(/Os botões do WhatsApp e do e-mail estão desligados em Sistema/)).toBeInTheDocument()
    expect(noticeLinks({ links: {} }, 'x')).toEqual({})
  })

  it('[UC-RESPONSAVEL-001] o texto editado vai para o bilhete escapado, com o cabeçalho da escola e o canhoto', () => {
    const written = []
    const win = { document: { write: (value) => written.push(value), open: vi.fn(), close: vi.fn(), readyState: 'loading' }, addEventListener: vi.fn(), print: vi.fn(), focus: vi.fn(), closed: false }
    const open = vi.spyOn(window, 'open').mockReturnValue(win)
    try {
      render(<GuardianNoticePanel notice={notice()} />)
      fireEvent.change(screen.getByLabelText('Mensagem (confira e edite antes de mandar)'), { target: { value: 'Oi <b>Maria</b> & família' } })
      fireEvent.click(screen.getByRole('button', { name: 'Imprimir bilhete' }))
      expect(open).toHaveBeenCalledTimes(1)
      const htmlText = written.join('')
      expect(htmlText).toContain('Oi &lt;b&gt;Maria&lt;/b&gt; &amp; família')
      expect(htmlText).not.toContain('<b>Maria</b>')
      const doc = new DOMParser().parseFromString(htmlText, 'text/html')
      expect(doc.querySelector('.nome-escola').textContent).toBe('Escola Modelo')
      expect(doc.querySelector('.canhoto').textContent).toMatch(/Recebi o bilhete sobre faltas de Ana Souza, turma 1A\./)
      expect(doc.querySelector('.rodape').textContent).toMatch(/Gerado por IClass Escola em/)
    } finally {
      open.mockRestore()
    }
    // Nome de aluno com HTML também sai escapado no canhoto.
    const page = printDocumentHtml(guardianNotePrintOptions(notice({ aluno: { nomeExibido: '<img src=x>' } }), 'x'))
    expect(page).not.toContain('<img src=x>')
    expect(page).toContain('&lt;img src=x&gt;')
  })

  it('[UC-RESPONSAVEL-002] maior de idade: faixa de aviso e a marca "o aluno autorizou" antes de registrar', async () => {
    const onRecorded = vi.fn()
    mocks.post.mockResolvedValue({ success: true, contato: { id: 'gc_1_abcdef', registradoEm: Date.UTC(2026, 2, 2, 15), canal: 'whatsapp', canalTexto: 'WhatsApp', motivo: 'faltas' } })
    render(<GuardianNoticePanel notice={notice({ aluno: { email: 'bruno@resp.local', nomeExibido: 'Bruno', maiorDeIdade: true, idade: 26 }, avisos: ['maior_de_idade'] })} onRecorded={onRecorded} />)
    expect(screen.getByText(/Aluno maior de idade \(26 anos\)\. Fale com o responsável só se o aluno autorizar\./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: /Abrir no WhatsApp/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como avisado' }))
    expect(screen.getByLabelText('Como avisou').value).toBe('whatsapp')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Registrar contato' })) })
    expect(mocks.post).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('Marque que o aluno autorizou o contato.')
    fireEvent.click(screen.getByLabelText('O aluno autorizou o contato com o responsável'))
    fireEvent.change(screen.getByLabelText('Observação (opcional)'), { target: { value: 'Respondeu na hora.' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Registrar contato' })) })
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/guardian-contacts', {
      courseId: 'curso_resp', studentClass: '1A', email: 'bruno@resp.local', motivo: 'faltas', canal: 'whatsapp',
      de: '2026-03-02', ate: '2026-03-02', observacao: 'Respondeu na hora.', autorizadoPeloAluno: true,
    })
    expect(onRecorded).toHaveBeenCalledWith(expect.objectContaining({ id: 'gc_1_abcdef' }))
    expect(screen.getByText(/Avisado por WhatsApp/)).toBeInTheDocument()
  })

  it('[UC-RESPONSAVEL-003] conta só de consulta: "Marcar como avisado" desligado; sem contato do responsável, o aviso pede o bilhete', () => {
    render(<GuardianNoticePanel readOnly notice={notice({ responsavel: { nome: '', temContato: false }, links: {}, avisos: ['sem_contato', 'sem_data_nascimento'] })} />)
    expect(screen.getByRole('button', { name: 'Marcar como avisado' })).toBeDisabled()
    expect(screen.getByText('Sua conta é só de consulta: não registra contato.')).toBeInTheDocument()
    expect(screen.getByText(/não tem telefone nem e-mail válido do responsável/)).toBeInTheDocument()
    expect(screen.getByText(/Sem data de nascimento no cadastro/)).toBeInTheDocument()
  })
})

describe('Diálogo da ficha e faixa da Chamada', () => {
  it('[UC-RESPONSAVEL-001] a ficha pede o aviso da turma escolhida com o motivo e o período', async () => {
    mocks.get.mockResolvedValue({ success: true, aviso: notice() })
    render(<GuardianNoticeDialog open email="ana@resp.local" studentName="Ana Souza" classes={[{ courseId: 'curso_resp', studentClass: '1A', label: '1A · Informática' }]} />)
    expect(await screen.findByLabelText('Mensagem (confira e edite antes de mandar)')).toBeInTheDocument()
    const url = mocks.get.mock.calls.at(-1)[0]
    expect(url).toMatch(/^\/api\/admin\/guardian-notices\/student\?/)
    const params = new URLSearchParams(url.split('?')[1])
    expect(params.get('courseId')).toBe('curso_resp')
    expect(params.get('studentClass')).toBe('1A')
    expect(params.get('email')).toBe('ana@resp.local')
    expect(params.get('motivo')).toBe('faltas')
    expect(params.get('de')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'reuniao' } })
    fireEvent.change(screen.getByLabelText('Data da reunião'), { target: { value: '2026-04-10' } })
    await waitFor(() => expect(new URLSearchParams(mocks.get.mock.calls.at(-1)[0].split('?')[1]).get('reuniaoData')).toBe('2026-04-10'))
  })

  it('[UC-RESPONSAVEL-001] a faixa conta quem faltou e os menores; some sem falta ou com resposta vazia', async () => {
    mocks.get.mockResolvedValueOnce({ success: true, avisos: [notice(), notice({ aluno: { email: 'bruno@resp.local', nomeExibido: 'Bruno', maiorDeIdade: true } })] })
    const { unmount } = render(<ChamadaGuardianBand courseId="curso_resp" studentClass="1A" date="2026-03-02" />)
    expect(await screen.findByText(/Neste dia faltaram 2 alunos \(1 menor de idade\)\./)).toBeInTheDocument()
    expect(mocks.get.mock.calls[0][0]).toMatch(/guardian-notices\/class\?.*de=2026-03-02.*ate=2026-03-02.*somente=faltosos&maiores=1/)
    fireEvent.click(screen.getByRole('button', { name: 'Avisar responsáveis' }))
    expect(await screen.findByText('Bruno')).toBeInTheDocument()
    expect(screen.getByText('maior de idade')).toBeInTheDocument()
    unmount()

    mocks.get.mockResolvedValueOnce({})
    render(<ChamadaGuardianBand courseId="curso_resp" studentClass="1A" date="2026-03-02" />)
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
    expect(screen.queryByText(/Neste dia/)).not.toBeInTheDocument()
  })
})

describe('B19 ajuste 1: correção, avisado, cadastro e período', () => {
  const HISTORY = [
    { id: 'gc_1_aaaaaa', canal: 'whatsapp', canalTexto: 'WhatsApp', motivo: 'faltas', motivoTexto: 'Faltas', periodo: { de: '2026-03-02', ate: '2026-03-02' }, registradoEm: Date.UTC(2026, 2, 2, 15), registradoPorNome: 'Prof. Ana' },
  ]

  it('[UC-RESPONSAVEL-003] "Corrigir" no histórico grava um contato novo com corrige do anterior, no mesmo período', async () => {
    const onRecorded = vi.fn()
    mocks.get.mockResolvedValue({ success: true, contatos: HISTORY })
    mocks.post.mockResolvedValue({ success: true, contato: { id: 'gc_2_bbbbbb' } })
    render(<GuardianContactsHistory courseId="curso_resp" studentClass="1A" email="ana@resp.local" onRecorded={onRecorded} />)
    fireEvent.click(await screen.findByRole('button', { name: /Corrigir o registro de/ }))
    fireEvent.change(screen.getByLabelText('Como avisou (correção)'), { target: { value: 'telefone' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Registrar correção' })) })
    expect(mocks.post).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('Escreva o que estava errado no registro.')
    fireEvent.change(screen.getByLabelText('O que estava errado'), { target: { value: 'Foi por telefone, não WhatsApp.' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Registrar correção' })) })
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/guardian-contacts', {
      courseId: 'curso_resp', studentClass: '1A', email: 'ana@resp.local', motivo: 'faltas', canal: 'telefone',
      de: '2026-03-02', ate: '2026-03-02', observacao: 'Foi por telefone, não WhatsApp.', corrige: 'gc_1_aaaaaa',
    })
    expect(onRecorded).toHaveBeenCalledWith({ id: 'gc_2_bbbbbb' })
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
  })

  it('[UC-RESPONSAVEL-003] a correção aparece ligada ao registro de antes; conta só de consulta não tem "Corrigir"; maior de idade pede a marca', async () => {
    mocks.get.mockResolvedValue({ success: true, contatos: [...HISTORY, { id: 'gc_2_bbbbbb', canal: 'telefone', canalTexto: 'Telefone', motivo: 'faltas', motivoTexto: 'Faltas', corrige: 'gc_1_aaaaaa', autorizadoPeloAluno: true, periodo: { de: '2026-03-02', ate: '2026-03-02' }, registradoEm: Date.UTC(2026, 2, 3, 15) }] })
    const { unmount } = render(<GuardianContactsHistory readOnly courseId="curso_resp" studentClass="1A" email="ana@resp.local" />)
    expect(await screen.findByText(/corrige o registro de 02\/03\/2026/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Corrigir/ })).not.toBeInTheDocument()
    const items = screen.getAllByRole('listitem')
    expect(items[0].textContent).toMatch(/^Telefone/)
    // O registro de antes diz que foi corrigido (deixa de valer, D4).
    expect(items[1].textContent).toMatch(/corrigido em 03\/03\/2026/)
    expect(items[0].textContent).not.toMatch(/corrigido em/)
    unmount()

    const err = Object.assign(new Error('Marque que o aluno autorizou o contato.'), { status: 400, data: { code: 'consent_required' } })
    mocks.post.mockRejectedValueOnce(err).mockResolvedValueOnce({ success: true, contato: { id: 'gc_3_cccccc' } })
    mocks.get.mockResolvedValue({ success: true, contatos: HISTORY })
    render(<GuardianContactsHistory courseId="curso_resp" studentClass="1A" email="bruno@resp.local" />)
    fireEvent.click(await screen.findByRole('button', { name: /Corrigir o registro de/ }))
    expect(screen.queryByLabelText('O aluno autorizou o contato com o responsável')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('O que estava errado'), { target: { value: 'Canal errado.' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Registrar correção' })) })
    expect(screen.getByRole('alert').textContent).toBe('Marque que o aluno autorizou o contato.')
    fireEvent.click(screen.getByLabelText('O aluno autorizou o contato com o responsável'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Registrar correção' })) })
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/guardian-contacts', expect.objectContaining({ corrige: 'gc_1_aaaaaa', autorizadoPeloAluno: true }))
  })

  it('[UC-RESPONSAVEL-001] sem contato do responsável: "Completar o cadastro" leva ao Diretório só para quem altera cadastro', () => {
    const semContato = notice({ aluno: { email: 'carla@resp.local', studentId: 'alu_00000000000000c3', nomeExibido: 'Carla' }, responsavel: { nome: '', temContato: false }, links: {}, avisos: ['sem_contato'] })
    const { unmount } = render(<GuardianNoticePanel notice={semContato} />)
    expect(screen.queryByRole('link', { name: 'Completar o cadastro' })).not.toBeInTheDocument()
    unmount()
    mocks.auth = { email: 'prof@resp.local', role: 'professor', readOnly: false, effectivePermissions: ['page.students', 'students.edit'] }
    const second = render(<GuardianNoticePanel notice={semContato} />)
    expect(screen.getByRole('link', { name: 'Completar o cadastro' }).getAttribute('href')).toBe('/diretorio/alu_00000000000000c3')
    second.unmount()
    mocks.auth = { email: 'coord@resp.local', role: 'coordenacao', readOnly: true, effectivePermissions: ['page.students', 'students.edit'] }
    render(<GuardianNoticePanel notice={semContato} />)
    expect(screen.queryByRole('link', { name: 'Completar o cadastro' })).not.toBeInTheDocument()
  })

  it('[UC-RESPONSAVEL-003] a faixa passa à Chamada quem já foi avisado das faltas do dia', async () => {
    const onNotified = vi.fn()
    mocks.get.mockResolvedValueOnce({ success: true, avisos: [notice({ ultimoContatoNoPeriodo: { id: 'gc_1', canal: 'telefone', canalTexto: 'Telefone', motivo: 'faltas' } }), notice({ aluno: { email: 'bruno@resp.local', nomeExibido: 'Bruno' } })] })
    render(<ChamadaGuardianBand courseId="curso_resp" studentClass="1A" date="2026-03-02" onNotified={onNotified} />)
    expect(await screen.findByText(/1 já avisado\./)).toBeInTheDocument()
    expect(onNotified).toHaveBeenLastCalledWith({ 'ana@resp.local': expect.objectContaining({ canalTexto: 'Telefone' }) })
  })

  it('[UC-RESPONSAVEL-001] o período padrão da ficha são os 30 dias até hoje no fuso da escola (o dia vem do servidor)', async () => {
    expect(shiftIsoDay('2026-03-01', -30)).toBe('2026-01-30')
    expect(shiftIsoDay('2026-11-30', 0)).toBe('2026-11-30')
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/settings/public') ? { today: '2026-11-30' } : { success: true, aviso: notice() }))
    render(<GuardianNoticeDialog open email="ana@resp.local" classes={[{ courseId: 'curso_resp', studentClass: '1A' }]} />)
    expect(await screen.findByLabelText('Mensagem (confira e edite antes de mandar)')).toBeInTheDocument()
    const noticeCalls = mocks.get.mock.calls.map(([url]) => url).filter((url) => url.startsWith('/api/admin/guardian-notices/student'))
    expect(noticeCalls).toHaveLength(1)
    const params = new URLSearchParams(noticeCalls[0].split('?')[1])
    expect(params.get('ate')).toBe('2026-11-30')
    expect(params.get('de')).toBe('2026-10-31')
  })
})
