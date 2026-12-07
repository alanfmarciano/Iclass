import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { GitBranch } from 'lucide-react'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { displayEmail } from '../../lib/studentProfile'
import { keystrokeColumnLabel } from '../../lib/keystrokeModes'
import { rowTimerLabel } from './monitorTimer'
import { KeystrokeButton, MonitorStudentCard, StudentFocusDetails, StudentIpDetails, StudentQuickActions, StudentStatusDetails, studentName } from './MonitorStudentCard'

// Alunos da aplicação no Monitor (fase 4, C2; G4-S9, D10 do G4: UXI-19, UXI-06). Antes era
// uma tabela de 9 colunas com 3 botões de texto por linha: a 1440 px os botões quebravam
// em duas linhas, a 1024 px a tabela tinha 910 px para 686 e, no celular, Foco e Ações
// ficavam escondidos numa rolagem lateral sem aviso. Agora:
// - a partir de lg (1024 px) é a tabela, com a linha enxuta (StudentQuickActions);
// - IP e Versão viram colunas só a partir de xl (1280 px); abaixo disso o IP e o selo
//   "Mesmo IP de ..." vão para baixo do nome e a versão fica no menu da linha;
// - abaixo de lg cada aluno é um cartão (MonitorStudentCard), sem rolagem lateral; do sm
//   em diante, dois por linha. O desenho (D10) dizia md, mas com o menu lateral fixo a
//   partir de md a tabela enxuta de 7 colunas (685 px) tinha só 430 a 560 px entre 768 e
//   1023 px e escondia Foco e Ações na rolagem lateral do quadro (o UXI-06 de novo).
// Um layout só é desenhado de cada vez (useMediaQuery, que acompanha a largura sem
// recarregar), para o leitor de tela não ler o aluno duas vezes. Sem matchMedia (navegador
// muito antigo), a tabela inteira, como antes.
export const MEDIA_MONITOR_TABLE = '(min-width: 1024px)'
export const MEDIA_MONITOR_WIDE = '(min-width: 1280px)'

export function MonitorStudentList({
  rows,
  monitorTimer,
  format,
  keystrokeMode,
  keystrokeLegacy,
  canSeeAnswers,
  finished,
  menuItemsFor,
  onAnswers,
  onUnlock,
  onAssignVersion,
  onOpenKeystrokes,
}) {
  const table = useMediaQuery(MEDIA_MONITOR_TABLE, { defaultValue: true })
  const wide = useMediaQuery(MEDIA_MONITOR_WIDE, { defaultValue: true })
  // Com a coluna Versão (xl), a versão sai do menu da linha.
  const quickActions = (row, touch) => (
    <StudentQuickActions row={row} canSeeAnswers={canSeeAnswers} finished={finished} menuItems={menuItemsFor(row, { withVersion: touch || !wide })} onAnswers={onAnswers} onUnlock={onUnlock} touch={touch} />
  )
  const timerText = (row) => rowTimerLabel(row, monitorTimer, format)
  const empty = 'Nenhum aluno cadastrado nesta turma.'

  if (!table) {
    return (
      <section aria-label="Alunos desta aplicação">
        {rows.length === 0 ? <Card className="py-6 text-center text-muted">{empty}</Card> : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {rows.map((row, index) => (
              <li key={row.email || index}>
                <MonitorStudentCard
                  row={row}
                  timerText={timerText(row)}
                  notStarted={timerText(row) === 'Não iniciou'}
                  keystrokeMode={keystrokeMode}
                  keystrokeLegacy={keystrokeLegacy}
                  onOpenKeystrokes={onOpenKeystrokes}
                  actions={quickActions(row, true)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    )
  }

  const columns = wide ? 9 : 7
  // Sem as colunas IP e Versão (lg a xl), as células ficam mais estreitas e o e-mail longo
  // quebra: a tabela cabe no quadro a 1024 px, com o menu lateral aberto.
  const cell = wide ? 'px-4 py-3' : 'px-3 py-3'
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-sm" aria-label="Alunos desta aplicação">
        <thead><tr className="text-left text-muted border-b border-border bg-surface-2">
          <th className={`${cell} font-semibold`}>Aluno</th>
          {wide && <th className={`${cell} font-semibold`}>IP</th>}
          <th className={`${cell} font-semibold`}>Status</th>
          {wide && <th className={`${cell} font-semibold`}>Versão</th>}
          <th className={`${cell} font-semibold`}>Tempo</th>
          <th className={`${cell} font-semibold`}>Progresso</th>
          <th className={`${cell} font-semibold`}>{keystrokeColumnLabel(keystrokeMode, keystrokeLegacy)}</th>
          <th className={`${cell} font-semibold`}>Foco</th>
          <th className={`${cell} font-semibold`}>Ações</th>
        </tr></thead>
        <tbody>
          {rows.map((row, index) => {
            const text = timerText(row)
            const notStarted = text === 'Não iniciou'
            return (
              <tr key={row.email || index} className="border-b border-border last:border-0">
                <td className={cell}>
                  <div className="break-words font-medium text-text">{studentName(row)}</div>
                  <div className="break-all text-xs text-muted">{displayEmail(row.email)}</div>
                  {!wide && <div className="mt-1"><StudentIpDetails row={row} inline /></div>}
                </td>
                {wide && <td className={cell}><StudentIpDetails row={row} /></td>}
                <td className={cell}><StudentStatusDetails row={row} /></td>
                {wide && <td className={cell}><Button size="sm" variant="ghost" icon={GitBranch} aria-label={`Versão da prova de ${studentName(row)}: ${row.assignedVersion || 'A'}`} onClick={() => onAssignVersion(row)}>{row.assignedVersion || 'A'}</Button></td>}
                <td className={`${cell} ${notStarted ? 'text-xs text-subtle whitespace-nowrap' : 'font-mono text-muted'}`}>{text}</td>
                <td className={`${cell} font-mono text-muted`}>{row.progress || '-'}</td>
                <td className={cell}><KeystrokeButton row={row} keystrokeMode={keystrokeMode} keystrokeLegacy={keystrokeLegacy} onOpen={onOpenKeystrokes} /></td>
                <td className={cell}><StudentFocusDetails row={row} /></td>
                <td className={cell}>{quickActions(row, false)}</td>
              </tr>
            )
          })}
          {rows.length === 0 && <tr><td colSpan={columns} className="py-6 text-center text-muted">{empty}</td></tr>}
        </tbody>
      </table>
    </Card>
  )
}
