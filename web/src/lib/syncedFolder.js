// Aviso de pasta de dados dentro de uma pasta sincronizada com a internet (OneDrive, Google
// Drive, Dropbox; fase 4, D0c), com o nome do serviço que o servidor manda em
// storage.syncedFolderProvider (GET /api/admin/storage, cartão Armazenamento da tela Sistema).
//
// É o mesmo texto do aviso do console ao ligar o servidor (syncedFolderWarning de
// backend/utils/syncedFolder.js); test/backend/armazenamento.test.js confere os dois. Sem o
// nome do serviço, o texto geral, sem citar nenhum.
//
// Pendente na junção das faixas da trilha D (antes da J1): o cartão Armazenamento
// (web/src/features/admin/sistema/ArmazenamentoCard.jsx, da faixa 2) troca o texto fixo
// ONEDRIVE_WARNING por syncedFolderWarning(storage.syncedFolderProvider), com o caso
// [UC-SUPORTE-001] no teste do cartão. Até lá, com a pasta de dados no Google Drive ou no
// Dropbox, o cartão ainda diz "dentro do OneDrive".
//
//   syncedFolderWarning('Google Drive')
//   // 'A pasta de dados está dentro do Google Drive. Mova a pasta do IClass para fora do
//   //  Google Drive (ex.: C:\IClass) para evitar travas e cópias inconsistentes do banco.'
export function syncedFolderWarning(provider) {
  const where = provider ? `do ${provider}` : 'de uma pasta sincronizada com a internet'
  const outside = provider ? `do ${provider}` : 'dela'
  return `A pasta de dados está dentro ${where}. Mova a pasta do IClass para fora ${outside} (ex.: C:\\IClass) para evitar travas e cópias inconsistentes do banco.`
}
