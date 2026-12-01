// Perfis de importação de material de fora (fase 4, AG9a / G3-L1b).
//
// Cada perfil descreve, só com dados, como uma escola organiza a pasta de uma unidade:
// nomes da ficha, padrão das pastas de módulo, pastas de imagens, anexos e simuladores,
// a versão do professor, os tipos de capacidades e os rótulos do relatório. O planejador
// (ucPackagePlan.js) é o mesmo para todos. Perfil novo: um arquivo nesta pasta com os
// campos do primeiro (unidadeCurricular.js) e uma linha na lista abaixo.
import unidadeCurricular from './unidadeCurricular.js'

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}

export const IMPORT_PROFILES = deepFreeze([unidadeCurricular])

// O perfil que a importação usa quando ninguém escolhe outro.
export const DEFAULT_PROFILE = IMPORT_PROFILES[0]

export function profileById(id) {
  return IMPORT_PROFILES.find((profile) => profile.id === id) || null
}
