import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditorLinkDialog, LINK_URL_MAX, normalizeLinkUrl } from './EditorLinkDialog'

afterEach(cleanup)

// Fase 4, AG8a (UXI-09 do G4-S7): o botão "Link" do Editor de conteúdo abria a caixa do
// navegador ("URL do link"), que aceitava qualquer coisa, inclusive endereço que o leitor
// apaga na hora de mostrar a apostila.
describe('[UC-CONFIRMACAO-002] Editor de conteúdo: endereço do link conferido no diálogo da tela', () => {
  it('aceita http(s), mailto, tel, âncora e caminho; completa domínio sem https e endereço com porta', () => {
    expect(normalizeLinkUrl('https://exemplo.com.br/pagina?x=1#topo')).toEqual({ url: 'https://exemplo.com.br/pagina?x=1#topo' })
    expect(normalizeLinkUrl('  http://192.168.0.10:3000/aluno  ')).toEqual({ url: 'http://192.168.0.10:3000/aluno' })
    expect(normalizeLinkUrl('mailto:nome@escola.com')).toEqual({ url: 'mailto:nome@escola.com' })
    expect(normalizeLinkUrl('tel:+5511999999999')).toEqual({ url: 'tel:+5511999999999' })
    expect(normalizeLinkUrl('#sec-introducao')).toEqual({ url: '#sec-introducao' })
    expect(normalizeLinkUrl('/uploads/anexo.pdf')).toEqual({ url: '/uploads/anexo.pdf' })
    expect(normalizeLinkUrl('./SA1/anexo.pdf')).toEqual({ url: './SA1/anexo.pdf' })
    expect(normalizeLinkUrl('SA1/anexo.pdf')).toEqual({ url: 'SA1/anexo.pdf' })
    expect(normalizeLinkUrl('anexo.pdf')).toEqual({ url: 'anexo.pdf' })
    expect(normalizeLinkUrl('www.youtube.com/watch?v=abc')).toEqual({ url: 'https://www.youtube.com/watch?v=abc' })
    expect(normalizeLinkUrl('exemplo.com.br/pagina')).toEqual({ url: 'https://exemplo.com.br/pagina' })
    expect(normalizeLinkUrl('gov.br')).toEqual({ url: 'https://gov.br' })
    expect(normalizeLinkUrl('//cdn.exemplo.com/arquivo.pdf')).toEqual({ url: 'https://cdn.exemplo.com/arquivo.pdf' })
    expect(normalizeLinkUrl('localhost:3000/editor')).toEqual({ url: 'http://localhost:3000/editor' })
  })

  it('recusa vazio, espaço, esquema que o leitor apaga, endereço incompleto e longo demais, com o motivo', () => {
    expect(normalizeLinkUrl('').error).toBe('Informe o endereço do link.')
    expect(normalizeLinkUrl('   ').error).toBe('Informe o endereço do link.')
    expect(normalizeLinkUrl(undefined).error).toBe('Informe o endereço do link.')
    expect(normalizeLinkUrl('https://exemplo.com/minha página').error).toMatch(/não pode ter espaços/)
    for (const bad of ['javascript:alert(1)', 'JavaScript:void(0)', 'data:text/html;base64,AAAA', 'vbscript:msgbox', 'file:///C:/aluno.txt', 'ftp://servidor/arquivo']) {
      expect(normalizeLinkUrl(bad).error, bad).toMatch(/não abre na apostila/)
    }
    expect(normalizeLinkUrl('https://').error).toMatch(/Endereço incompleto/)
    expect(normalizeLinkUrl('mailto:').error).toMatch(/Complete o endereço/)
    expect(normalizeLinkUrl('https://exemplo.com/"onmouseover=x').error).toMatch(/caracteres que não podem/)
    expect(normalizeLinkUrl(`https://exemplo.com/${'a'.repeat(LINK_URL_MAX)}`).error).toMatch(/no máximo 2000/)
  })

  it('o diálogo foca o endereço, mostra o erro no campo e só envia endereço válido (Enter também envia)', () => {
    const onSubmit = vi.fn()
    const onClose = vi.fn()
    render(<EditorLinkDialog open onClose={onClose} onSubmit={onSubmit} />)
    const dialog = screen.getByRole('dialog', { name: 'Inserir link' })
    const field = screen.getByRole('textbox', { name: 'Endereço do link' })
    expect(dialog).toContainElement(field)
    expect(field).toHaveFocus()
    expect(screen.queryByRole('textbox', { name: /Texto do link/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Inserir link' }))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('Informe o endereço do link.')
    expect(field.getAttribute('aria-describedby').split(' ')).toContain(screen.getByRole('alert').id)
    expect(field).toHaveAccessibleDescription(/Informe o endereço do link\. Exemplos: https:\/\/exemplo\.com\.br\/aula/)
    expect(field).toHaveFocus()

    fireEvent.change(field, { target: { value: 'javascript:alert(1)' } })
    expect(field).toHaveAttribute('aria-invalid', 'false')
    fireEvent.submit(field.closest('form'))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(/não abre na apostila/)

    fireEvent.change(field, { target: { value: 'www.exemplo.com.br' } })
    fireEvent.submit(field.closest('form'))
    expect(onSubmit).toHaveBeenCalledWith({ url: 'https://www.exemplo.com.br', text: '' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('sem texto selecionado pede o texto; com link existente abre para editar; Cancelar e Esc fecham sem enviar', () => {
    const onSubmit = vi.fn()
    const onClose = vi.fn()
    const { rerender } = render(<EditorLinkDialog open askText onClose={onClose} onSubmit={onSubmit} />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Endereço do link' }), { target: { value: 'https://exemplo.com' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Texto do link (opcional)' }), { target: { value: '  Página da escola  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Inserir link' }))
    expect(onSubmit).toHaveBeenLastCalledWith({ url: 'https://exemplo.com', text: 'Página da escola' })

    // Fechar e abrir de novo começa do zero (o endereço da vez anterior não fica no campo).
    rerender(<EditorLinkDialog open={false} askText onClose={onClose} onSubmit={onSubmit} />)
    rerender(<EditorLinkDialog open askText onClose={onClose} onSubmit={onSubmit} />)
    expect(screen.getByRole('textbox', { name: 'Endereço do link' })).toHaveValue('')
    expect(screen.getByRole('textbox', { name: 'Texto do link (opcional)' })).toHaveValue('')
    expect(screen.getByRole('textbox', { name: 'Texto do link (opcional)' })).toHaveAccessibleDescription('Em branco, o próprio endereço aparece como texto.')
    rerender(<EditorLinkDialog open={false} onClose={onClose} onSubmit={onSubmit} />)
    rerender(<EditorLinkDialog open initialUrl="/uploads/antigo.pdf" onClose={onClose} onSubmit={onSubmit} />)
    expect(screen.getByRole('dialog', { name: 'Editar link' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Endereço do link' })).toHaveValue('/uploads/antigo.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})
