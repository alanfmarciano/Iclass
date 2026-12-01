import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { clearAnnouncements } from '../lib/announce'

// O anunciador do leitor de tela (lib/announce.js, fase 4, AG12) guarda as regiões no
// <body>, fora do que o Testing Library desmonta: limpa o texto entre um teste e outro,
// para o aviso de um teste não aparecer no seguinte.
afterEach(() => {
  clearAnnouncements()
})
