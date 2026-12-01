import { useEffect, useState } from 'react'
import { claimPageTitle, nextPageTitleId, releasePageTitle } from '../lib/pageTitle'

// Título da aba da tela montada (fase 4, AG12; contrato C-PAGETITLE; ACS-11): a aba mostra
// "Título · Escola" enquanto a tela estiver montada, e o título de antes quando ela sai.
// Regras de quem vence entre várias telas montadas e do texto em lib/pageTitle.js.
//
//   usePageTitle('Alunos')                 // "Alunos · Escola Técnica Modelo"
//   usePageTitle(exam ? `Prova: ${exam.title}` : '')   // vazio: vale o título da casca
//
// O id sai na primeira renderização, que vai da casca para dentro: a página dentro da
// casca (e a página nova depois de trocar de rota) tem id maior e vence, mesmo com os
// efeitos rodando de dentro para fora.
export function usePageTitle(title) {
  const [id] = useState(nextPageTitleId)
  useEffect(() => {
    claimPageTitle(id, title)
    return () => releasePageTitle(id)
  }, [id, title])
}
