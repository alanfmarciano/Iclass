import { createElement as h, useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  acaoDaTecla, atalhosLigados, CHAMADA_ATALHOS_PREF, descreverLinha, efeitoDoAtalho, ehCampo, focoPerdido, situacaoFalada, useChamadaTeclado,
} from './useChamadaTeclado'

// Fase 4, C8 (G2-S8; ACS-15, ACS-04, ACS-X4): os atalhos da Chamada saíram do window e
// valem só com o foco numa linha da lista, com tabIndex móvel. A tela de verdade está em
// ChamadaPage.test.jsx; aqui, o hook numa lista mínima e as funções puras.

afterEach(cleanup)

// Uma lista com um botão de fora (o "tema"), e em cada linha um botão e um campo.
// desabilitarNaAcao imita o "Saiu cedo", que fica desabilitado depois de F ou J.
function Lista({ nomes: iniciais, ligado = true, onAcao, removerNaAcao = false, desabilitarNaAcao = false }) {
  const [nomes, setNomes] = useState(iniciais)
  const [desligados, setDesligados] = useState([])
  const acao = (indice, dados) => {
    onAcao?.(indice, dados, nomes[indice])
    if (removerNaAcao) setNomes((atual) => atual.filter((_, i) => i !== indice))
    if (desabilitarNaAcao) setDesligados((atual) => [...atual, nomes[indice]])
  }
  const { listaProps, linhaProps, linhaAtiva } = useChamadaTeclado({ total: nomes.length, ligado, onAcao: acao })
  return h('div', null,
    h('button', { type: 'button' }, 'Mudar para tema escuro'),
    h('p', { 'data-testid': 'ativa' }, String(linhaAtiva)),
    h('div', { ...listaProps, 'data-testid': 'lista' },
      nomes.map((nome, i) => h('div', { key: nome, role: 'group', 'aria-label': nome, ...linhaProps(i) },
        h('button', { type: 'button', disabled: desligados.includes(nome) }, `Falta de ${nome}`),
        h('input', { 'aria-label': `Observação de ${nome}` }),
      )),
    ),
  )
}

const linha = (nome) => screen.getByRole('group', { name: nome })

describe('[UC-CHAMADATECLA-101] useChamadaTeclado: tabIndex móvel e setas só dentro da lista', () => {
  it('só uma linha fica na ordem do Tab (a primeira ao abrir); ↓ ↑ Home End levam o foco de linha em linha', async () => {
    const user = userEvent.setup()
    render(h(Lista, { nomes: ['Ana', 'Bruno', 'Caio'] }))
    expect(linha('Ana')).toHaveAttribute('tabindex', '0')
    expect(linha('Bruno')).toHaveAttribute('tabindex', '-1')
    expect(linha('Caio')).toHaveAttribute('tabindex', '-1')

    await user.tab() // botão do tema
    await user.tab() // primeira linha (as outras estão fora do Tab)
    expect(linha('Ana')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(linha('Bruno')).toHaveFocus()
    expect(linha('Bruno')).toHaveAttribute('tabindex', '0')
    expect(linha('Ana')).toHaveAttribute('tabindex', '-1')
    await user.keyboard('{End}')
    expect(linha('Caio')).toHaveFocus()
    await user.keyboard('{ArrowDown}') // na última, fica
    expect(linha('Caio')).toHaveFocus()
    await user.keyboard('{Home}')
    expect(linha('Ana')).toHaveFocus()
    await user.keyboard('{ArrowUp}') // na primeira, fica
    expect(linha('Ana')).toHaveFocus()
  })

  it('o foco num botão de dentro da linha torna a linha a do Tab; ↓ a partir do botão vai para a próxima linha', async () => {
    const user = userEvent.setup()
    render(h(Lista, { nomes: ['Ana', 'Bruno', 'Caio'] }))
    await user.click(screen.getByRole('button', { name: 'Falta de Bruno' }))
    expect(screen.getByTestId('ativa')).toHaveTextContent('1')
    expect(linha('Bruno')).toHaveAttribute('tabindex', '0')
    await user.keyboard('{ArrowDown}')
    expect(linha('Caio')).toHaveFocus()
  })

  it('setas fora da lista (no botão do tema) não mexem em nada nem são bloqueadas', () => {
    render(h(Lista, { nomes: ['Ana', 'Bruno'] }))
    const tema = screen.getByRole('button', { name: 'Mudar para tema escuro' })
    tema.focus()
    const seta = fireEvent.keyDown(tema, { key: 'ArrowDown' })
    // Antes a Chamada chamava preventDefault nas setas da página inteira (a página não rolava).
    expect(seta).toBe(true)
    expect(tema).toHaveFocus()
    expect(screen.getByTestId('ativa')).toHaveTextContent('0')
  })
})

describe('[UC-CHAMADATECLA-102] useChamadaTeclado: letras só na linha, nunca em campo nem com Ctrl/Alt/Cmd, e a chave desliga tudo', () => {
  it('F com o foco na linha (ou num botão dela) chama a ação daquela linha; F com o foco fora da lista não chama nada', async () => {
    const user = userEvent.setup()
    const onAcao = vi.fn()
    render(h(Lista, { nomes: ['Ana', 'Bruno'], onAcao }))
    screen.getByRole('button', { name: 'Mudar para tema escuro' }).focus()
    await user.keyboard('{ArrowDown}f')
    fireEvent.keyDown(document.body, { key: 'f' })
    expect(onAcao).not.toHaveBeenCalled()

    linha('Bruno').focus()
    await user.keyboard('f')
    expect(onAcao).toHaveBeenLastCalledWith(1, { tipo: 'status', st: 'f' }, 'Bruno')
    screen.getByRole('button', { name: 'Falta de Ana' }).focus()
    await user.keyboard('J')
    expect(onAcao).toHaveBeenLastCalledWith(0, { tipo: 'status', st: 'j' }, 'Ana')
    await user.keyboard('s2n')
    expect(onAcao.mock.calls.slice(-3).map((call) => call[1])).toEqual([{ tipo: 'saiuCedo' }, { tipo: 'aula', ordem: 2 }, { tipo: 'observacao' }])
  })

  it('no campo da linha, com Ctrl, Alt ou Cmd, e com tecla que não é atalho, nada acontece e o navegador fica com a tecla', async () => {
    const user = userEvent.setup()
    const onAcao = vi.fn()
    render(h(Lista, { nomes: ['Ana', 'Bruno'], onAcao }))
    const campo = screen.getByRole('textbox', { name: 'Observação de Ana' })
    await user.click(campo)
    await user.keyboard('faltou{ArrowDown}')
    expect(campo).toHaveValue('faltou')
    expect(campo).toHaveFocus()
    const row = linha('Ana')
    row.focus()
    for (const tecla of [{ key: 'f', ctrlKey: true }, { key: 'p', metaKey: true }, { key: 'a', altKey: true }, { key: 'x' }, { key: '0' }, { key: 'ArrowDown', shiftKey: true }]) {
      expect(fireEvent.keyDown(row, tecla)).toBe(true)
    }
    expect(onAcao).not.toHaveBeenCalled()
    expect(row).toHaveFocus()
  })

  it('com a chave desligada, as linhas saem da ordem do Tab e nenhuma tecla é tratada', async () => {
    const user = userEvent.setup()
    const onAcao = vi.fn()
    render(h(Lista, { nomes: ['Ana', 'Bruno'], ligado: false, onAcao }))
    expect(linha('Ana')).not.toHaveAttribute('tabindex')
    expect(linha('Bruno')).not.toHaveAttribute('tabindex')
    await user.click(screen.getByRole('button', { name: 'Falta de Ana' }))
    await user.keyboard('f{ArrowDown}')
    expect(onAcao).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Falta de Ana' })).toHaveFocus()
  })

  it('a linha que sai da lista depois do atalho passa o foco para a que ficou no lugar dela', async () => {
    const user = userEvent.setup()
    render(h(Lista, { nomes: ['Ana', 'Bruno', 'Caio'], removerNaAcao: true }))
    linha('Bruno').focus()
    await user.keyboard('p')
    expect(screen.queryByRole('group', { name: 'Bruno' })).not.toBeInTheDocument()
    expect(linha('Caio')).toHaveFocus()
    await user.keyboard('p')
    expect(linha('Ana')).toHaveFocus()
    // A última linha sai: o foco fica na própria lista (antes caía no <body>).
    await user.keyboard('p')
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(screen.getByTestId('lista')).toHaveFocus()
  })

  it('a preferência ausente (banco antigo, conta que nunca mexeu) vale como ligada', () => {
    expect(CHAMADA_ATALHOS_PREF).toBe('chamada.atalhos')
    expect(atalhosLigados(undefined)).toBe(true)
    expect(atalhosLigados(true)).toBe(true)
    expect(atalhosLigados(false)).toBe(false)
  })
})

describe('[UC-CHAMADATECLA-110] useChamadaTeclado: o foco não cai no <body> quando o atalho desabilita ou esconde o botão em foco', () => {
  it('o atalho que desabilita o botão em foco devolve o foco à linha, e as teclas continuam funcionando', async () => {
    // Antes: Tab até "Saiu cedo" e F; o botão ficava desabilitado com o foco, o navegador o
    // mandava para o <body> e ↓ e as letras paravam até o próximo Tab.
    const user = userEvent.setup()
    const onAcao = vi.fn()
    render(h(Lista, { nomes: ['Ana', 'Bruno', 'Caio'], desabilitarNaAcao: true, onAcao }))
    const botao = screen.getByRole('button', { name: 'Falta de Bruno' })
    botao.focus()
    await user.keyboard('f')
    expect(botao).toBeDisabled()
    expect(linha('Bruno')).toHaveFocus()
    await user.keyboard('{ArrowDown}p')
    expect(linha('Caio')).toHaveFocus()
    expect(onAcao).toHaveBeenLastCalledWith(2, { tipo: 'status', st: 'p' }, 'Caio')
  })

  it('se o navegador tira o foco depois do atalho (no quadro seguinte), ele volta para a linha', async () => {
    const quadros = []
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => { quadros.push(fn); return quadros.length })
    try {
      const user = userEvent.setup()
      render(h(Lista, { nomes: ['Ana', 'Bruno'] }))
      const botao = screen.getByRole('button', { name: 'Falta de Bruno' })
      botao.focus()
      await user.keyboard('n')
      expect(botao).toHaveFocus() // o botão continua lá: nada a fazer agora
      botao.blur() // o que o Chrome faz com o botão que ficou escondido ou desabilitado
      expect(document.activeElement).toBe(document.body)
      quadros.splice(0).forEach((fn) => fn(0))
      expect(linha('Bruno')).toHaveFocus()
    } finally {
      raf.mockRestore()
    }
  })

  it('focoPerdido: fora da lista, sem foco ou num botão desabilitado da lista', () => {
    const lista = document.createElement('div')
    const botao = document.createElement('button')
    lista.appendChild(botao)
    document.body.appendChild(lista)
    expect(focoPerdido(lista, botao)).toBe(false)
    botao.disabled = true
    expect(focoPerdido(lista, botao)).toBe(true)
    expect(focoPerdido(lista, document.body)).toBe(true)
    expect(focoPerdido(lista, null)).toBe(true)
    lista.remove()
  })
})

describe('[UC-CHAMADATECLA-103] efeitoDoAtalho e situacaoFalada: o que cada atalho muda e o que o leitor de tela ouve', () => {
  const grade = [{ ordem: 1 }, { ordem: 2 }]
  const presente = { st: 'p', arrOrdem: null, arrHora: '', early: false, lvOrdem: null, lvHora: '', showNota: false }

  it('acaoDaTecla traduz as teclas e ignora campos', () => {
    const botao = document.createElement('button')
    const campo = document.createElement('input')
    expect(acaoDaTecla({ key: 'F', target: botao })).toEqual({ tipo: 'status', st: 'f' })
    expect(acaoDaTecla({ key: 'End', target: botao })).toEqual({ tipo: 'mover', para: 'ultima' })
    expect(acaoDaTecla({ key: '9', target: botao })).toEqual({ tipo: 'aula', ordem: 9 })
    expect(acaoDaTecla({ key: 'f', target: campo })).toBeNull()
    expect(acaoDaTecla({ key: 'f', target: botao, isComposing: true })).toBeNull()
    expect(acaoDaTecla({ key: 'Enter', target: botao })).toBeNull()
    expect(ehCampo(campo)).toBe(true)
    expect(ehCampo(botao)).toBe(false)
  })

  it('status: muda e limpa o que não vale mais; o mesmo status não muda nada', () => {
    const atrasado = { ...presente, st: 'a', arrOrdem: 2, early: true, lvOrdem: 2 }
    expect(efeitoDoAtalho(atrasado, { tipo: 'status', st: 'f' }, grade)).toEqual({
      patch: { st: 'f', arrOrdem: null, arrHora: '', early: false, lvOrdem: null, lvHora: '' },
      aviso: 'falta',
    })
    expect(efeitoDoAtalho(presente, { tipo: 'status', st: 'a' }, grade)).toEqual({ patch: { st: 'a' }, aviso: 'atrasado, sem a aula ou a hora da chegada' })
    expect(efeitoDoAtalho(presente, { tipo: 'status', st: 'p' }, grade)).toEqual({ patch: null, aviso: 'presente' })
  })

  it('saiu cedo e número da aula: valem só onde fazem sentido; aula que não existe no dia é recusada', () => {
    expect(efeitoDoAtalho(presente, { tipo: 'saiuCedo' }, grade)).toEqual({ patch: { early: true }, aviso: 'presente, saiu cedo, sem a aula ou a hora da saída' })
    expect(efeitoDoAtalho({ ...presente, st: 'f' }, { tipo: 'saiuCedo' }, grade)).toEqual({ patch: null, aviso: 'falta; a saída antecipada vale só para presente ou atrasado' })
    expect(efeitoDoAtalho({ ...presente, st: 'a' }, { tipo: 'aula', ordem: 2 }, grade)).toEqual({ patch: { arrOrdem: 2 }, aviso: 'atrasado, chegou na 2ª aula' })
    expect(efeitoDoAtalho({ ...presente, st: 'a', arrOrdem: 2 }, { tipo: 'aula', ordem: 2 }, grade).patch).toEqual({ arrOrdem: null })
    expect(efeitoDoAtalho({ ...presente, early: true }, { tipo: 'aula', ordem: 2 }, grade)).toEqual({ patch: { lvOrdem: 2 }, aviso: 'presente, saiu antes da 2ª aula' })
    // Antes, 9 numa turma de 2 aulas gravava a chegada na 9ª aula (falta nas duas).
    expect(efeitoDoAtalho({ ...presente, st: 'a' }, { tipo: 'aula', ordem: 9 }, grade)).toEqual({ patch: null, aviso: 'não há 9ª aula neste dia' })
    expect(efeitoDoAtalho(presente, { tipo: 'aula', ordem: 1 }, grade)).toEqual({ patch: null, aviso: 'presente; o número da aula vale para atrasado ou saiu cedo' })
    // O clique num botão de aula diz o campo: no atrasado que saiu cedo, a saída.
    const atrasadoSaiu = { ...presente, st: 'a', arrOrdem: 1, early: true }
    expect(efeitoDoAtalho(atrasadoSaiu, { tipo: 'aula', ordem: 2, campo: 'lvOrdem' }, grade)).toEqual({ patch: { lvOrdem: 2 }, aviso: 'atrasado, chegou na 1ª aula, saiu antes da 2ª aula' })
    expect(efeitoDoAtalho(atrasadoSaiu, { tipo: 'aula', ordem: 2 }, grade).patch).toEqual({ arrOrdem: 2 })
    expect(efeitoDoAtalho({ ...presente, early: true }, { tipo: 'aula', ordem: 2, campo: 'arrOrdem' }, grade).patch).toBeNull()
  })

  it('observação abre e fecha; no justificado, o texto vai no campo da justificativa', () => {
    expect(efeitoDoAtalho(presente, { tipo: 'observacao' })).toEqual({ patch: { showNota: true }, aviso: 'observação aberta' })
    expect(efeitoDoAtalho({ ...presente, showNota: true }, { tipo: 'observacao' })).toEqual({ patch: { showNota: false }, aviso: 'observação fechada' })
    expect(efeitoDoAtalho({ ...presente, st: 'j' }, { tipo: 'observacao' })).toEqual({ patch: null, aviso: 'justificado; escreva no campo da justificativa' })
    expect(efeitoDoAtalho(presente, { tipo: 'nada' })).toEqual({ patch: null, aviso: '' })
  })

  it('o nome da linha diz o aluno e a situação', () => {
    expect(descreverLinha('Ana Souza', presente)).toBe('Ana Souza, presente')
    expect(descreverLinha('Ana Souza', { ...presente, st: 'a', arrHora: '08:40', early: true, lvHora: '10:00' })).toBe('Ana Souza, atrasado, chegou às 08:40, saiu às 10:00')
    expect(situacaoFalada({})).toBe('presente')
  })
})
