import { Inbox } from 'lucide-react'
import { Button } from './Button'

// Estado vazio de uma lista ou área (fase 4, B7; contrato C-PRIMITIVOS do G2: ACS-10).
// O título é um parágrafo em destaque, não um título de seção: antes era sempre <h3>, que
// pulava níveis (heading-order em Tarefas, Editor, Atividades e Busca do aluno) e entrava na
// lista de títulos do leitor de tela como se fosse uma parte da página. A tela que precisa
// mesmo de um título (o estado vazio é a página inteira, logo abaixo de um h1) passa
// headingLevel (2 a 6).
export function EmptyState({ icon: Icon = Inbox, title, description, action, onAction, headingLevel }) {
  const level = Number(headingLevel)
  const Title = Number.isInteger(level) && level >= 2 && level <= 6 ? `h${level}` : 'p'
  return (
    <div className="flex flex-col items-center justify-center text-center py-14 px-6">
      <div className="w-14 h-14 grid place-items-center rounded-full bg-surface-2 text-muted mb-4"><Icon size={26} aria-hidden="true" /></div>
      <Title className="text-[1rem] font-semibold text-text">{title}</Title>
      {description && <p className="text-sm text-muted mt-1 max-w-sm">{description}</p>}
      {action && <Button className="mt-4" onClick={onAction}>{action}</Button>}
    </div>
  )
}
