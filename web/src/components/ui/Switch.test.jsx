import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Switch } from './Switch'

// Interruptor sempre com nome e visível (fase 4, B10 = G2-S1b e G5-S3b; UXA-21, ACS-10 e
// ENG-16; contrato C-PRIMITIVOS). Antes o botão role="switch" sem label não tinha nome (axe
// button-name 10 em /materiais) e o trilho desligado era o --surface-2, com 1,12:1 sobre o
// cartão (o "Bloqueado" quase sumia).
describe('[UC-PRIMITIVO-014] Switch com nome e contraste', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('com label, o nome é o texto ao lado; clique, Espaço e Enter trocam o estado', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const { rerender } = render(<Switch id="receber" checked={false} onChange={onChange} label="Receber mensagens de alunos" />)
    const chave = screen.getByRole('switch', { name: 'Receber mensagens de alunos' })
    expect(chave).toHaveAttribute('aria-checked', 'false')
    expect(chave).not.toHaveAttribute('aria-label')
    await user.click(chave)
    expect(onChange).toHaveBeenLastCalledWith(true)
    // Clicar no texto também troca (o <label> é do botão).
    await user.click(screen.getByText('Receber mensagens de alunos'))
    expect(onChange).toHaveBeenCalledTimes(2)
    rerender(<Switch id="receber" checked onChange={onChange} label="Receber mensagens de alunos" />)
    expect(chave).toHaveAttribute('aria-checked', 'true')
    chave.focus()
    await user.keyboard(' ')
    expect(onChange).toHaveBeenLastCalledWith(false)
    await user.keyboard('{Enter}')
    expect(onChange).toHaveBeenCalledTimes(4)
  })

  it('sem texto ao lado, o ariaLabel vira o nome do botão (sem aviso)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(<Switch checked={false} onChange={() => {}} ariaLabel="Liberar para a turma: Apostila de Unidade 1" />)
    const chave = screen.getByRole('switch', { name: 'Liberar para a turma: Apostila de Unidade 1' })
    expect(chave).toHaveAttribute('aria-label', 'Liberar para a turma: Apostila de Unidade 1')
    expect(warn).not.toHaveBeenCalled()
  })

  it('aceita aria-label e aria-labelledby no lugar do ariaLabel', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <>
        <Switch checked onChange={() => {}} aria-label="Mostrar arquivados" />
        <p id="titulo-mdns">Anunciar o nome na rede</p>
        <Switch checked={false} onChange={() => {}} aria-labelledby="titulo-mdns" />
      </>,
    )
    expect(screen.getByRole('switch', { name: 'Mostrar arquivados' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Anunciar o nome na rede' })).toBeInTheDocument()
    expect(warn).not.toHaveBeenCalled()
  })

  it('com label e ariaLabel, vale o texto da tela (o leitor lê o que se vê, WCAG 2.5.3)', () => {
    render(<Switch checked={false} onChange={() => {}} label="Fonte ampliada" ariaLabel="Outro nome" />)
    const chave = screen.getByRole('switch', { name: 'Fonte ampliada' })
    expect(chave).not.toHaveAttribute('aria-label')
  })

  it('sem nome nenhum avisa no console uma vez (não a cada render)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { rerender } = render(<Switch checked={false} onChange={() => {}} />)
    rerender(<Switch checked onChange={() => {}} />)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toMatch(/Switch sem nome: passe label ou ariaLabel/)
  })

  it('desligado (disabled) não troca; estado sempre true ou false', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Switch onChange={onChange} disabled ariaLabel="Liberar para a turma: Gabarito de Unidade 1" />)
    const chave = screen.getByRole('switch', { name: 'Liberar para a turma: Gabarito de Unidade 1' })
    // Sem checked (dado antigo sem o campo): desligado, nunca sem aria-checked.
    expect(chave).toHaveAttribute('aria-checked', 'false')
    expect(chave).toBeDisabled()
    await user.click(chave)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('trilho desligado com --switch-off, ligado com borda --primary-text e botão branco com borda (UXA-21, ACS-10)', () => {
    const { rerender } = render(<Switch checked={false} onChange={() => {}} label="Embaralhar questões" />)
    const chave = screen.getByRole('switch', { name: 'Embaralhar questões' })
    const botao = chave.querySelector('span')
    expect(chave).toHaveClass('bg-switch-off', 'border-switch-off', 'border', 'shrink-0')
    // O trilho de antes (1,12:1 sobre o cartão).
    expect(chave).not.toHaveClass('bg-surface-2')
    expect(botao).toHaveClass('bg-white', 'border', 'border-border-input', 'left-px', 'top-px')
    expect(botao).toHaveAttribute('aria-hidden', 'true')
    rerender(<Switch checked onChange={() => {}} label="Embaralhar questões" />)
    expect(chave).toHaveClass('bg-primary', 'border-[var(--primary-text)]')
    expect(chave).not.toHaveClass('bg-switch-off')
    expect(botao).toHaveClass('left-[17px]')
  })
})

// Toda chamada de <Switch> no código das telas tem nome: label, ariaLabel, aria-label ou
// aria-labelledby (contrato C-PRIMITIVOS: "Switch sempre com nome"). Antes, os interruptores
// de /materiais e da Liberação individual de /alunos não tinham nenhum.
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

function arquivosJsx(pasta) {
  return readdirSync(pasta, { withFileTypes: true }).flatMap((entrada) => {
    const caminho = join(pasta, entrada.name)
    if (entrada.isDirectory()) return arquivosJsx(caminho)
    return /\.jsx$/.test(entrada.name) && !/\.test\.jsx$/.test(entrada.name) ? [caminho] : []
  })
}

// Cada '<Switch ... />' (sempre fechado em si mesmo), com a linha onde começa.
function chamadasDoSwitch(texto) {
  const chamadas = []
  const padrao = /<Switch\b/g
  let achado
  while ((achado = padrao.exec(texto))) {
    const fim = texto.indexOf('/>', achado.index)
    chamadas.push({ linha: texto.slice(0, achado.index).split('\n').length, trecho: texto.slice(achado.index, fim === -1 ? undefined : fim + 2) })
  }
  return chamadas
}

describe('[UC-PRIMITIVO-015] todo Switch das telas tem nome', () => {
  it('nenhuma chamada de <Switch> sem label, ariaLabel, aria-label ou aria-labelledby', () => {
    const semNome = []
    let total = 0
    for (const arquivo of arquivosJsx(SRC)) {
      for (const { linha, trecho } of chamadasDoSwitch(readFileSync(arquivo, 'utf8'))) {
        total += 1
        if (!/\s(?:label|ariaLabel|aria-label|aria-labelledby)=/.test(trecho)) semNome.push(`${relative(SRC, arquivo)}:${linha}`)
      }
    }
    // A conta acha as chamadas de verdade (Materiais, Alunos, Turmas, Provas...).
    expect(total).toBeGreaterThan(20)
    expect(semNome).toEqual([])
  })

  it('a busca reconhece a chamada sem nome em várias linhas', () => {
    const exemplo = '<div>\n  <Switch\n    checked={on}\n    onChange={(v) => set(v)}\n  />\n  <Switch checked onChange={f} label="Com nome" />\n</div>'
    const chamadas = chamadasDoSwitch(exemplo)
    expect(chamadas).toHaveLength(2)
    expect(chamadas[0].linha).toBe(2)
    expect(chamadas[0].trecho).not.toMatch(/\slabel=/)
    expect(chamadas[1].trecho).toMatch(/\slabel=/)
  })
})
