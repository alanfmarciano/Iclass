import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { clearAnnouncements } from '../lib/announce'

// O anunciador do leitor de tela (lib/announce.js, fase 4, AG12) guarda as regiões no
// <body>, fora do que o Testing Library desmonta. Entre um teste e outro, cancela o aviso
// pendente e tira as regiões do <body>: nem o texto nem a região vazia (role=status ou
// role=alert) passam para o teste seguinte, onde um getByRole('status') sem nome acharia
// dois elementos. Dentro de um mesmo teste, a região existe depois do primeiro announce.
afterEach(() => {
  clearAnnouncements({ removeRegions: true })
})
