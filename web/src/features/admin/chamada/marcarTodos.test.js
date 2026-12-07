import { describe, expect, it } from 'vitest'
import { avisoDoDesfazer, CAMPOS_DA_SITUACAO, desfazerTodos, marcarTodosNaTurma } from './marcarTodos'

// Fase 4, C8 (ajuste 1): o Desfazer do "Todos presente" volta só a situação dos alunos que
// ninguém mexeu depois. Antes ele punha de volta a tela inteira do primeiro clique e apagava
// a observação e a justificativa escritas com o aviso aberto. A tela está em
// ChamadaPage.test.jsx ([UC-CHAMADATECLA-111]).

const presente = { st: 'p', arrOrdem: null, arrHora: '', early: false, lvOrdem: null, lvHora: '' }
const linha = (extra = {}) => ({ ...presente, nota: '', showNota: false, just: { tipo: 'atestado', texto: '' }, ...extra })

describe('[UC-CHAMADATECLA-111] marcarTodos: o Desfazer volta só a situação, sem apagar o que foi escrito depois', () => {
  it('marca todos e guarda só os campos da situação de antes', () => {
    const ui = { ana: linha({ st: 'f' }), bia: linha({ st: 'a', arrOrdem: 2, nota: 'ônibus' }) }
    const r = marcarTodosNaTurma(ui, ['ana', 'bia'], 'p')
    expect(r.ui.ana).toEqual(linha())
    expect(r.ui.bia).toEqual(linha({ nota: 'ônibus' }))
    expect(Object.keys(r.desfazer.antes.bia)).toEqual([...CAMPOS_DA_SITUACAO])
    expect(r.desfazer.antes.bia).toEqual({ ...presente, st: 'a', arrOrdem: 2 })
    expect(ui.ana.st).toBe('f') // não muda o estado recebido
  })

  it('a observação e a justificativa escritas entre dois cliques continuam depois do Desfazer', () => {
    const ui = { ana: linha({ st: 'f' }), bia: linha({ st: 'j', just: { tipo: 'atestado', texto: '' } }) }
    const primeiro = marcarTodosNaTurma(ui, ['ana', 'bia'], 'p')
    const escrito = {
      ...primeiro.ui,
      ana: { ...primeiro.ui.ana, showNota: true, nota: 'chegou com atestado' },
      bia: { ...primeiro.ui.bia, just: { tipo: 'atestado', texto: 'consulta' } },
    }
    const segundo = marcarTodosNaTurma(escrito, ['ana', 'bia'], 'p', primeiro.desfazer)
    const r = desfazerTodos(segundo.ui, segundo.desfazer)
    expect(r.ui.ana).toEqual(linha({ st: 'f', showNota: true, nota: 'chegou com atestado' }))
    expect(r.ui.bia).toEqual(linha({ st: 'j', just: { tipo: 'atestado', texto: 'consulta' } }))
    expect(r).toMatchObject({ voltaram: 2, mantidos: 0 })
    expect(avisoDoDesfazer(r)).toBe('Marcações desfeitas: a chamada voltou ao que estava antes.')
  })

  it('o aluno mudado depois do "Todos presente" fica com a mudança; entre dois cliques, vale a mudança', () => {
    const ui = { ana: linha({ st: 'f' }), bia: linha({ st: 'a', arrHora: '08:10' }), caio: linha({ st: 'f' }) }
    const primeiro = marcarTodosNaTurma(ui, ['ana', 'bia', 'caio'], 'p')
    // Entre os cliques: bia virou justificada (o segundo clique a marca presente de novo).
    const meio = { ...primeiro.ui, bia: { ...primeiro.ui.bia, st: 'j' } }
    const segundo = marcarTodosNaTurma(meio, ['ana', 'bia', 'caio'], 'p', primeiro.desfazer)
    expect(segundo.desfazer.antes.ana).toEqual({ ...presente, st: 'f' })
    expect(segundo.desfazer.antes.bia).toEqual({ ...presente, st: 'j' })
    // Depois do segundo clique: caio saiu cedo.
    const depois = { ...segundo.ui, caio: { ...segundo.ui.caio, early: true, lvOrdem: 2 } }
    const r = desfazerTodos(depois, segundo.desfazer)
    expect(r.ui.ana.st).toBe('f')
    expect(r.ui.bia.st).toBe('j')
    expect(r.ui.caio).toMatchObject({ st: 'p', early: true, lvOrdem: 2 })
    expect(r).toMatchObject({ voltaram: 2, mantidos: 1 })
    expect(avisoDoDesfazer(r)).toBe('Marcações desfeitas: a chamada voltou ao que estava antes. O aluno que você mudou depois continua como está.')
    expect(avisoDoDesfazer({ mantidos: 3 })).toBe('Marcações desfeitas: a chamada voltou ao que estava antes. Os 3 alunos que você mudou depois continuam como estão.')
  })

  it('sem aviso aberto, nada muda', () => {
    const ui = { ana: linha() }
    expect(desfazerTodos(ui, null)).toEqual({ ui, voltaram: 0, mantidos: 0 })
  })
})
