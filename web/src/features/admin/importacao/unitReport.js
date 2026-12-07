// Relatório da importação de material de fora (fase 4, AG9a / G3-L1b; D16 do desenho G3):
// avisos, o que ficou de fora e o texto do "Baixar relatório (.txt)", com os rótulos do
// perfil de importação.
import { formatCount, shortPath } from './materialText.js'

const MAX_LIST_IN_REPORT = 20

// Aviso do relatório: nivel 'aviso' (o professor precisa olhar) ou 'info' (para saber).
export function warn(report, codigo, mensagem, { caminho, nivel = 'aviso' } = {}) {
  report.avisos.push({ codigo, nivel, mensagem, ...(caminho ? { caminho: shortPath(caminho) } : {}) })
}

// Arquivo que ficou fora do pacote, com o motivo (sem repetir).
export function leaveOut(report, caminho, motivo) {
  if (!report.foraDoPacote.some((item) => item.caminho === caminho && item.motivo === motivo)) report.foraDoPacote.push({ caminho: shortPath(caminho), motivo })
}

// ------------------------------------------------------------------ relatório em texto

// Relatório para 'Baixar relatório (.txt)': o que entrou, o que ficou de fora e os avisos,
// com os rótulos do perfil.
export function reportToText(report) {
  const r = report || {}
  const rotulos = r.rotulos || {}
  const unidade = r.unidade || {}
  const contagens = r.contagens || {}
  const lines = []
  lines.push(`Importação de material: ${unidade.nome || ''}${unidade.sigla ? ` (${unidade.sigla})` : ''}`)
  if (r.perfil) lines.push(`Perfil de leitura: ${r.perfil.nome}`)
  if (r.origem && (r.origem.nome || r.origem.pastaRaiz)) lines.push(`Origem: ${r.origem.nome || r.origem.pastaRaiz}`)
  const fields = [
    ['Curso', unidade.curso], ['Módulo do curso', unidade.modulo], ['Carga horária', unidade.cargaHoraria !== undefined ? `${unidade.cargaHoraria} h` : ''],
    ['Encontros', unidade.encontros], ['Período', unidade.periodo], ['Turma', unidade.turma], ['Turno', unidade.turno], ['Docente', unidade.docente], ['Ambientes', unidade.ambientes],
    ['Objetivo', unidade.objetivo],
  ].filter(([, value]) => value !== undefined && value !== '')
  // A seção da unidade só sai com algum campo da ficha (o nome e a sigla já estão no topo).
  if (fields.length) {
    lines.push('')
    lines.push(`${rotulos.unidade || 'Unidade'}`)
    fields.forEach(([label, value]) => lines.push(`  ${label}: ${value}`))
  }
  lines.push('')
  lines.push('O que entra')
  // Contagens como 'Rótulo: número' (sem concordância de plural; o plural central do
  // contrato C11, web/src/lib/plural.js, ainda não existe nesta etapa).
  if (contagens.arquivosLidos !== undefined) lines.push(`  Arquivos lidos da pasta: ${formatCount(contagens.arquivosLidos)}.`)
  lines.push(`  ${rotulos.moduloPlural || 'Módulos'}: ${formatCount(contagens.modulos)}. Unidades de leitura: ${formatCount(contagens.unidades)}. Imagens: ${formatCount(contagens.imagens)}.`)
  lines.push(`  Arquivos na Biblioteca: ${formatCount(contagens.biblioteca)} (escondidos dos alunos: ${formatCount(contagens.escondidos)}).`)
  ;(r.modulos || []).forEach((module) => {
    lines.push(`  ${module.nome}${module.pasta ? ` (pasta ${module.pasta})` : ''}`)
    module.unidades.forEach((unit) => lines.push(`    - ${unit.nome}`))
    if (module.biblioteca) lines.push(`    + arquivos na Biblioteca: ${formatCount(module.biblioteca)}`)
  })
  // O que foi para a Biblioteca do curso (fora dos módulos) e os alunos veem, pelo nome.
  const doCurso = (r.biblioteca || []).filter((item) => !item.modulo && !item.escondido)
  if (doCurso.length) {
    lines.push('  Na Biblioteca do curso, para os alunos (fora dos módulos):')
    doCurso.forEach((item) => lines.push(`    - ${item.nome} (${item.origem})`))
  }
  // Páginas web (fase 4, AG9c): abrem como vieram, isoladas; o texto fica como alternativa.
  if ((r.paginasWeb || []).length) {
    lines.push('  Páginas web (o aluno abre a página como ela é, numa área protegida, sem internet):')
    r.paginasWeb.forEach((item) => lines.push(`    - ${item.unidade || item.origem} (${item.origem}; arquivos: ${formatCount(item.arquivos)}${item.secoes || item.atividades ? `; seções: ${formatCount(item.secoes)}; atividades: ${formatCount(item.atividades)}` : ''}${item.semTexto ? '; sem versão em texto' : ''})`))
  }
  const capacityTotal = (r.capacidades || []).length
  if (capacityTotal) lines.push(`  Capacidades e conhecimentos lidos da ficha: ${formatCount(capacityTotal)} (ainda não entram no curso).`)
  // Apostilas que só existiam em HTML: o que o conversor levou e o que tirou da página.
  if ((r.conversoes || []).length) {
    lines.push('')
    lines.push('Apostilas convertidas de HTML')
    r.conversoes.forEach((item) => {
      const entrou = item.entrou || {}
      const fora = (item.ficouDeFora || []).map((entry) => `${entry.item}: ${formatCount(entry.quantidade)}`).join('; ')
      lines.push(`  - ${item.caminho}`)
      lines.push(`    Entrou: títulos: ${formatCount(entrou.titulos)}; parágrafos: ${formatCount(entrou.paragrafos)}; tabelas: ${formatCount(entrou.tabelas)}; blocos de código: ${formatCount(entrou.codigos)}; imagens: ${formatCount(entrou.imagens)} (escritas no HTML: ${formatCount(entrou.imagensExtraidas)}); avisos: ${formatCount(entrou.avisos)}.`)
      if (fora) lines.push(`    Ficou de fora: ${fora}.`)
      if ((item.imagensExternas || []).length) lines.push(`    Imagens da internet (não aparecem sem internet): ${item.imagensExternas.slice(0, MAX_LIST_IN_REPORT).join(', ')}.`)
    })
  }
  if (r.manifesto && r.manifesto.encontrado) {
    lines.push('')
    lines.push('Manifesto')
    if (!r.manifesto.reconhecido) lines.push('  Formato não reconhecido: os arquivos não foram conferidos.')
    else {
      lines.push(`  Iguais: ${r.manifesto.iguais}. Diferentes: ${r.manifesto.diferentes.length}. Faltando na pasta: ${r.manifesto.faltando.length}. Sem hash: ${r.manifesto.semHash.length}.`)
      r.manifesto.diferentes.slice(0, MAX_LIST_IN_REPORT).forEach((item) => lines.push(`  - diferente: ${item}`))
      r.manifesto.faltando.slice(0, MAX_LIST_IN_REPORT).forEach((item) => lines.push(`  - faltando: ${item}`))
    }
  }
  const somenteEquipe = (r.biblioteca || []).filter((item) => item.escondido)
  if (somenteEquipe.length) {
    lines.push('')
    lines.push('Só para a equipe (guardado no curso, escondido dos alunos)')
    lines.push('  A Biblioteca da turma ainda não mostra estes arquivos, nem para a equipe; a pasta original continua valendo.')
    somenteEquipe.forEach((item) => lines.push(`  - ${item.nome} (${item.origem})`))
  }
  if ((r.foraDoPacote || []).length) {
    lines.push('')
    lines.push('O que ficou de fora')
    r.foraDoPacote.forEach((item) => lines.push(`  - ${item.caminho}: ${item.motivo}`))
  }
  const avisos = (r.avisos || []).filter((item) => item.nivel === 'aviso')
  const infos = (r.avisos || []).filter((item) => item.nivel !== 'aviso')
  if (avisos.length) {
    lines.push('')
    lines.push('Avisos')
    avisos.forEach((item) => lines.push(`  - ${item.mensagem}`))
  }
  if (infos.length) {
    lines.push('')
    lines.push('Para saber')
    infos.forEach((item) => lines.push(`  - ${item.mensagem}`))
  }
  return `${lines.join('\n')}\n`
}
