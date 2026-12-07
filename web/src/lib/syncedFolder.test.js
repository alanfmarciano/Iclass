import { describe, expect, it } from 'vitest'
import { syncedFolderWarning } from './syncedFolder'

describe('[UC-SUPORTE-001] aviso de pasta sincronizada da tela, com o nome do serviço', () => {
  it('Google Drive e Dropbox com o nome do serviço, no lugar do texto fixo do OneDrive', () => {
    expect(syncedFolderWarning('Google Drive')).toBe('A pasta de dados está dentro do Google Drive. Mova a pasta do IClass para fora do Google Drive (ex.: C:\\IClass) para evitar travas e cópias inconsistentes do banco.')
    expect(syncedFolderWarning('Dropbox')).toBe('A pasta de dados está dentro do Dropbox. Mova a pasta do IClass para fora do Dropbox (ex.: C:\\IClass) para evitar travas e cópias inconsistentes do banco.')
    expect(syncedFolderWarning('OneDrive')).toBe('A pasta de dados está dentro do OneDrive. Mova a pasta do IClass para fora do OneDrive (ex.: C:\\IClass) para evitar travas e cópias inconsistentes do banco.')
    expect(syncedFolderWarning('Google Drive')).not.toMatch(/OneDrive/)
  })

  it('sem o nome do serviço: o texto geral, sem citar nenhum', () => {
    for (const provider of [null, undefined, '']) {
      const text = syncedFolderWarning(provider)
      expect(text).toBe('A pasta de dados está dentro de uma pasta sincronizada com a internet. Mova a pasta do IClass para fora dela (ex.: C:\\IClass) para evitar travas e cópias inconsistentes do banco.')
      expect(text).not.toMatch(/OneDrive|Google|Dropbox|undefined|null/)
    }
  })
})
