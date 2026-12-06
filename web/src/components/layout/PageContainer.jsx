// Raiz de toda página do painel do instrutor (fase 4, F2c; contrato C3 do G4; UXI-13 e
// UXI-06). Antes cada página escolhia a própria largura (max-w-3xl, 4xl, 5xl, 6xl, 7xl,
// 1320px, 1500px ou nenhuma) e se centralizava com mx-auto: o título pulava de lugar ao
// trocar de tela (x=312 no Dashboard, 344 na Biblioteca, 408 em Avisos a 1440 px).
// Agora há três tamanhos, todos alinhados à esquerda dentro do mesmo quadro de 1500 px,
// e o título começa sempre no mesmo ponto:
// - leitura: formulários e textos (max-w-4xl, 896 px);
// - padrao: listas e telas mistas (max-w-6xl, 1152 px), o padrão;
// - largo: tabelas e quadros largos (o quadro inteiro, 1500 px).
// O quadro só se centraliza quando a área da página passa de 1500 px (monitor grande), e
// mesmo assim igual em todas as telas. Página nova já nasce com <PageContainer> na raiz;
// a guarda em PageContainer.test.jsx reprova a página do painel cuja raiz não é ele (e,
// com isso, max-w com mx-auto na raiz). className leva o espaçamento da página
// (space-y-6, pb-28...), nunca largura nem centralização.
export const PAGE_CONTAINER_SIZES = Object.freeze({
  leitura: 'max-w-4xl',
  padrao: 'max-w-6xl',
  largo: 'max-w-[1500px]',
})

export const PAGE_CONTAINER_DEFAULT_SIZE = 'padrao'

export function pageContainerSize(size) {
  return Object.prototype.hasOwnProperty.call(PAGE_CONTAINER_SIZES, size) ? size : PAGE_CONTAINER_DEFAULT_SIZE
}

export function PageContainer({ size = PAGE_CONTAINER_DEFAULT_SIZE, className = '', children, ...rest }) {
  const resolved = pageContainerSize(size)
  return (
    <div className="mx-auto w-full max-w-[1500px]" data-page-frame="">
      <div {...rest} data-page-container={resolved} className={['w-full min-w-0', PAGE_CONTAINER_SIZES[resolved], className].filter(Boolean).join(' ')}>
        {children}
      </div>
    </div>
  )
}
