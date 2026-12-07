// Menus suspensos do topo (menu da conta e lista do sino) fecham quando uma caixa que toma a
// tela abre por cima pelo teclado (fase 4, B5 ajuste 1: a paleta Ctrl+K "Ir para uma tela").
//
// O clique fora já fechava esses menus (mousedown no document); a tecla não passa por ali.
// Com o menu da conta aberto, o Ctrl+K abria a paleta por cima, o Esc da paleta não chegava ao
// menu, e o menu continuava aberto atrás dela (e, depois de escolher uma tela, aberto na tela
// nova, porque o topo não desmonta).
//
//   closeFloatingMenus()                          // quem abre a caixa por cima (CommandPalette)
//   useEffect(() => {                             // o menu, enquanto está aberto
//     if (!open) return undefined
//     return onCloseFloatingMenus(() => { ...; setOpen(false) })
//   }, [open])
//
// O pedido é síncrono: quando closeFloatingMenus() volta, cada menu já tirou o foco de dentro
// dele (devolvendo ao botão que o abre) e pediu para fechar. Assim quem abre a caixa guarda o
// botão como o lugar para devolver o foco depois. Os menus são chamados direto (uma lista,
// não um evento do window): o fechamento entra na mesma renderização da caixa que abre. Com um
// evento próprio, o React dava a ele prioridade normal e à tecla prioridade alta, e a paleta
// aparecia um instante antes de o menu sumir.

const handlers = new Set()

export function closeFloatingMenus() {
  for (const handler of [...handlers]) {
    try { handler() } catch { /* um menu com problema não impede os outros de fechar */ }
  }
}

// Escuta o pedido; devolve a função que para de escutar (para o retorno do useEffect).
export function onCloseFloatingMenus(handler) {
  if (typeof handler !== 'function') return () => {}
  handlers.add(handler)
  return () => { handlers.delete(handler) }
}
