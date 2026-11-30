import { describe, expect, it } from 'vitest'
import { boletimAlunoDocument, boletimAlunoHtml } from './boletimAlunoPrint'

// "Imprimir meu boletim" (fase 3, B18 / P4-S13; FUN-17): só formata o resumo de notas e a
// frequência que vêm prontos do servidor, pelo documento impresso único.
const RESUMO = {
  courseId: 'DES',
  studentClass: '1DES',
  criterio: { mediaMinima: 6, mencoes: null, regraAntiga: false },
  regraAntiga: false,
  etapas: [{ ordem: 1, nome: '1º bimestre', peso: 1, media: 7.5, recuperacao: null, final: 7.5, semNota: false }, { ordem: 2, nome: '2º bimestre', peso: 1.5, media: null, recuperacao: null, final: null, semNota: true }],
  modulos: [{ id: 'm1', nome: 'Fundamentos', media: 7.5 }],
  itens: [
    { id: 'Avaliacao_P1', titulo: 'Prova <1>', moduloId: 'm1', modulo: 'Fundamentos', etapa: 1, peso: 1, nota: 7.5, publicada: true, disciplina: 'Lógica' },
    { id: 'man_1', titulo: 'Seminário', moduloId: null, modulo: 'Outras avaliações', etapa: null, peso: null, nota: 4.5, publicada: true, foraDaMedia: true },
  ],
  mediaFinal: 7.5,
  recuperacaoFinal: null,
  situacao: 'cursando',
  situacaoRotulo: 'Cursando',
  mencao: null,
  situacaoPorDisciplina: [],
  avisos: ['Uma avaliação aguarda a correção do professor.'],
  mediaMinimaTexto: 'Média mínima para aprovação: 6,0',
  periodoLetivo: { nome: '2026', inicio: '2026-02-01', fim: '2026-12-15' },
}
const FREQUENCIA = {
  frequencia: 80, faltasTotal: 3, justificadas: 1, aulasPrevistas: 60, limite: 75, limiteOrigem: 'criterios', faltasPermitidasRestantes: 12,
  porDisciplina: [{ id: 'LOG', nome: 'Lógica', aulas: 10, presencas: 8, faltas: 2, frequencia: 80, aulasPrevistas: 40, faltasPermitidasRestantes: 8 }],
}

describe('[UC-CONTA-004] boletim impresso pelo aluno', () => {
  it('traz notas por etapa, avaliações, frequência e a escola, sem conta no navegador e com o texto escapado', () => {
    const html = boletimAlunoHtml({
      resumo: RESUMO,
      frequencia: FREQUENCIA,
      aluno: { nome: 'Ana <Souza>', matricula: 'MAT-7', email: 'sem e-mail' },
      curso: 'Desenvolvimento',
      identidade: { escola: { nome: 'Escola Técnica Azul' }, displayName: 'Escola Técnica Azul' },
    })
    expect(html).toContain('Boletim — Ana &lt;Souza&gt;')
    expect(html).toContain('MAT-7')
    expect(html).toContain('sem e-mail')
    expect(html).toContain('Escola Técnica Azul')
    expect(html).not.toContain('Gerado pelo IClass')
    expect(html).toContain('Média final')
    expect(html).toContain('Cursando')
    expect(html).toContain('Média mínima para aprovação: 6,0')
    expect(html).toContain('1º bimestre')
    expect(html).toContain('sem nota')
    expect(html).toContain('Prova &lt;1&gt;')
    expect(html).toContain('1º bimestre · peso 1 · Lógica')
    expect(html).toContain('não conta na média')
    expect(html).toContain('<b class="nota-baixa">4,5</b>')
    expect(html).toContain('Uma avaliação aguarda a correção do professor.')
    expect(html).toContain('Frequência geral')
    expect(html).toContain('80%')
    expect(html).toContain('Faltas abonadas (não contam)')
    expect(html).toContain('Faltas que ainda pode ter')
    expect(html).toContain('Frequência mínima')
    expect(html).toContain('o boletim oficial, assinado, é o da secretaria')
  })

  it('sem critérios: "Média geral", sem situação nem etapas; sem nota publicada e sem aula, diz isso', () => {
    const html = boletimAlunoHtml({
      resumo: { ...RESUMO, regraAntiga: true, etapas: [], itens: [], modulos: [], situacaoRotulo: 'Cursando', mediaFinal: null, mediaMinimaTexto: '' },
      frequencia: { frequencia: null, faltasTotal: 0, limite: 75, limiteOrigem: 'turma', porDisciplina: [] },
      aluno: { nome: 'Bruno' },
    })
    expect(html).toContain('Média geral')
    expect(html).not.toContain('Notas por etapa')
    expect(html).not.toContain('Situação</th>')
    expect(html).toContain('Nenhuma nota publicada ainda.')
    expect(html).toContain('Nenhuma aula lançada.')
    expect(html).not.toContain('Frequência mínima')
  })

  // Ajuste 1 do B18: o rodapé saía no fuso do navegador (identidade sem fuso).
  it('rodapé "Gerado por ... em" no fuso da escola que vem com a frequência, não no do navegador', () => {
    const html = boletimAlunoHtml({
      resumo: RESUMO,
      frequencia: { ...FREQUENCIA, fuso: 'America/Sao_Paulo' },
      aluno: { nome: 'Ana' },
      identidade: { escola: { nome: 'Escola Azul' }, displayName: 'Escola Azul' },
      geradoEm: Date.UTC(2026, 10, 30, 14, 14),
    })
    expect(html).toContain('Gerado por Escola Azul em 30/11/2026 às 11:14')
    const outro = boletimAlunoHtml({ resumo: RESUMO, frequencia: { ...FREQUENCIA, fuso: 'America/Manaus' }, aluno: { nome: 'Ana' }, identidade: { displayName: 'X', fuso: 'America/Sao_Paulo' }, geradoEm: Date.UTC(2026, 10, 30, 14, 14) })
    expect(outro).toContain('em 30/11/2026 às 11:14')
  })

  // Ajuste 2 do B18: não promete que a chamada ainda vem (o dia pode ser antigo).
  it('faltas só pela hora do acesso aparecem à parte, como dias sem chamada do professor', () => {
    const html = boletimAlunoHtml({ resumo: RESUMO, frequencia: { ...FREQUENCIA, faltasAutomaticas: 2 }, aluno: { nome: 'Ana' } })
    expect(html).toContain('Faltas pela hora do acesso (dias sem chamada do professor)')
    expect(html).not.toContain('ainda confere')
    expect(boletimAlunoHtml({ resumo: RESUMO, frequencia: FREQUENCIA, aluno: { nome: 'Ana' } })).not.toContain('hora do acesso')
  })

  // Ajuste 2 do B18: "Situação por disciplina" com menção tinha 3 alinhamentos para 4 colunas.
  it('cada tabela tem um alinhamento por coluna (com e sem menção, aulas previstas e faltas restantes)', () => {
    const porDisciplina = [{ id: 'LOG', nome: 'Lógica', mediaFinal: 7, situacaoRotulo: 'Aprovado', mencao: { sigla: 'B', nome: 'Bom' } }]
    const casos = [
      { resumo: { ...RESUMO, situacaoPorDisciplina: porDisciplina }, frequencia: FREQUENCIA },
      { resumo: { ...RESUMO, situacaoPorDisciplina: porDisciplina.map((d) => ({ ...d, mencao: null })) }, frequencia: { ...FREQUENCIA, porDisciplina: FREQUENCIA.porDisciplina.map((d) => ({ ...d, aulasPrevistas: null, faltasPermitidasRestantes: null })) } },
    ]
    let tabelas = 0
    casos.forEach((dados) => {
      boletimAlunoDocument({ ...dados, aluno: { nome: 'Ana' } }).secoes.filter((secao) => secao && secao.tabela).forEach((secao) => {
        tabelas += 1
        expect(secao.tabela.alinhar, secao.titulo).toHaveLength(secao.tabela.colunas.length)
      })
    })
    expect(tabelas).toBeGreaterThanOrEqual(8)
  })
})
