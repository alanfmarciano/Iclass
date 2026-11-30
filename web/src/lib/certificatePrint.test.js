import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_CERT_TEXT, DEFAULT_CERT_TEXT_WITHOUT_HOURS, VALIDATION_HINT,
  certificatesByOrientation, certificatesHtml, effectiveCertificateText,
  formatDateLong, printCertificates, qrSvgFromRows, renderCertificateText, sampleCertificateDocument,
  templateVariables, templateWarnings, typedAddress,
} from './certificatePrint'

const ATTACK = '<img src=x onerror="alert(1)">'

function parse(markup) {
  return new DOMParser().parseFromString(markup, 'text/html')
}

// Documento como o servidor manda (certificateDocument do B16).
function documento(overrides = {}) {
  return {
    certificado: {
      id: 'c1', codigo: 'IC-7K3M-Q9XW-2HDA', situacao: 'Emitido', nome: 'Ana Souza', curso: 'Informática',
      turma: '1A', cargaHoraria: 800, dataInicio: '2026-02-02', dataConclusao: '2026-11-27', emitidoEm: '2026-11-30',
      escola: 'Escola Modelo', cidade: 'Recife/PE', ...overrides.certificado,
    },
    modelo: {
      titulo: 'Certificado', orientacao: 'paisagem', texto: 'Certificamos que Ana Souza concluiu o curso Informática.',
      rodape: 'Autorização 123/2020', logoUrl: '/logo.png', assinaturaUrl: '/assinatura.png', responsavel: 'Carla Dias',
      cargoResponsavel: 'Diretora', ...overrides.modelo,
    },
    validacao: { codigo: 'IC-7K3M-Q9XW-2HDA', url: 'http://192.168.0.10:3000/validar/IC-7K3M-Q9XW-2HDA', nomeUrl: null, texto: VALIDATION_HINT, ...overrides.validacao },
    qr: { version: 1, size: 3, rows: ['101', '010', '111'] },
  }
}

// Fase 3, B17 (P4-S12, FUN-07): documento do certificado montado no navegador a partir do
// que o servidor guardou na emissão.
describe('[UC-CERT-006] certificado impresso: texto, escape, QR e "ou digite" só com o nome fixo', () => {
  it('monta o texto como o servidor: datas DD/MM/AAAA, milhar na carga horária e variável desconhecida como foi escrita', () => {
    const out = renderCertificateText('{nome} fez {curso} ({cargaHoraria} h) de {dataInicio} a {dataConclusao}, turma {turma}. {nomee}', {
      nome: 'Ana', curso: 'Técnico', cargaHoraria: 1200, dataInicio: '2026-02-02', dataConclusao: '2026-11-27', turma: '',
    })
    expect(out).toBe('Ana fez Técnico (1.200 h) de 02/02/2026 a 27/11/2026, turma . {nomee}')
    expect(templateVariables('{nome} {curso} {nomee}')).toEqual({ known: ['nome', 'curso'], unknown: ['nomee'] })
  })

  it('sem texto próprio usa o padrão, e sem carga horária o padrão que não fala dela', () => {
    expect(effectiveCertificateText('', 800)).toBe(DEFAULT_CERT_TEXT)
    expect(effectiveCertificateText('  ', null)).toBe(DEFAULT_CERT_TEXT_WITHOUT_HOURS)
    expect(effectiveCertificateText('Meu texto {nome}', null)).toBe('Meu texto {nome}')
  })

  it('avisa variável desconhecida e variável que sai em branco por falta do dado da escola', () => {
    const avisos = templateWarnings('Em {cidade}, {nome} {nomee}', { nome: 'Ana', cidade: '' })
    expect(avisos).toHaveLength(2)
    expect(avisos[0]).toMatch(/\{nomee\} não é uma variável/)
    expect(avisos[1]).toMatch(/\{cidade\}.*Cidade\/UF/)
    expect(templateWarnings('{nome} em {cidade}', { nome: 'Ana', cidade: 'Recife/PE' })).toEqual([])
  })

  it('data por extenso com 1º no primeiro dia do mês', () => {
    expect(formatDateLong('2026-11-30')).toBe('30 de novembro de 2026')
    expect(formatDateLong('2026-03-01')).toBe('1º de março de 2026')
    expect(formatDateLong('30/11/2026')).toBe('')
  })

  it('nome, curso, título, rodapé e responsável vindos do banco nunca viram HTML', () => {
    const markup = certificatesHtml([documento({
      certificado: { nome: ATTACK, escola: ATTACK, cidade: ATTACK },
      modelo: { titulo: ATTACK, texto: `Certificamos que ${ATTACK}`, rodape: ATTACK, responsavel: ATTACK, cargoResponsavel: ATTACK, assinaturaUrl: 'javascript:alert(1)' },
      validacao: { codigo: ATTACK, nomeUrl: `http://${ATTACK}/validar` },
    })], { displayName: 'IClass' })
    const doc = parse(markup)
    expect(doc.querySelector('[onerror]')).toBeNull()
    expect(markup).not.toContain('<img src=x')
    expect(markup).not.toContain('javascript:')
    expect(doc.querySelector('.cert-texto').textContent).toBe(`Certificamos que ${ATTACK}`)
    expect(doc.querySelector('.cert-responsavel').textContent).toBe(ATTACK)
  })

  it('a folha traz título, texto, cidade e data por extenso, assinatura, rodapé, QR e o código por extenso', () => {
    const doc = parse(certificatesHtml([documento()], { displayName: 'IClass Escola' }))
    expect(doc.querySelector('.cert-titulo').textContent).toBe('Certificado')
    expect(doc.querySelector('.cert-local').textContent).toBe('Recife/PE, 30 de novembro de 2026.')
    expect(doc.querySelector('.cert-assinatura img').getAttribute('src')).toBe('/assinatura.png')
    expect(doc.querySelector('.cert-responsavel').textContent).toBe('Carla Dias')
    expect(doc.querySelector('.cert-cargo').textContent).toBe('Diretora')
    expect(doc.querySelector('.cert-rodape').textContent).toBe('Autorização 123/2020')
    expect(doc.querySelector('.cert-codigo').textContent).toBe('IC-7K3M-Q9XW-2HDA')
    expect(doc.querySelector('.cert-validacao').textContent).toContain(VALIDATION_HINT)
    const qr = doc.querySelector('svg.cert-qr')
    expect(qr).not.toBeNull()
    expect(qr.querySelector('path').getAttribute('d')).toBe('M4 4h1v1h-1zM6 4h1v1h-1zM5 5h1v1h-1zM4 6h3v1h-3z')
    // Cabeçalho da escola com o logo do certificado; rodapé do white-label.
    expect(doc.querySelector('.cabecalho img').getAttribute('src')).toBe('/logo.png')
    expect(doc.body.textContent).toMatch(/Gerado por IClass Escola em/)
    expect(doc.querySelector('style').textContent).toMatch(/size:\s*A4 landscape/)
  })

  it('"Ou digite" só aparece quando o servidor manda o nome fixo (mDNS ativo)', () => {
    const semNome = parse(certificatesHtml([documento()]))
    expect(semNome.body.textContent).not.toMatch(/Ou digite/)
    const comNome = parse(certificatesHtml([documento({ validacao: { nomeUrl: 'http://iclass.local:3000/validar' } })]))
    expect(comNome.body.textContent).toMatch(/Ou digite iclass\.local:3000\/validar e informe o código\./)
    expect(typedAddress('https://sala.local/validar/')).toBe('sala.local/validar')
  })

  it('sem QR (sem rede na impressão) sai só com o código; a matriz só aceita 0 e 1', () => {
    const doc = parse(certificatesHtml([{ ...documento(), qr: null }]))
    expect(doc.querySelector('svg.cert-qr')).toBeNull()
    expect(doc.querySelector('.cert-codigo').textContent).toBe('IC-7K3M-Q9XW-2HDA')
    expect(qrSvgFromRows(['1<script>1'])).not.toContain('<script>')
    expect(qrSvgFromRows([])).toBe('')
  })

  it('orientação do modelo vai para o @page, e o lote se separa por orientação', () => {
    const retrato = documento({ modelo: { orientacao: 'retrato' } })
    expect(parse(certificatesHtml([retrato])).querySelector('style').textContent).toMatch(/size:\s*A4 portrait/)
    // Na impressão a folha ocupa a página inteira da orientação (não fica na metade de cima).
    expect(certificatesHtml([retrato])).toMatch(/@media print\{\.folha\{min-height:262mm\}\}/)
    expect(certificatesHtml([documento()])).toMatch(/@media print\{\.folha\{min-height:176mm\}\}/)
    const groups = certificatesByOrientation([documento(), retrato, documento()])
    expect(groups.map((g) => [g.orientacao, g.documentos.length])).toEqual([['paisagem', 2], ['retrato', 1]])
  })

  it('imprime numa janela já aberta, uma folha por certificado', () => {
    const write = vi.fn()
    const win = { closed: false, document: { open: vi.fn(), write, close: vi.fn() }, focus: vi.fn(), print: vi.fn(), addEventListener: vi.fn(), setTimeout: (fn) => fn() }
    expect(printCertificates([documento(), documento({ certificado: { nome: 'Bruno' } })], win, { displayName: 'IClass' })).toBe(true)
    const markup = write.mock.calls.map((call) => call[0]).join('')
    expect(parse(markup).querySelectorAll('.cert')).toHaveLength(2)
    expect(printCertificates([], win)).toBe(false)
  })

  // Ajuste 1 do B18: o rodapé saía no fuso do navegador (nenhuma tela passava o fuso).
  it('rodapé no fuso da escola que vem com o documento do servidor', () => {
    const geradoEm = Date.UTC(2026, 10, 30, 14, 14)
    expect(certificatesHtml([{ ...documento(), fuso: 'America/Sao_Paulo' }], { displayName: 'IClass', geradoEm })).toContain('Gerado por IClass em 30/11/2026 às 11:14')
    expect(certificatesHtml([{ ...documento(), fuso: 'America/Manaus' }], { displayName: 'IClass', geradoEm, fuso: 'America/Sao_Paulo' })).toContain('em 30/11/2026 às 11:14')
  })

  it('prévia da Identidade: aluno de exemplo, texto montado, QR de exemplo e avisos', () => {
    const sample = sampleCertificateDocument({ texto: 'Certificamos que {nome}, em {cidade}. {xpto}', escola: 'Escola Modelo', hoje: '2026-11-30' })
    expect(sample.modelo.texto).toBe('Certificamos que Maria Exemplo da Silva, em . {xpto}')
    expect(sample.modelo.orientacao).toBe('paisagem')
    expect(sample.avisos.join(' ')).toMatch(/\{xpto\}/)
    expect(sample.avisos.join(' ')).toMatch(/\{cidade\}/)
    const doc = parse(certificatesHtml([sample]))
    expect(doc.querySelector('.cert-qr-exemplo')).not.toBeNull()
    expect(sampleCertificateDocument({ hoje: '2026-11-30' }).modelo.texto).toBe('Certificamos que Maria Exemplo da Silva concluiu o curso Curso de exemplo, com carga horária de 800 horas, em 30/11/2026.')
  })
})
