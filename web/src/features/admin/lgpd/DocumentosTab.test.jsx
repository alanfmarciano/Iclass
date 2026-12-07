import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 4, B8 (G5-S3b; ENG-16 e ACS-10): na aba Documentos de Privacidade (/lgpd), as caixas
// que rolam por dentro (a prévia do texto e o texto de uma versão publicada) entram na ordem do
// Tab e têm nome. Antes o axe acusava scrollable-region-focusable em /lgpd: quem usa só o
// teclado não conseguia rolar a prévia, e o leitor de tela não dizia o que era a caixa.
const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))

import { DocumentosTab } from './DocumentosTab'

const MODEL = '# Termos\n\nTexto do modelo de {{nome_fantasia}}.'

function kindData(kind, extra = {}) {
  const label = kind === 'termos' ? 'Termos de Uso' : 'Política de Privacidade'
  return {
    kind,
    label,
    current: { documentId: `modelo-2026.1:${kind}`, version: null, publishedAt: null, publishedBy: null, isModel: true, title: label },
    draft: { id: `rascunho_${kind}`, kind, title: label, markdown: MODEL, changeSummary: '', updatedAt: null, updatedBy: null, saved: false, sameAsCurrent: true, sameAsModel: true, hasModelNotice: false },
    preview: { markdown: `# ${label}\n\nTexto do modelo de Escola Alfa.`, unknownPlaceholders: [] },
    history: [],
    ...extra,
  }
}

const PUBLISHED = {
  current: { documentId: 'termos_v1', version: 1, publishedAt: '2026-03-10T15:00:00.000Z', publishedBy: 'admin@x.local', isModel: false, title: 'Termos de Uso' },
  history: [{ id: 'termos_v1', version: 1, title: 'Termos de Uso', changeSummary: 'Primeira', publishedAt: '2026-03-10T15:00:00.000Z', publishedBy: 'admin@x.local' }],
}

function documentsResponse() {
  return {
    success: true,
    markdownMax: 100000,
    modelNotice: 'Modelo de referência; não substitui orientação jurídica.',
    modelReviewHint: 'Revise este texto com a direção da escola.',
    placeholders: [{ key: 'nome_fantasia', label: 'Nome fantasia da escola' }],
    schools: [{ id: 'escola_a', name: 'Escola Alfa' }],
    school: { id: 'escola_a', name: 'Escola Alfa' },
    activeStudents: 3,
    documents: { termos: kindData('termos', PUBLISHED), privacidade: kindData('privacidade') },
  }
}

beforeEach(() => {
  mocks.get.mockReset(); mocks.post.mockReset()
  mocks.get.mockImplementation(async (path) => {
    if (path.startsWith('/api/admin/lgpd/documents/version')) {
      return { success: true, document: { id: 'termos_v1', version: 1, publishedAt: '2026-03-10T15:00:00.000Z', publishedBy: 'admin@x.local' }, preview: { markdown: '# Termos de Uso\n\nTexto publicado da versão 1.' } }
    }
    if (path.startsWith('/api/admin/lgpd/documents')) return documentsResponse()
    throw new Error(`GET inesperado ${path}`)
  })
})
afterEach(() => { cleanup() })

describe('[UC-PRIMITIVO-013] Privacidade: a caixa que rola tem foco pelo teclado e nome', () => {
  it('a prévia é uma região com o nome do documento, na ordem do Tab, logo depois de "Atualizar prévia"', async () => {
    const user = userEvent.setup()
    render(<DocumentosTab />)
    const preview = await screen.findByRole('region', { name: 'Prévia do texto: Termos de Uso' })
    expect(preview).toHaveAttribute('tabindex', '0')
    expect(within(preview).getByTestId('legal-preview')).toHaveTextContent('Texto do modelo de Escola Alfa.')
    screen.getByRole('button', { name: 'Atualizar prévia' }).focus()
    await user.tab()
    expect(preview).toHaveFocus()
    // Trocar de documento troca o nome da caixa.
    await user.click(screen.getByRole('tab', { name: /Política de Privacidade/ }))
    expect(screen.getByRole('region', { name: 'Prévia do texto: Política de Privacidade' })).toHaveAttribute('tabindex', '0')
    expect(screen.queryByRole('region', { name: 'Prévia do texto: Termos de Uso' })).toBeNull()
  })

  it('o texto de uma versão publicada (no diálogo) também é região com nome e foco pelo teclado', async () => {
    const user = userEvent.setup()
    render(<DocumentosTab />)
    await user.click(await screen.findByRole('button', { name: 'Ver texto' }))
    const dialog = await screen.findByRole('dialog')
    const text = within(dialog).getByRole('region', { name: 'Texto da versão 1: Termos de Uso' })
    expect(text).toHaveAttribute('tabindex', '0')
    expect(within(text).getByTestId('legal-version-text')).toHaveTextContent('Texto publicado da versão 1.')
  })
})
