import { describe, expect, it } from 'vitest'
import { AULAS_POR_FOLHA, diarioDocument, diarioHtml, monthLabel } from './diarioPrint'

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
      { nome: 'Gabriela Reis', matricula: '', situacao: 'Transferido', marcas: {}, presencas: 0, faltas: 0, justificadas: 0, frequencia: null },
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

describe('[UC-DIARIO-002] diário de classe do mês (impressão)', () => {
  it('uma folha por disciplina, em A4 paisagem, com cabeçalho da escola do curso e rodapé do white-label', () => {
    const doc = parse(diarioHtml(resposta()))
    const folhas = doc.querySelectorAll('article.folha')
    expect(folhas).toHaveLength(2)
    expect(doc.querySelector('style').textContent).toContain('size:A4 landscape')
    expect([...folhas].map((folha) => folha.querySelector('.subtitulo').textContent)).toEqual(['Redes · novembro de 2026', 'Programação · novembro de 2026'])
    expect(folhas[0].querySelector('.nome-escola').textContent).toBe('Escola Técnica Modelo')
    expect(folhas[0].querySelector('.rodape').textContent).toContain('Gerado por Rede Técnica em')
    expect(doc.body.textContent).not.toContain('Gerado pelo IClass')
  })

  it('grade alunos x aulas com P, F e J, faltas e frequência do mês; previstas x dadas; conteúdo e assinaturas', () => {
    const doc = parse(diarioHtml(resposta()))
    const folha = doc.querySelector('article.folha')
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
    expect(linhas[1]).toEqual(['2', 'Gabriela Reis (Transferido)', '', '', '', '0', '—'])
    expect(grade.querySelector('td.falta').textContent).toBe('F')
    expect(folha.textContent).toContain('P = presente · F = falta · J = falta justificada')
    const conteudo = [...folha.querySelectorAll('table:not(.pares):not(.grade) tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent))
    expect(conteudo).toEqual([
      ['03/11/2026', '1ª', 'Endereçamento IPv4', 'Lista 1'],
      ['05/11/2026', '1ª', 'sem registro', '—'],
      ['12/11/2026', '2ª (reposição)', 'Sub-redes', '—'],
    ])
    expect([...folha.querySelectorAll('.assinaturas div')].map((div) => div.textContent)).toEqual(['Professor(a): Prof. Rui', 'Coordenação'])
    // Os avisos do mês vão na primeira folha; a disciplina sem professor usa os da turma.
    expect(folha.textContent).toContain('1 aula dada está sem o conteúdo ministrado no diário.')
    const segunda = doc.querySelectorAll('article.folha')[1]
    expect(segunda.textContent).not.toContain('sem o conteúdo ministrado')
    expect(segunda.textContent).toContain('Professor(a): Professora Marta')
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
    const folhas = [...doc.querySelectorAll('article.folha')]
    expect(folhas).toHaveLength(3)
    expect(folhas[1].querySelector('.subtitulo').textContent).toBe('Redes · novembro de 2026 (continuação)')
    expect(folhas[0].querySelectorAll('table.grade thead th.aula')).toHaveLength(AULAS_POR_FOLHA)
    expect(folhas[1].querySelectorAll('table.grade thead th.aula')).toHaveLength(6)
    expect(folhas[0].textContent).toContain(`Frequência (aulas 1 a ${AULAS_POR_FOLHA} de ${total})`)
    // O conteúdo e as assinaturas ficam na última folha da disciplina; os avisos, na primeira.
    expect(folhas[0].querySelector('.assinaturas')).toBeNull()
    expect(folhas[1].querySelector('.assinaturas')).not.toBeNull()
    expect(folhas[0].textContent).toContain('1 aula dada está sem o conteúdo ministrado no diário.')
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
