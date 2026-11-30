import { describe, expect, it } from 'vitest'
import { boletimAlunoHtml } from './boletimAlunoPrint'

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
})
