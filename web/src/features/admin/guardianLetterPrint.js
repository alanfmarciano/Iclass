// Comunicado aos responsáveis em lote, impresso (fase 3, B20 / P5-S9, FUN-11; D6 do P5).
//
// Uma folha A4 por aluno, pelo printDocument (contrato C5 do P4 / C11 do P5): o cabeçalho
// da escola do curso, o aluno, a turma, o responsável e o período, o mesmo texto pronto do
// aviso (GET /api/admin/guardian-notices/class, montado no servidor) e o canhoto destacável
// "Recebi o comunicado de <aluno>..." para o responsável assinar e devolver. Todo texto que
// vem do banco (nome do aluno, do responsável, da escola, a mensagem) é escapado pelo
// printDocument; HTML só pelo html`` (valores escapados).
import { html, printDocument, schoolFromBranding } from '../../lib/printDocument'

const list = (value) => (Array.isArray(value) ? value : [])

const brDate = (value) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '')
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (value || '')
}

export function periodLabel(periodo) {
  if (!periodo?.de) return ''
  return periodo.de === periodo.ate || !periodo.ate ? brDate(periodo.de) : `${brDate(periodo.de)} a ${brDate(periodo.ate)}`
}

function guardianLine(responsavel) {
  if (!responsavel?.nome) return 'Não informado no cadastro'
  return responsavel.parentesco ? `${responsavel.nome} (${responsavel.parentesco})` : responsavel.nome
}

// O assunto do canhoto: "o comunicado sobre faltas", "... sobre o acompanhamento",
// "... da reunião de pais e responsáveis".
function subjectOf(motivo) {
  if (motivo === 'boletim') return 'o comunicado sobre o acompanhamento (frequência e notas)'
  if (motivo === 'reuniao') return 'o convite para a reunião de pais e responsáveis'
  return 'o comunicado sobre faltas'
}

export const LETTER_TITLE = 'Comunicado aos responsáveis'

// Folha de um aluno (o aviso do servidor, como veio).
export function guardianLetterSheet(aviso) {
  const aluno = aviso?.aluno?.nomeExibido || 'Aluno'
  const turma = aviso?.turma?.studentClass || ''
  const curso = aviso?.turma?.curso || ''
  const canhoto = html`<div class="canhoto">
    <p class="corte">Recorte aqui e devolva à escola</p>
    <p>Recebi ${subjectOf(aviso?.motivo)} de <b>${aluno}</b>${turma ? html`, turma ${turma}` : ''}${aviso?.periodo?.de && aviso?.motivo !== 'reuniao' ? html` (${periodLabel(aviso.periodo)})` : ''}.</p>
    <div class="assinaturas"><div>Nome do responsável</div><div>Assinatura do responsável</div><div>Data: ____/____/______</div></div>
  </div>`
  const pares = [
    ['Aluno', aluno],
    ['Turma', [turma, curso].filter(Boolean).join(' · ') || '—'],
    ['Responsável', guardianLine(aviso?.responsavel)],
  ]
  if (aviso?.motivo !== 'reuniao' && aviso?.periodo?.de) pares.push(['Período', periodLabel(aviso.periodo)])
  return {
    titulo: LETTER_TITLE,
    subtitulo: [aluno, turma ? `Turma ${turma}` : '', aviso?.motivoTexto || ''].filter(Boolean).join(' · '),
    secoes: [
      { pares },
      { texto: aviso?.texto || '' },
      { html: canhoto },
    ],
  }
}

// Opções do printDocument para os avisos escolhidos (uma folha por aluno, na ordem em que
// vieram). identidade e fuso: os do primeiro aviso (a escola do curso da turma).
export function guardianLetterPrintOptions(avisos) {
  const rows = list(avisos)
  const first = rows[0] || {}
  const identidade = first.identidade || {}
  return {
    titulo: LETTER_TITLE,
    escola: schoolFromBranding(identidade),
    displayName: identidade.displayName || '',
    fuso: first.fuso,
    estilo: html`.canhoto{margin-top:36px;padding-top:10px;border-top:2px dashed #596273;break-inside:avoid;page-break-inside:avoid}.corte{font-size:11px;color:#596273;margin:0 0 8px}.canhoto .assinaturas{margin-top:28px}`,
    folhas: rows.map(guardianLetterSheet),
  }
}

// Abre a caixa de impressão com os comunicados. false se o navegador bloqueou a janela.
export function printGuardianLetters(avisos, targetWindow) {
  if (!list(avisos).length) return false
  return printDocument(guardianLetterPrintOptions(avisos), targetWindow)
}
