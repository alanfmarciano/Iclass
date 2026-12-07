// Leitura da ficha da unidade (fase 4, AG9d e A5p; parseFicha em unitFicha.js, perfil em
// perfis/unidadeCurricular.js). A ficha de teste/fixtures/l4u/fichas/FICHA_UC_UCEX.md é
// uma cópia ANÔNIMA de uma ficha real, com a mesma estrutura linha a linha: títulos de
// seção em tabela de uma coluna ('| OBJETIVO OFICIAL DA UC |' + '| :---- |'), linhas só em
// negrito, capacidades em '• CT1 — texto' com linha em branco entre os itens, campo
// 'Turma / Turno', conhecimentos em '| Código | Conhecimento |' com K1.1..., e seções que
// a importação não usa (análise da turma, lacunas com ⚠️, tabela de conferência).
// [UC-PACOTE-005] a ficha da unidade, no formato em que ela chega, dá o objetivo, as
//   capacidades, os conhecimentos com hierarquia, a turma e o turno e a sigla certa.
import { describe, expect, it } from 'vitest'
import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { fileURLToPath } from 'node:url'
import { planUnitPackage, reportToText, sourceFromMap, validateProfile } from './ucPackagePlan'
import { parseFicha } from './unitFicha'
import { DEFAULT_PROFILE } from './perfis'
import unidadeCurricular from './perfis/unidadeCurricular'

const here = nodePath.dirname(fileURLToPath(import.meta.url))
const REPO = nodePath.resolve(here, '../../../../..')
const FICHA = nodePath.join(REPO, 'test', 'fixtures', 'l4u', 'fichas', 'FICHA_UC_UCEX.md')
const fichaText = () => nodeFs.readFileSync(FICHA, 'utf8')
const enc = (value) => new TextEncoder().encode(value)
const prepared = validateProfile(DEFAULT_PROFILE)
const read = (markdown, nomeArquivo) => parseFicha(markdown, prepared, nomeArquivo ? { nomeArquivo } : undefined)
const codes = (report) => report.avisos.map((item) => item.codigo)

const CT = [
  'Reconhecer os elementos do tema de exemplo.',
  'Reconhecer as regras do tema e onde se aplicam.',
  'Reconhecer a organização em camadas do tema.',
  'Reconhecer o modelo de referência de exemplo – MRE.',
  'Usar as ferramentas da prática de exemplo.',
  'Distinguir os tipos de peça da montagem.',
  'Distinguir os tipos de encaixe da montagem.',
  'Montar a peça de exemplo.',
  'Reconhecer as variações sem fio do tema.',
  'Testar o funcionamento da montagem.',
  'Interpretar o resultado do teste.',
  'Conferir a troca de peças por meio de rotinas de teste.',
  'Preencher o registro de atendimento.',
]
const CS = [
  'Demonstrar cuidado com os detalhes.',
  'Demonstrar iniciativa para resolver problemas.',
  'Demonstrar organização no trabalho.',
  'Demonstrar raciocínio ordenado.',
  'Demonstrar visão do conjunto.',
  'Seguir as regras de segurança e de cuidado com o ambiente.',
  'Trabalhar em grupo.',
]
// Quantos desdobramentos cada conhecimento tem na ficha (a tabela de conferência dela).
const SUBITENS = { K1: 3, K2: 5, K3: 2, K4: 2, K5: 2, K6: 2, K7: 2, K8: 0, K9: 0, K10: 5, K11: 2 }

describe('[UC-PACOTE-005] ficha da unidade no formato em que chega (AG9d)', () => {
  it('objetivo: a seção com título em tabela de uma coluna, até a tabela-título seguinte', () => {
    const data = read(fichaText(), 'FICHA_UC_UCEX.md')
    expect(data.objective).toMatch(/^A unidade curricular Unidade de Exemplo tem como objetivo desenvolver capacidades técnicas/)
    expect(data.objective).toMatch(/adequadas a diferentes situações profissionais\.$/)
    // Nada de outra seção: nem o título, nem capacidades, nem análise, lacunas ou conferência.
    expect(data.objective).not.toMatch(/OBJETIVO|CAPACIDADES|Capacidades técnicas|CT1|LACUNA|⚠|turma|Conferência|\|/)
  })

  it('13 capacidades técnicas e 7 socioemocionais em "• CT1 — texto", com os textos certos', () => {
    const data = read(fichaText(), 'FICHA_UC_UCEX.md')
    const of = (tipo) => data.capacidades.filter((item) => item.tipo === tipo)
    expect(of('tecnica').map((item) => [item.codigo, item.descricao])).toEqual(CT.map((descricao, index) => [`CT${index + 1}`, descricao]))
    expect(of('socioemocional').map((item) => [item.codigo, item.descricao])).toEqual(CS.map((descricao, index) => [`CS${index + 1}`, descricao]))
    // A citação 'com base na CS6 — ...' no meio da análise da turma não troca o texto da CS6
    // nem cria item; as lacunas com ⚠️ e o 'Tema transversal' não viram capacidade.
    expect(data.capacidades.every((item) => !/LACUNA|⚠|Adotado|transversal/.test(item.descricao))).toBe(true)
  })

  it('conhecimentos K1..K11 com os desdobramentos e a hierarquia; a tabela de conferência não conta', () => {
    const data = read(fichaText(), 'FICHA_UC_UCEX.md')
    const ks = data.capacidades.filter((item) => item.tipo === 'conhecimento')
    expect(ks).toHaveLength(36)
    const tops = ks.filter((item) => item.nivel === 1)
    expect(tops.map((item) => item.codigo)).toEqual(Object.keys(SUBITENS))
    tops.forEach((top) => expect(ks.filter((item) => item.pai === top.codigo)).toHaveLength(SUBITENS[top.codigo]))
    expect(ks.find((item) => item.codigo === 'K1')).toEqual({ codigo: 'K1', tipo: 'conhecimento', descricao: 'Tema A', nivel: 1 })
    expect(ks.find((item) => item.codigo === 'K1.3')).toEqual({
      codigo: 'K1.3', tipo: 'conhecimento', nivel: 2, pai: 'K1',
      descricao: 'Alcance de A: Item Um – IU; Item Dois – ID; Item Três – IT; Item Quatro – IQ; Item Cinco – IC',
    })
    expect(ks.find((item) => item.codigo === 'K10.5')).toMatchObject({ pai: 'K10', nivel: 2, descricao: 'EX5 – Entidade de Exemplo Cinko' })
    expect(ks.find((item) => item.codigo === 'K11.2')).toMatchObject({ pai: 'K11', descricao: 'Manual' })
    // '| K1 | 3 | 5 |' (só números) não é conhecimento, nem quando aparece primeiro.
    const onlyCount = read('| Código | 2º nível | 3º nível |\n| :---: | :---: | :---: |\n| K1 | 3 | 5 |\n\n| K1 | Tema A |\n')
    expect(onlyCount.capacidades).toEqual([{ codigo: 'K1', tipo: 'conhecimento', descricao: 'Tema A', nivel: 1 }])
  })

  it('campos: "Turma / Turno" vira turma e turno; carga horária e o resto da tabela "Sobre"', () => {
    const { fields } = read(fichaText(), 'FICHA_UC_UCEX.md')
    expect(fields).toEqual({
      curso: 'Curso de Exemplo — Formação Técnica em Área de Exemplo',
      modulo: 'Módulo de Exemplo',
      nome: 'Unidade de Exemplo',
      cargaHoraria: '80 horas',
      encontros: '20 encontros de 4 horas',
      periodo: '03/03/2027 a 14/07/2027 — encontros semanais às quartas-feiras',
      turma: 'T-EX01',
      turno: 'Tarde',
      docente: 'Docente de Exemplo',
      ambientes: 'Laboratório A; Laboratório B',
    })
    // Perfil sem o campo 'turno': o valor inteiro fica na turma (nada se perde).
    const { turno, ...campos } = unidadeCurricular.ficha.campos
    expect(turno).toBeDefined()
    const semTurno = validateProfile({ ...unidadeCurricular, ficha: { ...unidadeCurricular.ficha, campos } })
    expect(parseFicha(fichaText(), semTurno).fields.turma).toBe('T-EX01 / Tarde')
    // Rótulo composto com número de partes diferente do valor: tudo no primeiro campo.
    expect(read('| Turma / Turno | T1 |\n|---|---|\n| Docente | X |\n').fields).toMatchObject({ turma: 'T1' })
    expect(read('| Turma / Turno | T1 |\n|---|---|\n| Docente | X |\n').fields.turno).toBeUndefined()
  })

  it('sigla: do nome do arquivo, nunca do cabeçalho "| Código | Conhecimento |"', () => {
    const data = read(fichaText(), 'FICHA_UC_UCEX.md')
    expect(data.fields.sigla).toBeUndefined()
    expect(data).toMatchObject({ sigla: 'UCEX', siglaOrigem: 'arquivo', avisos: [] })
    expect(JSON.stringify(data.fields)).not.toMatch(/"Conhecimento"/)
    // Sem o nome do arquivo: o título do topo '**Nome - SIGLA**'.
    expect(read(fichaText())).toMatchObject({ sigla: 'UCEX', siglaOrigem: 'titulo' })
    // O campo explícito ganha do nome do arquivo e do título.
    const explicit = fichaText().replace('| **Modalidade** |', '| **Sigla** | ABCD |\n| **Modalidade** |')
    expect(read(explicit, 'FICHA_UC_UCEX.md')).toMatchObject({ sigla: 'ABCD', siglaOrigem: 'campo', fields: { sigla: 'ABCD' } })
    // Nenhuma das três: nada inventado, com aviso.
    const none = read(fichaText().replace('**Unidade de Exemplo - UCEX**', '**Unidade de Exemplo**'), 'FICHA_UC.md')
    expect(none).toMatchObject({ sigla: null, siglaOrigem: null })
    expect(none.avisos.map((item) => item.codigo)).toEqual(['ficha_sem_sigla'])
    // 'Código' no cabeçalho de uma tabela de campos também não vale como sigla.
    const header = read('| Código | Conhecimento |\n| --- | --- |\n| Curso | Técnico de Exemplo |\n', 'FICHA_UC_ZZT.md')
    expect(header).toMatchObject({ sigla: 'ZZT', siglaOrigem: 'arquivo', fields: { curso: 'Técnico de Exemplo' } })
    expect(header.fields.sigla).toBeUndefined()
    // Campo da sigla que não parece sigla: aviso, e vale o nome do arquivo.
    const bad = read('| Campo | Valor |\n|---|---|\n| Sigla | Unidade de Exemplo |\n', 'FICHA_UC_ZZT.md')
    expect(bad).toMatchObject({ sigla: 'ZZT', siglaOrigem: 'arquivo' })
    expect(bad.fields.sigla).toBeUndefined()
    expect(bad.avisos.map((item) => item.codigo)).toEqual(['ficha_sigla_invalida'])
    expect(read('Sigla: RDX (Redes de Exemplo)\n')).toMatchObject({ sigla: 'RDX', siglaOrigem: 'campo' })
  })

  it('capacidades básicas (CB) do perfil, com vários marcadores e separadores e linhas em branco', () => {
    const data = read([
      '**Capacidades básicas**', '',
      '• CB1 — Ler textos técnicos.', '',
      '- CB2 – Calcular medidas simples.', '',
      '* CB3: Usar unidades de medida.', '',
      '+ CB4 - Registrar resultados.', '',
      '– CB5. Seguir um roteiro.', '',
      '· CB6 — Organizar o material.', '',
      '1. CB7 — Comparar resultados.',
      '2) **CB8:** Explicar o procedimento.',
      '- **CB9 — Revisar o próprio trabalho.**',
    ].join('\n'))
    expect(data.capacidades.map((item) => [item.codigo, item.tipo, item.descricao])).toEqual([
      ['CB1', 'basica', 'Ler textos técnicos.'],
      ['CB2', 'basica', 'Calcular medidas simples.'],
      ['CB3', 'basica', 'Usar unidades de medida.'],
      ['CB4', 'basica', 'Registrar resultados.'],
      ['CB5', 'basica', 'Seguir um roteiro.'],
      ['CB6', 'basica', 'Organizar o material.'],
      ['CB7', 'basica', 'Comparar resultados.'],
      ['CB8', 'basica', 'Explicar o procedimento.'],
      ['CB9', 'basica', 'Revisar o próprio trabalho.'],
    ])
    expect(DEFAULT_PROFILE.capacidades.map((item) => [item.codigo, item.tipo])).toEqual([
      ['CB', 'basica'], ['CT', 'tecnica'], ['CS', 'socioemocional'], ['K', 'conhecimento'],
    ])
  })

  it('título de seção em linha só em negrito e em tabela de uma coluna, abrindo e fechando o objetivo', () => {
    expect(read('**Objetivo**\n\nMontar redes de exemplo.\n\n**Capacidades técnicas: 2**\n\n• CT1 — Medir.\n').objective).toBe('Montar redes de exemplo.')
    expect(read('| OBJETIVO GERAL |\n| :---- |\n\nMedir tensão.\n\n## Capacidades\n\nOutra coisa.\n').objective).toBe('Medir tensão.')
    // Seção aberta por '#': a linha só em negrito logo no começo é um rótulo dentro dela; a
    // que vem depois de algum texto fecha; a tabela-título fecha sempre.
    expect(read('## Objetivo\n\n**Geral**\n\nTexto do objetivo.\n\n**Análise da turma**\n\nNão entra.\n').objective).toBe('Texto do objetivo.')
    expect(read('## Objetivo\n\nTexto.\n\n| LACUNAS |\n| --- |\n\n• ⚠️ LACUNA: não entra.\n').objective).toBe('Texto.')
    expect(read('## Objetivo\n\n| LACUNAS |\n| --- |\n\nNão entra.\n').objective).toBe('')
    // Tabela de uma coluna com o texto dentro: as linhas entram sem as barras.
    expect(read('| Objetivo |\n| --- |\n| Montar e testar. |\n\n## Outra\n').objective).toBe('Montar e testar.')
  })

  it('sigla: o cabeçalho que cai no corpo da tabela de capacidades ou conhecimentos não vira campo', () => {
    const casos = [
      // Tabela sem a linha separadora: o cabeçalho é uma linha comum.
      '| Código | Conhecimento |\n| K1 | Redes de exemplo |\n| K1.1 | Definição |\n',
      // Célula de título mesclada exportada como duas colunas, e o cabeçalho na linha de baixo.
      '| CONHECIMENTOS OFICIAIS | |\n| :--- | :--- |\n| Código | Conhecimento |\n| K1 | Redes de exemplo |\n',
      // Cabeçalho em negrito no corpo de uma tabela de capacidades.
      '| Tabela | |\n|---|---|\n| **Código** | **Descrição** |\n| CT1 | Medir grandezas |\n',
    ]
    casos.forEach((markdown) => {
      const data = read(markdown, 'FICHA_UC_UCEX.md')
      expect(data).toMatchObject({ sigla: 'UCEX', siglaOrigem: 'arquivo', avisos: [] })
      expect(data.fields.sigla).toBeUndefined()
      expect(data.capacidades.length).toBeGreaterThan(0)
    })
    expect(read(casos[0]).capacidades.map((item) => [item.codigo, item.pai || null])).toEqual([['K1', null], ['K1.1', 'K1']])
    // Mesmo sem nada que diga que a tabela é de capacidades, um rótulo de coluna (palavra
    // comum, com minúsculas) não é sigla: aviso, e vale o nome do arquivo.
    const rotulo = read('| Código | Nome |\n| X | Y |\n', 'FICHA_UC_UCEX.md')
    expect(rotulo).toMatchObject({ sigla: 'UCEX', siglaOrigem: 'arquivo' })
    expect(rotulo.avisos.map((item) => item.codigo)).toEqual(['ficha_sigla_invalida'])
    expect(read('Código: Conhecimento\n', 'FICHA_UC_UCEX.md')).toMatchObject({ sigla: 'UCEX', siglaOrigem: 'arquivo' })
    // Sigla de verdade no campo continua valendo (maiúsculas, ou com número ou hífen).
    expect(read('| Campo | Valor |\n|---|---|\n| Código | INF-101 |\n', 'FICHA_UC_UCEX.md')).toMatchObject({ sigla: 'INF101', siglaOrigem: 'campo' })
    expect(read('| Campo | Valor |\n|---|---|\n| Sigla | Rdx2 |\n')).toMatchObject({ sigla: 'RDX2', siglaOrigem: 'campo' })
  })

  it('sigla do título do topo: versão não é sigla', () => {
    expect(read('**FICHA DA UNIDADE - V2**\n\nTexto.\n')).toMatchObject({ sigla: null, siglaOrigem: null })
    expect(read('# Ficha da unidade - REV3\n')).toMatchObject({ sigla: null, siglaOrigem: null })
    expect(read('**Unidade de Exemplo - V2**\n\n**Unidade de Exemplo - UCEX**\n')).toMatchObject({ sigla: 'UCEX', siglaOrigem: 'titulo' })
    expect(read('# Unidade de Exemplo (UTX)\n')).toMatchObject({ sigla: 'UTX', siglaOrigem: 'titulo' })
  })

  it('capacidade: sem marcador, o separador é obrigatório (prosa que começa pelo código não vira item)', () => {
    const data = read('CT1 e CT2 são avaliadas juntas.\n\n- CT1 — Medir.\n- CT2 Comparar.\nCS1: Cooperar.\n')
    expect(data.capacidades.map((item) => [item.codigo, item.descricao])).toEqual([['CT1', 'Medir.'], ['CT2', 'Comparar.'], ['CS1', 'Cooperar.']])
  })

  it('objetivo: tabela-título sem a linha separadora, célula de título mesclada e "**Objetivo:** texto"', () => {
    expect(read('| OBJETIVO OFICIAL DA UC |\n\nTexto do objetivo.\n\n| CAPACIDADES |\n\n• CT1 — X.\n').objective).toBe('Texto do objetivo.')
    expect(read('| OBJETIVO OFICIAL DA UC | |\n| :--- | :--- |\n\nTexto do objetivo.\n\n| CAPACIDADES | |\n| :--- | :--- |\n\n• CT1 — X.\n').objective).toBe('Texto do objetivo.')
    expect(read('**Objetivo:** Desenvolver algo.\nE continuar.\n\n**Capacidades**\n\n• CT1 — X.\n').objective).toBe('Desenvolver algo. E continuar.')
    // Só a primeira seção do objetivo conta, e o campo não vira campo da ficha.
    const data = read('**Objetivo:** Primeiro.\n\n## Outra\n\nObjetivo: Segundo.\n')
    expect(data.objective).toBe('Primeiro.')
    expect(Object.keys(data.fields)).toEqual([])
  })

  it('linha com milhares de espaços não trava a leitura (sem tempo quadrático)', () => {
    const espacos = ' '.repeat(20000)
    const linhas = [
      espacos + 'x', '• ' + espacos, '\t'.repeat(20000) + 'x', '\u00a0'.repeat(20000) + 'x', 'CT1' + espacos,
      '| a |' + espacos + '| b', '# a' + espacos + '#' + espacos + 'x', 'a' + espacos + 'x', 'Objetivo' + espacos + ':' + espacos,
      '**Nome -' + espacos + 'AB**', '-' + espacos + 'CT',
    ]
    const inicio = Date.now()
    linhas.forEach((linha) => read(linha, 'FICHA_UC_UCEX.md'))
    expect(Date.now() - inicio).toBeLessThan(1000)
  })

  it('o plano do pacote com a ficha: sigla, objetivo, turma, carga horária e contagens no relatório', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'Pasta/FICHA_UC_UCEX.md': enc(fichaText()),
      'Pasta/SA1_Primeira/apostila.md': enc('# Primeira apostila\n\nTexto.\n'),
    }), { now: 0 })
    expect(plan.report.unidade).toMatchObject({ sigla: 'UCEX', nome: 'Unidade de Exemplo', cargaHoraria: 80, encontros: 20, turma: 'T-EX01', docente: 'Docente de Exemplo' })
    expect(plan.report.unidade.objetivo).toMatch(/^A unidade curricular Unidade de Exemplo/)
    expect(plan.report.contagens.capacidades).toEqual({ tecnica: 13, socioemocional: 7, conhecimento: 36 })
    expect(plan.manifest.curso.codigo).toBe('UCEX')
    expect(codes(plan.report)).not.toContain('ficha_sem_sigla')
    // Ficha sem sigla em lugar nenhum: aviso no relatório e a sigla do nome da pasta.
    const semSigla = await planUnitPackage(sourceFromMap({
      'Pasta/FICHA_UC.md': enc(fichaText().replace('**Unidade de Exemplo - UCEX**', '**Unidade de Exemplo**')),
      'Pasta/SA1_Primeira/apostila.md': enc('# Primeira apostila\n'),
    }), { now: 0 })
    expect(semSigla.report.unidade.sigla).toBe('PASTA')
    expect(semSigla.report.avisos.find((item) => item.codigo === 'ficha_sem_sigla')).toMatchObject({ nivel: 'aviso', caminho: 'FICHA_UC.md' })
  })
})

describe('[UC-PACOTE-010] ficha: nome de cópia, objetivo em negrito, versão no título e turno (A5p; AG9d)', () => {
  const campos = '| Campo | Valor |\n| --- | --- |\n| Unidade curricular | Redes de Exemplo |\n'

  it('sigla do nome do arquivo sem o fim de cópia ou de versão', () => {
    const nomes = [
      'FICHA_UC_RDX (1).md', 'FICHA_UC_RDX (2).md', 'FICHA_UC_RDX_v2.md', 'FICHA_UC_RDX_V3.md', 'FICHA_UC_RDX-final.md',
      'FICHA_UC_RDX - Cópia.md', 'FICHA_UC_RDX - Cópia (2).md', 'FICHA_UC_RDX (cópia).md', 'FICHA_UC_RDX copy.md', 'FICHA_UC_RDX_rev2.md',
      'FICHA_UC_RDX_versao_2.md', 'FICHA_UC_RDX_versão_final.md', 'FICHA_UC_RDX_final_v2.md', 'FICHA_UC_RDX_atualizada.md', 'FICHA UC RDX Rascunho.md',
    ]
    nomes.forEach((nome) => expect([nome, read(campos, nome)]).toMatchObject([nome, { sigla: 'RDX', siglaOrigem: 'arquivo' }]))
    // A sigla com número continua inteira; a primeira palavra nunca sai.
    expect(read(campos, 'FICHA_UC_RDX2.md').sigla).toBe('RDX2')
    expect(read(campos, 'FICHA_UC_RDX_2.md').sigla).toBe('RDX2')
    expect(read(campos, 'FICHA_UC_INF_101 (1).md').sigla).toBe('INF101')
    expect(read(campos, 'FICHA_UC_REV.md').sigla).toBe('REV')
    expect(read(campos, 'FICHA_UC_NOVA_v2.md').sigla).toBe('NOVA')
  })

  it('o nome de cópia ganha do título certo do topo só com a sigla certa (o "(1)" não vira parte dela)', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'Pasta/FICHA_UC_UCEX (1).md': enc(fichaText()),
      'Pasta/SA1_Primeira/apostila.md': enc('# Primeira apostila\n\nTexto.\n'),
    }), { now: 0 })
    expect(plan.report.unidade.sigla).toBe('UCEX')
    expect(plan.manifest.curso.codigo).toBe('UCEX')
    expect(plan.manifest.curso.disciplinas[0].id).toBe('UCEX')
  })

  it('objetivo escrito inteiro numa linha só em negrito é o objetivo, não um título', () => {
    const frase = 'Desenvolver capacidades técnicas para configurar redes de exemplo, com normas e boas práticas.'
    expect(read(`**Redes de Exemplo - RDX**\n\n## Objetivo\n\n**${frase}**\n\n## Capacidades\n\n- CT1 — Configurar.\n`)).toMatchObject({ objective: frase, sigla: 'RDX', avisos: [] })
    expect(read(`**Objetivo**\n\n**${frase}**\n\n**Capacidades**\n\nTexto de outra seção.\n`).objective).toBe(frase)
    expect(read(`| OBJETIVO OFICIAL DA UC |\n| :---- |\n\n__${frase}__\n\n| CAPACIDADES |\n| :---- |\n\nOutro texto.\n`).objective).toBe(frase)
    // Sem ponto final, mas longo: também é texto.
    const longo = 'Desenvolver capacidades técnicas e socioemocionais para configurar e manter redes de exemplo'
    expect(read(`## Objetivo\n\n**${longo}**\n\n## Capacidades\n`).objective).toBe(longo)
    // Depois do texto do objetivo, toda linha só em negrito fecha a seção, também a frase
    // (uma observação em negrito não é objetivo).
    expect(read('## Objetivo\n\nTexto do objetivo.\n\n**Observação: veja as capacidades abaixo.**\n\n**Capacidades técnicas**\n').objective).toBe('Texto do objetivo.')
    expect(read(`## Objetivo\n\nPrimeira parte.\n\n**Segunda parte, em destaque.**\n\n**Análise da turma**\n\nFora.\n`).objective).toBe('Primeira parte.')
    // A frase em negrito do objetivo não vira campo da ficha, mesmo com "Rótulo: texto".
    const comRotulo = read('## Objetivo\n\n**Curso: formar técnicos de exemplo para redes pequenas.**\n')
    expect(comRotulo.objective).toBe('Curso: formar técnicos de exemplo para redes pequenas.')
    expect(comRotulo.fields.curso).toBeUndefined()
    // Título curto em negrito dentro da seção continua título (a seção seguinte não entra).
    expect(read('## Objetivo\n\nTexto do objetivo.\n\n**Capacidades técnicas**\n\nOutra coisa.\n').objective).toBe('Texto do objetivo.')
  })

  it('objetivo curto, sem ponto, numa linha só em negrito: vale quando fica sozinho na seção', () => {
    // Na tabela-título da ficha real e com '#', até o título seguinte ou o fim do arquivo.
    expect(read('| OBJETIVO OFICIAL DA UC |\n| :---- |\n\n**Configurar e manter redes de computadores**\n\n| CAPACIDADES |\n| :---- |\n', 'FICHA_UC_RDX.md'))
      .toMatchObject({ objective: 'Configurar e manter redes de computadores', avisos: [] })
    expect(read('## Objetivo\n\n**Configurar redes locais com segurança**\n\n## Capacidades\n').objective).toBe('Configurar redes locais com segurança')
    expect(read('**Objetivo**\n\n**Configurar redes locais com segurança**\n').objective).toBe('Configurar redes locais com segurança')
    // Um rótulo antes dele (título de objetivo do perfil) não entra.
    expect(read('## Objetivo\n\n**Objetivo da UC**\n\n**Montar redes de exemplo**\n\n## Outra\n').objective).toBe('Montar redes de exemplo')
    // Com texto depois, a linha curta em negrito é rótulo, não objetivo.
    expect(read('## Objetivo\n\n**Montar redes de exemplo**\n\nTexto do objetivo.\n\n## Outra\n').objective).toBe('Texto do objetivo.')
    // Rótulo sozinho (palavra curta, título de seção de capacidades com contagem, ou o rótulo
    // das capacidades que vêm logo abaixo) não vira objetivo: a seção fica vazia, com aviso.
    ;[
      '## Objetivo\n\n**Geral**\n\n## Capacidades\n',
      '**Objetivo**\n\n**Capacidades técnicas: 13**\n\n| CAPACIDADES |\n| :-- |\n',
      '**Objetivo**\n\n**Capacidades técnicas de exemplo**\n\n• CT1 — Medir.\n',
      '## Objetivo\n\n**Turma: T-EX01 da manhã**\n\n## Outra\n',
    ].forEach((markdown) => {
      const data = read(markdown, 'FICHA_UC_RDX.md')
      expect([markdown, data.objective]).toEqual([markdown, ''])
      expect(data.avisos.map((item) => item.codigo)).toEqual(['ficha_objetivo_vazio'])
    })
    expect(read('**Objetivo**\n\n**Capacidades técnicas de exemplo**\n\n• CT1 — Medir.\n').capacidades.map((item) => item.codigo)).toEqual(['CT1'])
    // Só o rótulo logo acima das capacidades sai: a linha do objetivo antes dele fica.
    expect(read('**Objetivo**\n\n**Configurar e manter redes**\n\n**Lista de exemplo**\n\n• CT1 — Medir.\n').objective).toBe('Configurar e manter redes')
  })

  it('nome de arquivo e título compridos não travam a leitura (sem tempo quadrático)', () => {
    const espacos = ' '.repeat(60000)
    const inicio = Date.now()
    // Nome de entrada de ZIP comprido (o ZIP aceita até 65.535 bytes no nome).
    expect(read('Texto.\n', `FICHA_UC_RDX${espacos}x.md`).sigla).toBe('RDXX')
    expect(read('Texto.\n', `FICHA_UC_RDX${espacos}(x.md`).sigla).toBe('RDXX')
    expect(read('Texto.\n', `FICHA_UC_RDX${espacos}(1)${espacos}.md`).sigla).toBe('RDX')
    // Título do topo com milhares de palavras, com e sem o separador da sigla.
    expect(read(`**${'a '.repeat(30000)}b**\n`).sigla).toBe(null)
    expect(read(`# ${'a '.repeat(30000)}- RDX\n`).sigla).toBe('RDX')
    expect(read(`# ${'a -'.repeat(20000)} RDX\n`).sigla).toBe('RDX')
    expect(Date.now() - inicio).toBeLessThan(1000)
  })

  it('seção do objetivo sem texto lido: aviso, em vez de descrição vazia calada', async () => {
    const data = read('## Objetivo\n\n## Capacidades\n\n- CT1 — Configurar.\n', 'FICHA_UC_RDX.md')
    expect(data.objective).toBe('')
    expect(data.avisos.map((item) => item.codigo)).toEqual(['ficha_objetivo_vazio'])
    expect(data.avisos[0].mensagem).toContain('"Objetivo"')
    // Sem seção do objetivo nenhuma, nada a avisar.
    expect(read(campos, 'FICHA_UC_RDX.md').avisos).toEqual([])
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_RDX.md': enc('## Objetivo\n\n## Capacidades\n'),
      'U/SA1/a.md': enc('# A\n\nTexto.\n'),
    }), { now: 0 })
    expect(plan.report.avisos.find((item) => item.codigo === 'ficha_objetivo_vazio')).toMatchObject({ nivel: 'aviso', caminho: 'FICHA_UC_RDX.md' })
  })

  it('título com versão não dá sigla: "Versão 2 - FINAL", "Ficha - RASCUNHO"', () => {
    ;['**Versão 2 - FINAL**', '**V2 - FINAL**', '# Ficha da unidade - RASCUNHO', '**Ficha da unidade (FINAL)**', '# Ficha - REVISADA', '**Documento - DRAFT**', '# Ficha - VERSAO'].forEach((titulo) => {
      const data = read(`${titulo}\n\nTexto.\n`)
      expect([titulo, data.sigla]).toEqual([titulo, null])
      expect(data.avisos.map((item) => item.codigo)).toEqual(['ficha_sem_sigla'])
    })
    // O título certo do topo continua valendo, também depois de uma linha de versão.
    expect(read('**Versão 2 - FINAL**\n\n**Redes de Exemplo - RDX**\n')).toMatchObject({ sigla: 'RDX', siglaOrigem: 'titulo' })
    expect(read('# Nova ficha de Redes - RDX\n')).toMatchObject({ sigla: 'RDX', siglaOrigem: 'titulo' })
    // O nome pode falar de versão ou de cópia; a SIGLA de verdade continua valendo (como antes
    // do A5p), também a que parece palavra de idade ou de revisão sem número.
    ;[['# Rev. 3 - ABC', 'ABC'], ['# Versão final - XPTO', 'XPTO'], ['**Cópia - RDX**', 'RDX'], ['**Ficha nova - NOVA**', 'NOVA'], ['# Revestimentos - REV', 'REV']].forEach(([titulo, sigla]) => {
      expect([titulo, read(`${titulo}\n\nTexto.\n`)]).toMatchObject([titulo, { sigla, siglaOrigem: 'titulo', avisos: [] }])
    })
  })

  it('o relatório mostra o turno que a ficha traz ("Turma / Turno")', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'Pasta/FICHA_UC_UCEX.md': enc(fichaText()),
      'Pasta/SA1_Primeira/apostila.md': enc('# Primeira apostila\n\nTexto.\n'),
    }), { now: 0 })
    expect(plan.report.unidade).toMatchObject({ turma: 'T-EX01', turno: 'Tarde' })
    const text = reportToText(plan.report)
    expect(text).toContain('  Turma: T-EX01\n  Turno: Tarde\n')
    expect(plan.report.avisos.find((item) => item.codigo === 'calendario').mensagem).toContain('turno: Tarde')
    // Sem turno na ficha, a linha não sai.
    const semTurno = await planUnitPackage(sourceFromMap({ 'U/FICHA_UC_RDX.md': enc(campos), 'U/SA1/a.md': enc('# A\n') }), { now: 0 })
    expect(semTurno.report.unidade.turno).toBeUndefined()
    expect(reportToText(semTurno.report)).not.toContain('Turno')
  })
})
