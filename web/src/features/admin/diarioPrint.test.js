import { describe, expect, it } from 'vitest'
import { AULAS_POR_FOLHA, diarioDocument, diarioHtml, dividirConteudo, larguraTexto, monthLabel, paginar, quebrarLinhas } from './diarioPrint'

const ATTACK = '<img src=x onerror="alert(1)">'

function parse(markup) {
  return new DOMParser().parseFromString(markup, 'text/html')
}

function aula(date, ordem, extra = {}) {
  return { date, ordem, inicio: '07:30', chamada: true, reposicao: false, ...extra }
}

function resposta(overrides = {}) {
  const red = {
    id: 'RED', nome: 'Redes', professor: 'Prof. Rui', cargaHoraria: 80, noCurso: true,
    previstas: 10, previstasAteHoje: 6, dadas: 3,
    aulas: [aula('2026-11-03', 1), aula('2026-11-05', 1), aula('2026-11-12', 2, { reposicao: true })],
    alunos: [
      { nome: 'Ana Souza', matricula: '2026001', situacao: 'Ativo', marcas: { '2026-11-03#1': 'P', '2026-11-05#1': 'J', '2026-11-12#2': 'F' }, presencas: 1, faltas: 1, justificadas: 1, frequencia: 50 },
      { nome: 'Gabriela Reis', matricula: '', situacao: 'Transferido', marcas: { '2026-11-05#1': 'A' }, presencas: 0, faltas: 0, justificadas: 1, abonadas: 1, frequencia: null },
    ],
    conteudos: [
      { date: '2026-11-03', ordem: 1, conteudo: 'Endereçamento IPv4', atividade: 'Lista 1', chamada: true, reposicao: false },
      { date: '2026-11-05', ordem: 1, conteudo: '', atividade: '', chamada: true, reposicao: false },
      { date: '2026-11-12', ordem: 2, conteudo: 'Sub-redes', atividade: '', chamada: true, reposicao: true },
    ],
  }
  const prog = {
    id: 'PROG', nome: 'Programação', professor: '', cargaHoraria: null, noCurso: true,
    previstas: 4, previstasAteHoje: 3, dadas: 1,
    aulas: [aula('2026-11-03', 2)],
    alunos: [{ nome: 'Ana Souza', matricula: '2026001', situacao: 'Ativo', marcas: { '2026-11-03#2': 'P' }, presencas: 1, faltas: 0, justificadas: 0, frequencia: 100 }],
    conteudos: [{ date: '2026-11-03', ordem: 2, conteudo: 'Laços', atividade: '', chamada: true, reposicao: false }],
  }
  return {
    success: true,
    diario: {
      courseId: 'DES', studentClass: '1DES', curso: { id: 'DES', nome: 'Desenvolvimento' }, turma: { nome: '1DES', periodo: 'Manhã' },
      mes: '2026-11', de: '2026-11-01', ate: '2026-11-30', hoje: '2026-11-18',
      periodoLetivo: { id: 'per_1', nome: '2026 · 2º semestre', inicio: '2026-08-03', fim: '2026-12-18' },
      professores: ['Professora Marta'], encerrada: false,
      totais: { previstas: 14, previstasAteHoje: 9, dadas: 4, alunos: 2 },
      disciplinas: [red, prog],
      avisos: ['1 aula dada está sem o conteúdo ministrado no diário.'],
      ...overrides,
    },
    identidade: { displayName: 'Rede Técnica', schoolName: 'Escola Modelo', institution: { tradeName: 'Escola Técnica Modelo', legalName: 'Escola Modelo Ltda.' } },
    fuso: 'America/Sao_Paulo',
  }
}

// Folhas de cada disciplina (a primeira e as de continuação), pelo subtítulo.
function folhasDe(doc, disciplina) {
  return [...doc.querySelectorAll('article.folha')].filter((folha) => folha.querySelector('.subtitulo').textContent.startsWith(`${disciplina} · `))
}

function turmaGrande(total, extra = {}) {
  const data = resposta()
  const red = data.diario.disciplinas[0]
  red.alunos = Array.from({ length: total }, (_, index) => ({
    nome: `Aluno ${String(index + 1).padStart(2, '0')}`, matricula: `2026-${index}`, situacao: 'Ativo',
    marcas: { '2026-11-03#1': 'P', '2026-11-05#1': index % 2 ? 'J' : 'A', '2026-11-12#2': 'F' }, presencas: 1, faltas: 2, justificadas: 1, abonadas: index % 2 ? 0 : 1, frequencia: 33,
  }))
  Object.assign(red, extra)
  return data
}

describe('[UC-DIARIO-002] diário de classe do mês (impressão)', () => {
  it('cada disciplina começa numa folha, em A4 paisagem, com cabeçalho da escola do curso e rodapé do white-label em todas as folhas', () => {
    const doc = parse(diarioHtml(resposta()))
    const folhas = [...doc.querySelectorAll('article.folha')]
    expect(doc.querySelector('style').textContent).toContain('size:A4 landscape')
    const primeiras = folhas.map((folha) => folha.querySelector('.subtitulo').textContent).filter((sub) => !sub.endsWith('(continuação)'))
    expect(primeiras).toEqual(['Redes · novembro de 2026', 'Programação · novembro de 2026'])
    expect(folhasDe(doc, 'Redes').length + folhasDe(doc, 'Programação').length).toBe(folhas.length)
    folhas.forEach((folha) => {
      expect(folha.querySelector('.nome-escola').textContent).toBe('Escola Técnica Modelo')
      expect(folha.querySelector('.rodape').textContent).toContain('Gerado por Rede Técnica em')
    })
    expect(doc.body.textContent).not.toContain('Gerado pelo IClass')
  })

  it('grade alunos x aulas com P, F, J (conta como falta) e A (abonada), faltas e frequência do mês; previstas x dadas; conteúdo e assinaturas', () => {
    const doc = parse(diarioHtml(resposta()))
    const redes = folhasDe(doc, 'Redes')
    const folha = redes[0]
    const pares = [...folha.querySelectorAll('table.pares tr')].map((tr) => [tr.querySelector('th').textContent, tr.querySelector('td').textContent])
    expect(pares).toEqual(expect.arrayContaining([
      ['Curso', 'Desenvolvimento'], ['Turma', '1DES · Manhã'], ['Disciplina', 'Redes'], ['Professor(a)', 'Prof. Rui'], ['Mês', 'novembro de 2026'],
      ['Período letivo', '2026 · 2º semestre (03/08/2026 a 18/12/2026)'], ['Carga horária da disciplina', '80 h'],
      ['Aulas previstas no mês', '10'], ['Previstas até hoje (18/11/2026)', '6'], ['Aulas dadas', '3'],
    ]))
    const grade = folha.querySelector('table.grade')
    const head = [...grade.querySelectorAll('thead th')].map((th) => th.textContent)
    expect(head).toEqual(['Nº', 'Aluno', '03/111ª', '05/111ª', '12/112ª*', 'Faltas', 'Freq.'])
    const linhas = [...grade.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent))
    expect(linhas[0]).toEqual(['1', 'Ana SouzaMatrícula 2026001', 'P', 'J', 'F', '1', '50%'])
    expect(linhas[1]).toEqual(['2', 'Gabriela Reis (Transferido)', '', 'A', '', '0', '—'])
    // A justificada que conta e a abonada têm letra e cor diferentes; a legenda explica.
    expect(grade.querySelector('td.falta').textContent).toBe('F')
    expect(grade.querySelector('td.just').textContent).toBe('J')
    expect(grade.querySelector('td.abon').textContent).toBe('A')
    expect(folha.textContent).toContain('J = falta justificada que conta como falta · A = falta justificada e abonada, que não conta como falta nem entra na frequência')
    const conteudo = redes.flatMap((item) => [...item.querySelectorAll('table:not(.pares):not(.grade) tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent)))
    expect(conteudo).toEqual([
      ['03/11/2026', '1ª', 'Endereçamento IPv4', 'Lista 1'],
      ['05/11/2026', '1ª', 'sem registro', '—'],
      ['12/11/2026', '2ª (reposição)', 'Sub-redes', '—'],
    ])
    const ultima = redes[redes.length - 1]
    expect([...ultima.querySelectorAll('.assinaturas div')].map((div) => div.textContent)).toEqual(['Professor(a): Prof. Rui', 'Coordenação'])
    // Os avisos do mês saem uma vez, no fim da primeira disciplina, antes das assinaturas;
    // a disciplina sem professor usa os da turma.
    expect(redes.map((item) => item.textContent).join(' ')).toContain('1 aula dada está sem o conteúdo ministrado no diário.')
    const programacao = folhasDe(doc, 'Programação')
    expect(programacao.map((item) => item.textContent).join(' ')).not.toContain('sem o conteúdo ministrado')
    expect(programacao[programacao.length - 1].textContent).toContain('Professor(a): Professora Marta')
  })

  it('texto vindo do banco nunca vira HTML (nome do aluno, conteúdo, disciplina, turma e escola)', () => {
    const data = resposta()
    data.diario.disciplinas[0].nome = ATTACK
    data.diario.disciplinas[0].alunos[0].nome = ATTACK
    data.diario.disciplinas[0].alunos[0].situacao = ATTACK
    data.diario.disciplinas[0].alunos[0].matricula = ATTACK
    data.diario.disciplinas[0].conteudos[0].conteudo = ATTACK
    data.diario.turma.nome = ATTACK
    data.diario.avisos = [ATTACK]
    data.identidade.institution.tradeName = ATTACK
    const markup = diarioHtml(data)
    const doc = parse(markup)
    expect(doc.querySelectorAll('img')).toHaveLength(0)
    expect(doc.querySelector('[onerror]')).toBeNull()
    expect(markup).not.toContain('<img src=x')
    expect(doc.body.textContent).toContain(ATTACK)
  })

  it('disciplina com mais aulas do que cabem numa folha continua na folha seguinte', () => {
    const data = resposta()
    const red = data.diario.disciplinas[0]
    const total = AULAS_POR_FOLHA + 6
    red.aulas = Array.from({ length: total }, (_, index) => aula(`2026-11-${String(1 + Math.floor(index / 2)).padStart(2, '0')}`, (index % 2) + 1))
    red.conteudos = red.aulas.map((item) => ({ ...item, conteudo: `Aula ${item.date} ${item.ordem}`, atividade: '' }))
    red.dadas = total
    const doc = parse(diarioHtml(data))
    const redes = folhasDe(doc, 'Redes')
    expect(redes.length).toBeGreaterThanOrEqual(2)
    expect(redes.slice(1).every((folha) => folha.querySelector('.subtitulo').textContent === 'Redes · novembro de 2026 (continuação)')).toBe(true)
    const grades = redes.flatMap((folha) => [...folha.querySelectorAll('table.grade')])
    expect(grades.map((grade) => grade.querySelectorAll('thead th.aula').length)).toEqual([AULAS_POR_FOLHA, 6])
    expect(redes[0].textContent).toContain(`Frequência (aulas 1 a ${AULAS_POR_FOLHA} de ${total})`)
    // Todas as aulas no conteúdo; as assinaturas só na última folha da disciplina.
    expect(redes.flatMap((folha) => [...folha.querySelectorAll('table:not(.pares):not(.grade) tbody tr')])).toHaveLength(total)
    expect(redes.slice(0, -1).every((folha) => !folha.querySelector('.assinaturas'))).toBe(true)
    expect(redes[redes.length - 1].querySelector('.assinaturas')).not.toBeNull()
  })

  it('turma grande: a grade continua na folha seguinte com o cabeçalho da escola, a numeração segue e nenhum aluno some ou repete', () => {
    const doc = parse(diarioHtml(turmaGrande(40)))
    const redes = folhasDe(doc, 'Redes')
    const comGrade = redes.filter((folha) => folha.querySelector('table.grade'))
    expect(comGrade.length).toBeGreaterThanOrEqual(2)
    comGrade.forEach((folha) => {
      expect(folha.querySelector('.cabecalho .nome-escola').textContent).toBe('Escola Técnica Modelo')
      expect(folha.querySelector('.rodape')).not.toBeNull()
      expect(folha.querySelector('.obs').textContent).toContain('P = presente')
    })
    const linhas = comGrade.flatMap((folha) => [...folha.querySelectorAll('table.grade tbody tr')].map((tr) => [tr.cells[0].textContent, tr.cells[1].textContent]))
    expect(linhas.map(([numero]) => numero)).toEqual(Array.from({ length: 40 }, (_, index) => String(index + 1)))
    expect(linhas.map(([, nome]) => nome.replace(/Matrícula.*/, ''))).toEqual(Array.from({ length: 40 }, (_, index) => `Aluno ${String(index + 1).padStart(2, '0')}`))
    expect(comGrade[0].textContent).toMatch(/Frequência \(alunos 1 a \d+ de 40\)/)
    expect(comGrade[1].textContent).toMatch(/Frequência \(alunos \d+ a \d+ de 40\)/)
    expect(comGrade[1].querySelector('.subtitulo').textContent).toBe('Redes · novembro de 2026 (continuação)')
  })

  it('conteúdo longo continua na folha seguinte sem perder aula', () => {
    const data = resposta()
    const red = data.diario.disciplinas[0]
    red.aulas = Array.from({ length: 20 }, (_, index) => aula(`2026-11-${String(index + 1).padStart(2, '0')}`, 1))
    red.conteudos = red.aulas.map((item, index) => ({ ...item, conteudo: `Aula ${index + 1}: ${'texto do conteúdo '.repeat(40)}`, atividade: 'Lista' }))
    const doc = parse(diarioHtml(data))
    const redes = folhasDe(doc, 'Redes')
    const titulos = redes.flatMap((folha) => [...folha.querySelectorAll('h2')].map((h2) => h2.textContent)).filter((titulo) => titulo.startsWith('Conteúdo ministrado'))
    expect(titulos.length).toBeGreaterThanOrEqual(2)
    expect(titulos.slice(1).every((titulo) => titulo === 'Conteúdo ministrado (continuação)')).toBe(true)
    const linhas = redes.flatMap((folha) => [...folha.querySelectorAll('table:not(.pares):not(.grade) tbody tr')].map((tr) => tr.cells[2].textContent.split(':')[0]))
    expect(linhas).toEqual(Array.from({ length: 20 }, (_, index) => `Aula ${index + 1}`))
  })

  it('poucas aulas: a grade ocupa só a largura que precisa (a coluna do aluno não estica)', () => {
    const { estilo } = diarioDocument(resposta())
    expect(String(estilo)).toMatch(/table\.grade\{[^}]*width:auto/)
  })

  it('paginar: nenhuma folha passa da altura disponível, a tabela continua com pelo menos 3 linhas e a linha maior que a folha não trava', () => {
    const linha = (altura) => altura
    const montar = (nome) => (de, ate, pedaco) => ({ nome, de, ate, pedaco })
    const partes = [
      { secao: 'identificação', altura: 300 },
      { linhas: Array.from({ length: 30 }, () => linha(20)), fixa: 50, minimo: 3, montar: montar('grade') },
      { secao: 'assinaturas', altura: 80 },
    ]
    const folhas = paginar(partes, 500)
    const altura = (secao) => (typeof secao === 'string' ? partes.find((parte) => parte.secao === secao).altura : 50 + (secao.ate - secao.de) * 20)
    folhas.forEach((folha) => expect(folha.reduce((sum, secao) => sum + altura(secao), 0)).toBeLessThanOrEqual(500))
    // 300 + 50 + 7 × 20 = 490 na primeira; depois 22 por folha (50 + 22 × 20 = 490); a última com as assinaturas.
    expect(folhas.map((folha) => folha.map((secao) => (typeof secao === 'string' ? secao : `${secao.de}-${secao.ate}`)))).toEqual([
      ['identificação', '0-7'], ['7-29'], ['29-30', 'assinaturas'],
    ])
    // Menos de 3 linhas no pé da folha: a tabela começa na seguinte.
    const pe = paginar([{ secao: 'x', altura: 420 }, { linhas: [20, 20, 20, 20], fixa: 30, minimo: 3, montar: montar('t') }], 500)
    expect(pe.map((folha) => folha.length)).toEqual([1, 1])
    expect(pe[1][0]).toMatchObject({ de: 0, ate: 4, pedaco: 0 })
    // Uma linha sozinha maior que a folha vai assim mesmo, sem laço infinito.
    const enorme = paginar([{ linhas: [900, 10], fixa: 30, minimo: 3, montar: montar('t') }], 500)
    expect(enorme.map((folha) => folha.map((secao) => `${secao.de}-${secao.ate}`))).toEqual([['0-1'], ['1-2']])
    // Tabela vazia: uma seção com a parte fixa.
    expect(paginar([{ linhas: [], fixa: 60, montar: montar('vazia') }], 500)).toEqual([[{ nome: 'vazia', de: 0, ate: 0, pedaco: 0 }]])
  })

  // Pendência da revisão do B12: 2000 caracteres em MAIÚSCULAS numa aula, ou a escola com
  // dados longos, faziam a folha passar de uma página (60 caracteres por linha valia só
  // para minúsculas, e o cabeçalho e o rodapé contavam uma linha por dado).
  it('a quebra de linha é contada pela largura das letras, por cima do que o Chromium mede (maiúsculas, minúsculas e W)', () => {
    const UP = 'ENDEREÇAMENTO IPV4, MÁSCARAS DE SUB-REDE, CÁLCULO DE HOSTS POR SUB-REDE, VLSM, EXERCÍCIOS EM GRUPO E CORREÇÃO NO QUADRO. '
    const low = 'Endereçamento IPv4, máscaras de sub-rede, cálculo de hosts por sub-rede, VLSM, exercícios em grupo e correção no quadro. '
    const W = 'WWWWW MMMMM WWWW MMMM '
    const texto = (base) => base.repeat(100).slice(0, 2000)
    // Colunas Conteúdo (46%) e Atividade (30%) da folha de 1032 px, sem o espaçamento.
    const conteudo = 0.46 * 1032 - 17
    const atividade = 0.3 * 1032 - 17
    // Linhas medidas no Chromium (Arial 12 px) para 2000 caracteres.
    const medidas = [[UP, 34, 50], [low, 26, 42], [W, 46, 73]]
    medidas.forEach(([base, naConteudo, naAtividade]) => {
      expect(quebrarLinhas(texto(base), conteudo, 12).length).toBeGreaterThanOrEqual(naConteudo)
      expect(quebrarLinhas(texto(base), atividade, 12).length).toBeGreaterThanOrEqual(naAtividade)
    })
    expect(larguraTexto('ENDEREÇAMENTO', 12)).toBeGreaterThan(larguraTexto('endereçamento', 12))
    expect(larguraTexto('Ç', 12)).toBe(larguraTexto('C', 12))
    expect(larguraTexto('ab', 12, true)).toBeGreaterThan(larguraTexto('ab', 12))
    // A palavra maior que a linha quebra no meio; a quebra de linha só conta em parágrafo.
    expect(quebrarLinhas('W'.repeat(200), 100, 12).length).toBeGreaterThan(1)
    expect(quebrarLinhas('a\nb', 500, 12)).toEqual(['a b'])
    expect(quebrarLinhas('a\n\nb', 500, 12, { preLine: true })).toEqual(['a', '', 'b'])
  })

  it('aula com conteúdo maior que a folha sai em pedaços "(continuação)", sem perder nem repetir texto', () => {
    const data = resposta()
    const red = data.diario.disciplinas[0]
    const UP = 'ENDEREÇAMENTO IPV4, MÁSCARAS DE SUB-REDE, CÁLCULO DE HOSTS POR SUB-REDE, VLSM, EXERCÍCIOS EM GRUPO E CORREÇÃO NO QUADRO. '
    const longo = UP.repeat(30).slice(0, 2000).trim()
    const gigante = 'W'.repeat(2000)
    red.aulas = [aula('2026-11-03', 1), aula('2026-11-05', 1)]
    red.conteudos = [
      { ...red.aulas[0], conteudo: longo, atividade: UP.repeat(10).slice(0, 1000).trim() },
      { ...red.aulas[1], conteudo: gigante, atividade: '' },
    ]
    const doc = parse(diarioHtml(data))
    const linhas = folhasDe(doc, 'Redes').flatMap((folha) => [...folha.querySelectorAll('table:not(.pares):not(.grade) tbody tr')].map((tr) => [...tr.cells].map((td) => td.textContent)))
    const primeira = linhas.filter(([data]) => data === '03/11/2026')
    const segunda = linhas.filter(([data]) => data === '05/11/2026')
    expect(primeira.length).toBeGreaterThan(1)
    expect(segunda.length).toBeGreaterThan(1)
    expect(primeira.map(([, rotulo]) => rotulo)).toEqual(['1ª', ...primeira.slice(1).map(() => '1ª (continuação)')])
    expect(primeira.map(([, , conteudo]) => conteudo).filter(Boolean).join(' ')).toBe(longo)
    expect(primeira.map(([, , , atividade]) => atividade).filter(Boolean).join(' ')).toBe(UP.repeat(10).slice(0, 1000).trim())
    // A palavra sem espaço quebra no meio e os pedaços, juntos, são a palavra.
    expect(segunda.map(([, , conteudo]) => conteudo).join('')).toBe(gigante)
    // Cada pedaço tem no máximo as linhas pedidas.
    dividirConteudo(['03/11/2026', '1ª', longo, ''], 10).forEach(([, , conteudo]) => {
      expect(quebrarLinhas(conteudo, 0.46 * 1032 - 17, 12).length).toBeLessThanOrEqual(10)
    })
    expect(dividirConteudo(['03/11/2026', '1ª', 'curto', '—'], 10)).toEqual([['03/11/2026', '1ª', 'curto', '—']])
  })

  it('escola com dados longos e rodapé que quebra linha deixam menos alunos por folha, sem perder aluno nem dado da identificação', () => {
    const alunosNaPrimeiraGrade = (data) => {
      const grade = folhasDe(parse(diarioHtml(data)), 'Redes').find((folha) => folha.querySelector('table.grade'))
      return grade.querySelectorAll('table.grade tbody tr').length
    }
    const curta = turmaGrande(40)
    const longa = turmaGrande(40)
    const W = (n) => 'WMW WWMWM MWWWMW '.repeat(40).slice(0, n)
    longa.identidade = {
      displayName: W(150),
      institution: { tradeName: W(120), legalName: W(150), registrationId: '62.823.257/0001-09', address: W(150), cityState: W(60), zip: '15000-000', phone: '(17) 3333-4444', email: W(80), website: W(60) },
    }
    longa.diario.curso.nome = W(150)
    longa.diario.disciplinas[0].professor = W(400)
    expect(alunosNaPrimeiraGrade(longa)).toBeLessThan(alunosNaPrimeiraGrade(curta))
    const doc = parse(diarioHtml(longa))
    const redes = folhasDe(doc, 'Redes')
    const numeros = redes.flatMap((folha) => [...folha.querySelectorAll('table.grade tbody tr')].map((tr) => tr.cells[0].textContent))
    expect(numeros).toEqual(Array.from({ length: 40 }, (_, index) => String(index + 1)))
    const rotulos = redes.flatMap((folha) => [...folha.querySelectorAll('table.pares th')].map((th) => th.textContent))
    expect(rotulos.filter((rotulo) => ['Curso', 'Turma', 'Disciplina', 'Professor(a)', 'Mês'].includes(rotulo))).toEqual(['Curso', 'Turma', 'Disciplina', 'Professor(a)', 'Mês'])
    redes.forEach((folha) => expect(folha.querySelector('.rodape').textContent).toContain(`Gerado por ${W(150)}`))
  })

  it('muitos avisos continuam na folha seguinte, cada um uma vez', () => {
    const avisos = Array.from({ length: 30 }, (_, index) => `Aviso ${index + 1}: ${'texto longo do aviso do mês '.repeat(12)}`)
    const doc = parse(diarioHtml(resposta({ avisos })))
    const titulos = [...doc.querySelectorAll('h2')].map((h2) => h2.textContent).filter((titulo) => titulo.startsWith('Avisos'))
    expect(titulos[0]).toBe('Avisos')
    expect(titulos.length).toBeGreaterThan(1)
    expect(titulos.slice(1).every((titulo) => titulo === 'Avisos (continuação)')).toBe(true)
    const lidos = [...doc.querySelectorAll('section')].filter((secao) => secao.querySelector('h2')?.textContent.startsWith('Avisos')).flatMap((secao) => [...secao.querySelectorAll('p')].map((p) => p.textContent))
    expect(lidos).toEqual(avisos)
  })

  it('mês sem aula: uma folha com o aviso; sem identidade na resposta usa a da tela', () => {
    const data = resposta({ disciplinas: [], avisos: ['Nenhuma aula prevista nem dada neste mês.'] })
    delete data.identidade
    const options = diarioDocument(data, { escola: { nome: 'Escola da tela' }, displayName: 'Instituição da tela' })
    expect(options.folhas).toHaveLength(1)
    const doc = parse(diarioHtml(data, { escola: { nome: 'Escola da tela' }, displayName: 'Instituição da tela' }))
    expect(doc.body.textContent).toContain('Nenhuma aula prevista nem dada neste mês.')
    expect(doc.querySelector('.rodape').textContent).toContain('Gerado por Instituição da tela')
    expect(monthLabel('2026-03')).toBe('março de 2026')
  })
})
