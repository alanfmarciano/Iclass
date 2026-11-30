// Endereço da frequência do aluno na turma (GET /api/student/attendance; fase 3, B18 /
// P4-S13). Em arquivo próprio: a página Frequência e o "Imprimir meu boletim" de Minha
// conta usam, sem uma tela carregar a outra.
export function attendancePath(courseId, studentClass) {
  return `/api/student/attendance?courseId=${encodeURIComponent(courseId || '')}&studentClass=${encodeURIComponent(studentClass || '')}`
}
