// Menu "Mais ações" da linha do aluno no Monitor (fase 3, P3-S8: AVA-14). Desde a fase 4
// (C2; contrato C14 do G4: UXI-19) ele é o ActionMenu, o menu de ações por linha de todo o
// painel, que nasceu deste: o mesmo botão (aria-haspopup, aria-expanded), as mesmas teclas
// (setas, Home, End, letra, Esc e Tab) e o mesmo desenho em document.body com posição fixa
// junto ao botão (a tabela que rola de lado e o .app-enter com transform não o cortam nem
// o tiram do lugar). O nome fica para quem já importava o MonitorRowMenu.
export { ActionMenu as MonitorRowMenu } from '../../components/ui/ActionMenu'
