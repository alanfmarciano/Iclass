// Fase 4, AG9c: a ponte de progresso da página web (paginaWebProgresso.js).
// [UC-MATERIAL-105] só o formato fechado vale; a porta aceita os ids declarados, uma vez
//   cada, com limite por minuto e de itens; a gravação lê o progresso atual e mescla na
//   chave da unidade mostrada ('<chave>#itens' para seção e atividade, que sai quando a
//   unidade é concluída), numa fila só com o "Concluir unidade" do leitor.
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import {
  PROGRESSO_MAX_ITENS, PROGRESSO_POR_MINUTO, concludeUnit, createProgressGate, createProgressSaver, itemsKey, itemsSummary, mergeProgress, parseProgressMessage,
} from './paginaWebProgresso'

const msg = (tipo, id, extra = {}) => ({ iclass: 'progresso', v: 1, tipo, id, ...extra })

describe('[UC-MATERIAL-105] parseProgressMessage: só o formato fechado', () => {
  it('aceita os três tipos com id no padrão', () => {
    expect(parseProgressMessage(msg('secao-vista', 'intro'))).toEqual({ tipo: 'secao-vista', id: 'intro' })
    expect(parseProgressMessage(msg('atividade-concluida', 'q:1.a_b-c'))).toEqual({ tipo: 'atividade-concluida', id: 'q:1.a_b-c' })
    expect(parseProgressMessage(msg('apostila-concluida', 'x'.repeat(100)))).toEqual({ tipo: 'apostila-concluida', id: 'x'.repeat(100) })
  })

  it('recusa o resto: outro formato, chave a mais, versão, tipo, id fora do padrão, getter, objeto de classe', () => {
    const getter = msg('secao-vista', 'a')
    Object.defineProperty(getter, 'id', { get: () => 'a', enumerable: true })
    class Falsa { constructor() { Object.assign(this, msg('secao-vista', 'a')) } }
    const bad = [
      null, undefined, 'progresso', 42, ['progresso'], {},
      msg('secao-vista', 'a', { chave: 'Apostila_X' }),
      { ...msg('secao-vista', 'a'), v: 2 }, { ...msg('secao-vista', 'a'), v: '1' },
      { ...msg('secao-vista', 'a'), iclass: 'outro' },
      msg('concluir-tudo', 'a'), msg('secao-vista', ''), msg('secao-vista', 'com espaço'), msg('secao-vista', 'x'.repeat(101)),
      msg('secao-vista', 'á'), msg('secao-vista', '../a/b'), msg('secao-vista', 7),
      getter, new Falsa(),
    ]
    bad.forEach((data) => expect(parseProgressMessage(data)).toBeNull())
    expect(parseProgressMessage(Object.assign(Object.create(null), msg('secao-vista', 'a')))).toEqual({ tipo: 'secao-vista', id: 'a' })
  })

  it('aceita o objeto simples de outra janela (o quadro de fora monta a mensagem na janela dele)', () => {
    const outra = runInNewContext("({ iclass: 'progresso', v: 1, tipo: 'atividade-concluida', id: 'ohm-1' })")
    expect(Object.getPrototypeOf(outra)).not.toBe(Object.prototype)
    expect(parseProgressMessage(outra)).toEqual({ tipo: 'atividade-concluida', id: 'ohm-1' })
    const classe = runInNewContext("class F { constructor() { Object.assign(this, { iclass: 'progresso', v: 1, tipo: 'secao-vista', id: 'a' }) } }; new F()")
    expect(parseProgressMessage(classe)).toBeNull()
    expect(parseProgressMessage(runInNewContext("[1]"))).toBeNull()
    expect(parseProgressMessage(runInNewContext("new Map()"))).toBeNull()
  })
})

describe('[UC-MATERIAL-105] createProgressGate', () => {
  it('só os ids declarados, uma vez cada; apostila-concluida vale uma vez, qualquer id', () => {
    const accept = createProgressGate({ secoes: ['intro', 'fim'], atividades: ['ohm-1'] })
    expect(accept(msg('secao-vista', 'intro'))).toEqual({ tipo: 'secao-vista', id: 'intro' })
    expect(accept(msg('secao-vista', 'intro'))).toBeNull()
    expect(accept(msg('secao-vista', 'outra'))).toBeNull()
    expect(accept(msg('atividade-concluida', 'intro'))).toBeNull()
    expect(accept(msg('atividade-concluida', 'ohm-1'))).toEqual({ tipo: 'atividade-concluida', id: 'ohm-1' })
    expect(accept(msg('apostila-concluida', 'qualquer'))).toEqual({ tipo: 'apostila-concluida', id: 'qualquer' })
    expect(accept(msg('apostila-concluida', 'outro'))).toBeNull()
  })

  it('sem lista declarada, só apostila-concluida', () => {
    const accept = createProgressGate({})
    expect(accept(msg('secao-vista', 'intro'))).toBeNull()
    expect(accept(msg('atividade-concluida', 'a'))).toBeNull()
    expect(accept(msg('apostila-concluida', 'fim'))).toEqual({ tipo: 'apostila-concluida', id: 'fim' })
  })

  it('limite por minuto (janela que anda) e limite de itens no total', () => {
    let now = 0
    const secoes = Array.from({ length: 100 }, (_, i) => `s${i}`)
    const accept = createProgressGate({ secoes, now: () => now })
    for (let i = 0; i < PROGRESSO_POR_MINUTO; i += 1) expect(accept(msg('secao-vista', `s${i}`))).not.toBeNull()
    expect(accept(msg('secao-vista', 's99'))).toBeNull()
    now = 60 * 1000
    expect(accept(msg('secao-vista', 's99'))).not.toBeNull()
    const small = createProgressGate({ secoes, maxItens: 3, porMinuto: 100 })
    expect(['s1', 's2', 's3', 's4'].map((id) => !!small(msg('secao-vista', id)))).toEqual([true, true, true, false])
  })
})

describe('[UC-MATERIAL-105] mergeProgress e itemsSummary', () => {
  it('apostila-concluida marca a unidade; seção e atividade vão para a companheira', () => {
    const current = { Apostila_A: false, Apostila_B: true }
    expect(mergeProgress(current, 'Apostila_A', { tipo: 'apostila-concluida', id: 'x' })).toEqual({ Apostila_A: true, Apostila_B: true })
    expect(mergeProgress({ Apostila_A: true }, 'Apostila_A', { tipo: 'apostila-concluida', id: 'x' })).toBeNull()
    const one = mergeProgress(current, 'Apostila_A', { tipo: 'secao-vista', id: 'intro' })
    expect(one).toEqual({ ...current, 'Apostila_A#itens': ['secao:intro'] })
    const two = mergeProgress(one, 'Apostila_A', { tipo: 'atividade-concluida', id: 'ohm-1' })
    expect(two['Apostila_A#itens']).toEqual(['secao:intro', 'atividade:ohm-1'])
    expect(mergeProgress(two, 'Apostila_A', { tipo: 'secao-vista', id: 'intro' })).toBeNull()
    // A unidade não fica concluída por seção ou atividade (uma lista na chave dela contaria
    // como concluída na Início, no boletim e no painel).
    expect(two.Apostila_A).toBe(false)
    expect(itemsKey('Apostila_A')).toBe('Apostila_A#itens')
    // Concluída: a companheira sai; depois, seção nova não volta a criar a lista.
    const done = mergeProgress(two, 'Apostila_A', { tipo: 'apostila-concluida', id: 'fim' })
    expect(done).toEqual({ Apostila_A: true, Apostila_B: true })
    expect(mergeProgress(done, 'Apostila_A', { tipo: 'secao-vista', id: 'outra' })).toBeNull()
  })

  it('concludeUnit: o "Concluir unidade" tira a companheira; desmarcar só põe false', () => {
    const map = { A: false, 'A#itens': ['secao:intro'], B: true }
    expect(concludeUnit(map, 'A', true)).toEqual({ A: true, B: true })
    expect(concludeUnit({ A: true, B: true }, 'A', true)).toBeNull()
    expect(concludeUnit({ A: true, 'A#itens': ['secao:x'] }, 'A', true)).toEqual({ A: true })
    expect(concludeUnit({ A: true, B: true }, 'A', false)).toEqual({ A: false, B: true })
    expect(concludeUnit({ A: false }, 'A', false)).toBeNull()
    expect(concludeUnit({}, 'A#x', true)).toBeNull()
    expect(concludeUnit({}, '', true)).toBeNull()
  })

  it('chave inválida ou longa demais para a companheira não grava; lista cheia para', () => {
    expect(mergeProgress({}, '', { tipo: 'secao-vista', id: 'a' })).toBeNull()
    expect(mergeProgress({}, 'A#b', { tipo: 'apostila-concluida', id: 'a' })).toBeNull()
    expect(mergeProgress({}, 'k'.repeat(195), { tipo: 'secao-vista', id: 'a' })).toBeNull()
    expect(mergeProgress({}, 'k'.repeat(195), { tipo: 'apostila-concluida', id: 'a' })).toEqual({ ['k'.repeat(195)]: true })
    const full = { 'A#itens': Array.from({ length: PROGRESSO_MAX_ITENS }, (_, i) => `secao:s${i}`) }
    expect(mergeProgress(full, 'A', { tipo: 'secao-vista', id: 'nova' })).toBeNull()
  })

  it('itemsSummary conta só os ids declarados', () => {
    const map = { 'A#itens': ['secao:intro', 'secao:velha', 'atividade:ohm-1'] }
    expect(itemsSummary(map, 'A', { secoes: ['intro', 'fim'], atividades: ['ohm-1'] })).toEqual({ secoes: { feitas: 1, total: 2 }, atividades: { feitas: 1, total: 1 } })
    expect(itemsSummary({}, 'A', {})).toEqual({ secoes: { feitas: 0, total: 0 }, atividades: { feitas: 0, total: 0 } })
    expect(itemsSummary({ A: true }, 'A', { secoes: ['intro', 'fim'], atividades: ['ohm-1'] })).toEqual({ secoes: { feitas: 2, total: 2 }, atividades: { feitas: 1, total: 1 } })
  })
})

describe('[UC-MATERIAL-105] createProgressSaver: lê o atual e mescla, um de cada vez', () => {
  it('cada gravação lê o servidor de novo (outra aba gravou no meio) e não apaga nada', async () => {
    const server = { Apostila_X: true }
    const get = vi.fn(async () => ({ ...server }))
    const post = vi.fn(async (email, map) => { Object.keys(server).forEach((k) => delete server[k]); Object.assign(server, map) })
    const save = createProgressSaver({ get, post })
    const item = (tipo, id) => (map) => mergeProgress(map, 'Apostila_A', { tipo, id })
    const first = save('ana@x', item('secao-vista', 'intro'))
    server.Apostila_Y = true // outra aba, antes da segunda gravação
    const second = save('ana@x', item('atividade-concluida', 'ohm-1'))
    // O "Concluir unidade" de outra unidade entra na mesma fila e não apaga a lista.
    const third = save('ana@x', (map) => concludeUnit(map, 'Apostila_Z', true))
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(await third).toBe(true)
    expect(server).toEqual({ Apostila_X: true, Apostila_Y: true, Apostila_Z: true, 'Apostila_A#itens': ['secao:intro', 'atividade:ohm-1'] })
    expect(await save('ana@x', item('secao-vista', 'intro'))).toBe(false)
    expect(post).toHaveBeenCalledTimes(3)
  })

  it('uma falha não trava a fila', async () => {
    const get = vi.fn().mockRejectedValueOnce(new Error('rede')).mockResolvedValue({})
    const post = vi.fn(async () => {})
    const save = createProgressSaver({ get, post })
    const done = (map) => mergeProgress(map, 'U', { tipo: 'apostila-concluida', id: 'x' })
    await expect(save('a', done)).rejects.toThrow('rede')
    await expect(save('a', done)).resolves.toBe(true)
  })
})
