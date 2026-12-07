import { cn } from '../../lib/cn'
// `as` permite renderizar o card como <button> quando ele for interativo,
// mantendo semântica e foco por teclado. Sem `as`, continua sendo uma <div>.
//
// Contrato C-PRIMITIVOS (fase 4, B7; ACS-04): cartão clicável é sempre as="button" ou
// as={Link} (ou tem um botão ou link de verdade dentro). O Card não vira botão sozinho
// quando recebe onClick: o cartão da Biblioteca, por exemplo, tem Editar, Copiar URL e
// Excluir dentro, e um botão por fora criaria botão dentro de botão. Cada tela troca o seu
// cartão (Biblioteca no A10, StudentCourseGate e Provas do aluno no C6, Avisos no B12) e a
// regra estática do B12 pega o que sobrar. Com as="button", o tipo padrão é "button" (o
// cartão dentro de um formulário não envia o formulário).
export function Card({ className, children, as: Tag = 'div', ...p }) {
  const typeProps = Tag === 'button' && p.type === undefined ? { type: 'button' } : null
  return <Tag className={cn('premium-card rounded-xl', className)} {...typeProps} {...p}>{children}</Tag>
}
export function CardHeader({ title, subtitle, action }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-3">
      <div>
        <h2 className="text-[1rem] font-semibold tracking-[-0.015em] text-text">{title}</h2>
        {subtitle && <p className="text-sm text-muted mt-0.5">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}
export function CardBody({ className, children }) { return <div className={cn('px-5 pb-5', className)}>{children}</div> }
