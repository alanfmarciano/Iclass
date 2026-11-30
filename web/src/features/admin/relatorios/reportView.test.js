import { describe, expect, it } from 'vitest'
import { cardFields, formatCell, reportDocument, reportHtml, resumoItems } from './reportView'

// Formato dos relatórios na tela e no papel (B14 / P4-S10): o servidor manda os valores
// crus e a tela formata como o CSV do servidor, sem conta.
describe('[UC-RELATORIO-001] formato das células', () => {
  it('nota com uma casa e vírgula, porcentagem, número, data, data e hora, sim/não e vazio', () => {
    expect(formatCell(7.5, 'nota')).toBe('7,5')
    expect(formatCell(10, 'nota')).toBe('10,0')
    expect(formatCell(66.67, 'pct')).toBe('66,67%')
    expect(formatCell(80, 'pct')).toBe('80%')
    expect(formatCell(1234, 'numero')).toBe('1234')
    expect(formatCell(2.5, 'numero')).toBe('2,5')
    expect(formatCell('2026-03-02', 'data')).toBe('02/03/2026')
    expect(formatCell('2026-03-02T08:05', 'dataHora')).toBe('02/03/2026 08:05')
    expect(formatCell(true, 'texto')).toBe('Sim')
    expect(formatCell(null, 'nota')).toBe('—')
    expect(formatCell('', 'texto', '')).toBe('')
    // Texto numa coluna de nota (ex.: 'anulada') sai como veio.
    expect(formatCell('anulada', 'nota')).toBe('anulada')
  })

  it('resumo com rótulos em português; chave desconhecida vira palavras', () => {
    expect(resumoItems({ alunos: 12, frequenciaMedia: 87.5, novaChave: 3, vazio: null, lista: [1] })).toEqual([
      { chave: 'alunos', rotulo: 'Alunos', valor: '12' },
      { chave: 'frequenciaMedia', rotulo: 'Frequência média', valor: '87,5%' },
      { chave: 'novaChave', rotulo: 'Nova chave', valor: '3' },
    ])
    expect(resumoItems(null)).toEqual([])
  })

  it('cartão do celular: a primeira coluna de texto (sem a turma) é o título; a assinatura não vira par', () => {
    const colunas = [{ id: 'turma', rotulo: 'Turma', tipo: 'texto' }, { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' }, { id: 'frequencia', rotulo: 'Frequência (%)', tipo: 'pct' }, { id: 'assinatura', rotulo: 'Assinatura', tipo: 'texto' }]
    const { title, pares } = cardFields(colunas, { turma: '1A', aluno: 'Ana', frequencia: 75, assinatura: '' })
    expect(title).toBe('Ana')
    expect(pares).toEqual([{ id: 'turma', rotulo: 'Turma', valor: '1A' }, { id: 'frequencia', rotulo: 'Frequência (%)', valor: '75%' }])
  })
})

describe('[UC-RELATORIO-001] relatório impresso', () => {
  const payload = {
    relatorio: {
      id: 'lista-alunos',
      titulo: 'Lista de alunos da turma',
      geradoEm: Date.UTC(2026, 10, 30, 13, 0),
      filtrosAplicados: [{ id: 'curso', rotulo: 'Curso', valor: 'Informática' }, { id: 'turma', rotulo: 'Turma', valor: '1A' }],
      colunas: [
        { id: 'turma', rotulo: 'Turma', tipo: 'texto' },
        { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' },
        { id: 'matricula', rotulo: 'Matrícula', tipo: 'texto' },
        { id: 'email', rotulo: 'E-mail', tipo: 'texto' },
        { id: 'situacao', rotulo: 'Situação', tipo: 'texto' },
        { id: 'assinatura', rotulo: 'Assinatura', tipo: 'texto' },
      ],
      linhas: [
        { turma: '1A', aluno: '<script>alert(1)</script>', matricula: 'M-1', email: 'sem e-mail', situacao: 'Ativo', assinatura: '' },
        { turma: '1A', aluno: 'Bruno', matricula: '', email: 'b@x.local', situacao: 'Ativo', assinatura: '' },
      ],
      resumo: { alunos: 2, turmas: 1 },
      avisos: ['1 aluno com cadastro encerrado ficou de fora.'],
    },
    identidade: { displayName: 'Escola Aurora', institution: { tradeName: 'Escola Aurora' } },
    fuso: 'America/Recife',
  }

  it('cabeçalho da escola, filtros, resumo, avisos, todas as linhas escapadas, assinatura em branco e folha deitada', () => {
    const html = reportHtml(payload)
    expect(html).toContain('size:A4 landscape')
    expect(html).toContain('Lista de alunos da turma')
    expect(html).toContain('Informática · 1A')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('1 aluno com cadastro encerrado ficou de fora.')
    expect(html).toContain('<th>Alunos</th><td>2</td>')
    expect(html).toMatch(/Gerado por Escola Aurora em 30\/11\/2026 às 10:00/)
    expect(html).not.toContain('Gerado pelo IClass')
    expect(html).toContain('table:not(.pares) td:nth-child(6){min-width:200px')
    expect(html).toContain('2 linhas')
  })

  it('relatório de poucas colunas sai em retrato; sem identidade, o documento não quebra', () => {
    const doc = reportDocument({ relatorio: { titulo: 'X', colunas: [{ id: 'a', rotulo: 'A', tipo: 'texto' }], linhas: [] } })
    expect(doc.orientacao).toBe('retrato')
    expect(doc.secoes.at(-1).tabela.vazio).toBe('Nenhuma linha com estes filtros.')
  })
})
