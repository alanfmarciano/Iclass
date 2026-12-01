import { describe, expect, it } from 'vitest'
import { PAGE_WIDTH_PX, cardFields, columnNeeds, formatCell, reportDocument, reportHtml, resumoItems, tableLayout } from './reportView'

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

  it('cartão do celular: as colunas com "cartao" vêm primeiro, nessa ordem; as outras seguem a ordem das colunas (B20)', () => {
    const colunas = [
      { id: 'turma', rotulo: 'Turma', tipo: 'texto' },
      { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' },
      { id: 'matricula', rotulo: 'Matrícula', tipo: 'texto' },
      { id: 'responsavel', rotulo: 'Responsável', tipo: 'texto', cartao: 3 },
      { id: 'telefone', rotulo: 'Telefone do responsável', tipo: 'texto', cartao: 4 },
      { id: 'faltas', rotulo: 'Faltas no período', tipo: 'numero', cartao: 1 },
      { id: 'aulas', rotulo: 'Aulas no período', tipo: 'numero' },
      { id: 'avisadoEm', rotulo: 'Avisado das faltas em', tipo: 'dataHora', cartao: 2 },
      { id: 'canal', rotulo: 'Como foi avisado', tipo: 'texto', cartao: 0 },
    ]
    const { title, pares } = cardFields(colunas, { turma: '1A', aluno: 'João', matricula: 'M-1', responsavel: 'Rita (Mãe)', telefone: '(11) 9', faltas: 4, aulas: 18, avisadoEm: '2026-11-30T14:26', canal: 'Bilhete impresso' })
    expect(title).toBe('João')
    expect(pares.map((par) => par.id)).toEqual(['faltas', 'avisadoEm', 'responsavel', 'telefone', 'turma', 'matricula', 'aulas', 'canal'])
    expect(pares.slice(0, 2)).toEqual([{ id: 'faltas', rotulo: 'Faltas no período', valor: '4' }, { id: 'avisadoEm', rotulo: 'Avisado das faltas em', valor: '30/11/2026 14:26' }])
  })
})

// Entregas pendentes (C23 / P1-k): o resumo com rótulos em português (sem eles, viravam
// "Alunos com pendencia" e "Para corrigir" sem acento) e o cartão do celular com o aluno no
// título e a tarefa, a situação, o prazo e os dias de atraso à vista.
describe('[UC-TAREFAS-009] relatório "Entregas pendentes" na tela', () => {
  it('resumo com os rótulos do relatório', () => {
    expect(resumoItems({ tarefas: 4, pendentes: 7, alunosComPendencia: 6, foraDoPrazo: 3, paraCorrigir: 1 })).toEqual([
      { chave: 'tarefas', rotulo: 'Tarefas abertas', valor: '4' },
      { chave: 'pendentes', rotulo: 'Entregas pendentes', valor: '7' },
      { chave: 'alunosComPendencia', rotulo: 'Alunos com pendência', valor: '6' },
      { chave: 'foraDoPrazo', rotulo: 'Fora do prazo', valor: '3' },
      { chave: 'paraCorrigir', rotulo: 'Esperando correção', valor: '1' },
    ])
  })

  it('cartão do celular: o aluno no título; tarefa, situação, prazo do aluno e dias de atraso primeiro', () => {
    const colunas = [
      { id: 'turma', rotulo: 'Turma', tipo: 'texto' },
      { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' },
      { id: 'matricula', rotulo: 'Matrícula', tipo: 'texto' },
      { id: 'tarefa', rotulo: 'Tarefa', tipo: 'texto', cartao: 1 },
      { id: 'situacao', rotulo: 'Situação', tipo: 'texto', cartao: 2 },
      { id: 'prazo', rotulo: 'Prazo do aluno', tipo: 'dataHora', cartao: 3 },
      { id: 'diasAtraso', rotulo: 'Dias de atraso', tipo: 'numero', cartao: 4 },
      { id: 'prazoIndividual', rotulo: 'Prazo individual', tipo: 'texto' },
    ]
    const { title, pares } = cardFields(colunas, { turma: '1DES', aluno: 'Bruno Lima', matricula: 'M-2', tarefa: 'Pesquisa de redes', situacao: 'Atrasada', prazo: '2026-11-28T23:59', diasAtraso: 3, prazoIndividual: false })
    expect(title).toBe('Bruno Lima')
    expect(pares.slice(0, 4)).toEqual([
      { id: 'tarefa', rotulo: 'Tarefa', valor: 'Pesquisa de redes' },
      { id: 'situacao', rotulo: 'Situação', valor: 'Atrasada' },
      { id: 'prazo', rotulo: 'Prazo do aluno', valor: '28/11/2026 23:59' },
      { id: 'diasAtraso', rotulo: 'Dias de atraso', valor: '3' },
    ])
    expect(pares.find((par) => par.id === 'prazoIndividual').valor).toBe('Não')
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
    // Tabela de largura fixa (cabe na folha) e a linha da assinatura alta.
    expect(html).toContain('<table class="relatorio assinar"><colgroup>')
    expect(html).toContain('table.relatorio{table-layout:fixed;width:100%;font-size:12px}')
    expect(html).toContain('table.relatorio.assinar td{height:30px}')
    expect(html).toContain('2 linhas')
  })

  it('relatório de poucas colunas sai em retrato; sem identidade, o documento não quebra', () => {
    const doc = reportDocument({ relatorio: { titulo: 'X', colunas: [{ id: 'a', rotulo: 'A', tipo: 'texto' }], linhas: [] } })
    expect(doc.orientacao).toBe('retrato')
    expect(doc.secoes.at(-1).tabela.vazio).toBe('Nenhuma linha com estes filtros.')
  })
})

// Quadro de notas de uma turma real (1DES do banco 281029f): Aluno, E-mail, Matrícula, 16
// avaliações, Média e Notas não publicadas (21 colunas). Antes saía cortado na folha (só até a 5ª
// avaliação) e com Aluno e E-mail numa letra por linha.
describe('[UC-RELATORIO-001] relatório largo no papel (quadro de notas)', () => {
  const avaliacoes = Array.from({ length: 16 }, (_, index) => ({ id: `c${index + 3}`, rotulo: `Avaliação: Unidade ${index + 1}`, tipo: 'nota' }))
  const colunas = [
    { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' },
    { id: 'email', rotulo: 'E-mail', tipo: 'texto' },
    { id: 'matricula', rotulo: 'Matrícula', tipo: 'texto' },
    ...avaliacoes,
    { id: 'c19', rotulo: 'Média', tipo: 'nota' },
    { id: 'c20', rotulo: 'Notas não publicadas', tipo: 'numero' },
  ]
  const linha = (nome, email) => ({ aluno: nome, email, matricula: '2026001', ...Object.fromEntries(avaliacoes.map((col, index) => [col.id, index % 3 ? 7.5 : 10])), c19: 8.3, c20: 2 })
  const payload = {
    relatorio: {
      titulo: 'Notas da turma',
      filtrosAplicados: [{ id: 'turma', rotulo: 'Turma', valor: '1DES' }],
      colunas,
      linhas: [linha('Maria Eduarda dos Santos Oliveira', 'maria.eduarda.oliveira@escola.local'), linha('Ana Lima', 'ana@escola.local')],
    },
    identidade: { displayName: 'Escola Aurora' },
  }

  it('divide em partes que cabem na folha deitada; nenhuma coluna fica de fora e o aluno se repete', () => {
    const doc = reportDocument(payload)
    expect(doc.orientacao).toBe('paisagem')
    const tabelas = doc.secoes.filter((secao) => secao.tabela)
    expect(tabelas.length).toBeGreaterThan(1)
    // Toda coluna aparece em alguma parte, inclusive a Média e as Notas não publicadas.
    const impressas = new Set(tabelas.flatMap((secao) => secao.tabela.colunas))
    colunas.forEach((coluna) => expect(impressas.has(coluna.rotulo)).toBe(true))
    tabelas.forEach((secao, index) => {
      expect(secao.tabela.colunas[0]).toBe('Aluno')
      expect(secao.quebraAntes).toBe(index > 0)
      expect(secao.titulo).toBe(`2 linhas · parte ${index + 1} de ${tabelas.length}`)
      // Cada linha tem uma célula por coluna da parte; as larguras somam 100%.
      secao.tabela.linhas.forEach((row) => expect(row).toHaveLength(secao.tabela.colunas.length))
      expect(secao.tabela.larguras.reduce((sum, width) => sum + width, 0)).toBeCloseTo(100, 5)
    })
    expect(tabelas[0].paragrafos[0]).toBe(`A tabela tem 21 colunas e foi dividida em ${tabelas.length} partes para caber na folha. A coluna Aluno se repete em cada parte.`)
    expect(tabelas.at(-1).tabela.colunas.slice(-2)).toEqual(['Média', 'Notas não publicadas'])
    expect(tabelas.at(-1).tabela.linhas[0].slice(-2)).toEqual(['8,3', '2'])
  })

  it('cada parte cabe na largura útil da folha e o nome e o e-mail têm largura de texto, não de uma letra', () => {
    const celulas = payload.relatorio.linhas.map((row) => colunas.map((coluna) => formatCell(row[coluna.id], coluna.tipo, '')))
    const layout = tableLayout(colunas, celulas)
    expect(layout.fonte).toBe(10)
    const needs = columnNeeds(colunas, celulas)
    const px = (index) => Math.ceil(Math.max(needs[index].chars * 10 * 0.56, needs[index].headChars * 10 * 0.62) + 9)
    layout.partes.forEach((indices) => {
      expect(indices.reduce((sum, index) => sum + px(index), 0)).toBeLessThanOrEqual(PAGE_WIDTH_PX.paisagem)
    })
    // O nome (33 letras) pede 28 caracteres por linha; o e-mail também.
    expect(needs[0].chars).toBe(28)
    expect(needs[1].chars).toBe(28)
    // O cabeçalho "Avaliação: Unidade 1" nunca quebra no meio de "Avaliação:".
    expect(needs[3].headChars).toBe(10)
    const html = reportHtml(payload)
    expect(html).toContain('table.relatorio{table-layout:fixed;width:100%;font-size:10px}')
    expect(html).toContain('word-break:normal;overflow-wrap:anywhere')
    // O cabeçalho da coluna de nota (th.num) quebra entre palavras, sem invadir a vizinha.
    expect(html).toContain('table.relatorio thead th,table.relatorio thead th.num{text-transform:none;letter-spacing:0;font-size:10px;white-space:normal')
    expect((html.match(/<table class="relatorio">/g) || []).length).toBe(layout.partes.length)
  })

  it('tabela de 8 colunas cabe inteira na folha deitada, sem partes', () => {
    const oito = colunas.slice(0, 8)
    const celulas = payload.relatorio.linhas.map((row) => oito.map((coluna) => formatCell(row[coluna.id], coluna.tipo, '')))
    const layout = tableLayout(oito, celulas)
    expect(layout).toEqual({ orientacao: 'paisagem', fonte: 12, partes: [[0, 1, 2, 3, 4, 5, 6, 7]], repetidas: [] })
  })

  it('sem linhas, uma tabela só (as partes repetiriam o "Nenhuma linha")', () => {
    const doc = reportDocument({ relatorio: { titulo: 'Notas da turma', colunas, linhas: [] } })
    expect(doc.secoes.filter((secao) => secao.tabela)).toHaveLength(1)
  })

  it('com a turma (relatório de várias turmas), turma e aluno se repetem em cada parte', () => {
    const comTurma = [{ id: 'turma', rotulo: 'Turma', tipo: 'texto' }, ...colunas]
    const linhas = payload.relatorio.linhas.map((row) => ({ turma: '1DES', ...row }))
    const doc = reportDocument({ relatorio: { titulo: 'X', colunas: comTurma, linhas } })
    const tabelas = doc.secoes.filter((secao) => secao.tabela)
    expect(tabelas.length).toBeGreaterThan(1)
    tabelas.forEach((secao) => expect(secao.tabela.colunas.slice(0, 2)).toEqual(['Turma', 'Aluno']))
    expect(tabelas[0].paragrafos[0]).toMatch(/As colunas Turma e Aluno se repetem em cada parte\.$/)
  })
})
