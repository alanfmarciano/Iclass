// Textos do ciclo de vida do cadastro do aluno (H7c; FUN-03, decisão 4 do Alan): o
// "Desligar aluno" (tela de Alunos e ficha do diretório) e as ações de Cadastros
// encerrados (/encerrados). Dizem exatamente o que cada rota faz:
// - desligar: POST /api/admin/student/bulk-status (situação + motivo);
// - anonimizar: POST /api/admin/students/anonymize (utils/studentLifecycle.js);
// - apagar de vez: POST /api/admin/students/purge (a cascata do antigo delete-student).
// Se uma rota mudar, mude aqui e as linhas UC-NOTAS-004 e UC-ENCERRADOS-* da matriz.

import { normalizeSearch } from '../../lib/textSearch'

// Situações de cadastro encerrado que o "Desligar aluno" oferece (Inativo é o padrão).
export const CLOSE_STATUS_OPTIONS = ['Inativo', 'Transferido', 'Evadido', 'Concluído']
// Situação do cadastro anonimizado: só aparece em Cadastros encerrados, nunca no seletor.
export const ANONYMIZED_STATUS = 'Anonimizado'
export const STATUS_REASON_MAX = 500
export const LIFECYCLE_REASON_MIN = 3

export const STUDENT_CLOSE_WARNING = 'O aluno não consegue mais entrar. Notas, presença e certificados ficam guardados. Para anonimizar ou apagar, use Cadastros encerrados.'

export const STUDENT_ANONYMIZE_KEEPS = 'Ficam, com um código no lugar do nome e do e-mail: as notas, a presença (sem o texto e o arquivo das justificativas), os certificados e os trabalhos entregues nas tarefas (situação, datas, atraso e nota, sem o texto, o link, o comentário do professor e os arquivos). A auditoria continua, sem nome, e-mail nem matrícula.'
export const STUDENT_ANONYMIZE_REMOVES = 'Saem: nome, nome social, e-mail, matrícula, telefones, responsável, acessibilidade, senha, progresso e caderno, observações, registros de prova e de login, mensagens só para ele e as dúvidas dele no fórum. Os documentos e atestados enviados e os arquivos dos trabalhos entregues vão para a lixeira de arquivos sem o nome dele; para tirá-los de vez, apague o item no cartão Lixeira, em Sistema. O e-mail fica livre para um cadastro novo. Não dá para desfazer.'

export const STUDENT_DELETE_REMOVES = 'Sai de vez: o cadastro e o acesso, as entregas e as notas (das provas online e as lançadas), os trabalhos entregues nas tarefas, a presença, as observações, o progresso e o caderno, os registros de prova e de login, as mensagens e avisos só para ele e as dúvidas e respostas dele no fórum.'
// B16 (P4-S11, D12): o certificado emitido nunca some; fica sem o nome, e o código
// impresso continua conferível na validação (que responde "nome não disponível").
export const STUDENT_DELETE_KEEPS = 'Fica, sem nome, e-mail nem matrícula: o histórico da auditoria, os certificados emitidos (o código impresso continua conferível, sem o nome), as notas que já estavam na lixeira (só prova e nota), as contestações de questão e a dúvida do fórum que outra pessoa respondeu. A pasta de documentos dele e os arquivos dos trabalhos entregues vão para a lixeira de arquivos.'
export const STUDENT_DELETE_WARNING = `${STUDENT_DELETE_REMOVES} ${STUDENT_DELETE_KEEPS}`

// O SQLite deixa o que foi apagado em páginas livres do arquivo do banco até a compactação
// (VACUUM, o Compactar banco do cartão Armazenamento em Sistema).
export const STUDENT_DB_LEFTOVER_NOTE = 'O arquivo do banco ainda guarda restos do que saiu até ser compactado (Sistema, cartão Armazenamento, Compactar banco).'

// Lembrete do backup: anonimizar e apagar não mexem nos backups que já existem.
export function backupReminder(lastBackupAt) {
  const when = lastBackupAt ? new Date(lastBackupAt) : null
  const date = when && !Number.isNaN(when.getTime()) ? when.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : null
  return date
    ? `Os backups feitos antes (o último automático é de ${date}) ainda têm os dados deste aluno.`
    : 'Os backups feitos antes ainda têm os dados deste aluno.'
}

// Situação de cadastro encerrado (a mesma lista do servidor, utils/students.js), sem
// diferenciar acento nem maiúscula: "Concluido" de banco antigo também conta.
const CLOSED_KEYS = new Set([...CLOSE_STATUS_OPTIONS, ANONYMIZED_STATUS].map(foldStatus))
function foldStatus(value) {
  return normalizeSearch(value)
}
export function isClosedStatus(status) {
  return CLOSED_KEYS.has(foldStatus(status))
}
// Mesma situação sem diferenciar acento nem maiúscula ("Concluido" de banco antigo é Concluído).
export function sameStatus(a, b) {
  return foldStatus(a) === foldStatus(b)
}
export function isAnonymizedStatus(status) {
  return foldStatus(status) === foldStatus(ANONYMIZED_STATUS)
}

// Contagens das coleções novas da fase 3 (entregas de tarefa, grupos, conversas...) em
// Cadastros encerrados: o servidor manda o nome de cada uma em countLabels
// (backend/utils/studentDataHandlers.js). Ex.: "Trabalhos entregues: 2". As de hoje
// (notas, presenças, certificados) têm frase própria e ficam de fora.
const CORE_COUNTS = new Set(['submissions', 'attendance', 'certificates'])
export function extraCountsText(counts, labels) {
  const source = counts && typeof counts === 'object' ? counts : {}
  const names = labels && typeof labels === 'object' ? labels : {}
  return Object.keys(names)
    .filter((key) => !CORE_COUNTS.has(key) && names[key])
    .map((key) => `${names[key]}: ${Number(source[key]) > 0 ? Number(source[key]) : 0}`)
    .join(', ')
}
