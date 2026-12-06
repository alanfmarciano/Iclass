import { describe, expect, it } from 'vitest'
import { formatCount, plural, pluralWord } from './plural'

describe('[UC-TEXTO-001] plural da tela (contrato C11): número e palavra na forma certa', () => {
  it('singular só para 1 e -1; 0 e o resto no plural', () => {
    expect(plural(1, 'aluno', 'alunos')).toBe('1 aluno')
    expect(plural(-1, 'ponto', 'pontos')).toBe('-1 ponto')
    expect(plural(0, 'aluno', 'alunos')).toBe('0 alunos')
    expect(plural(2, 'questão', 'questões')).toBe('2 questões')
    expect(plural(1.5, 'hora', 'horas')).toBe('1,5 horas')
    expect(plural(0.5, 'hora', 'horas')).toBe('0,5 horas')
  })

  it('número no jeito do Brasil: milhar com ponto e decimal com vírgula', () => {
    expect(plural(1234, 'trecho', 'trechos')).toBe('1.234 trechos')
    expect(plural(1000000, 'pedido', 'pedidos')).toBe('1.000.000 pedidos')
    expect(plural(-12345.75, 'real', 'reais')).toBe('-12.345,75 reais')
    expect(plural(999, 'item', 'itens')).toBe('999 itens')
    expect(formatCount(-0)).toBe('0')
    expect(formatCount(1e21)).toBe('1e+21')
  })

  it('número em texto vale como número; o que não é número vale 0 (nunca NaN na tela)', () => {
    expect(plural('1', 'aluno', 'alunos')).toBe('1 aluno')
    expect(plural(' 3 ', 'aluno', 'alunos')).toBe('3 alunos')
    for (const value of [null, undefined, NaN, Infinity, -Infinity, '', '  ', 'abc', {}, Symbol('x')]) {
      expect(plural(value, 'aluno', 'alunos')).toBe('0 alunos')
    }
  })

  it('{ zero } troca o texto inteiro quando a contagem é 0', () => {
    expect(plural(0, 'entrega', 'entregas', { zero: 'Nenhuma entrega' })).toBe('Nenhuma entrega')
    expect(plural(null, 'entrega', 'entregas', { zero: 'Nenhuma entrega' })).toBe('Nenhuma entrega')
    expect(plural(1, 'entrega', 'entregas', { zero: 'Nenhuma entrega' })).toBe('1 entrega')
    expect(plural(0, 'entrega', 'entregas', { zero: '' })).toBe('0 entregas')
    expect(plural(0, 'entrega', 'entregas', null)).toBe('0 entregas')
  })

  it('pluralWord devolve só a forma certa, para frases com o verbo junto', () => {
    expect(pluralWord(1, 'Ela continua', 'Elas continuam')).toBe('Ela continua')
    expect(pluralWord(2, 'Ela continua', 'Elas continuam')).toBe('Elas continuam')
    expect(pluralWord(0, 'foi apagado', 'foram apagados')).toBe('foram apagados')
  })

  it('as duas formas são obrigatórias: sem elas, erro de programação (nada de plural inventado)', () => {
    expect(() => plural(2, 'aluno')).toThrow(TypeError)
    expect(() => pluralWord(2, undefined, 'alunos')).toThrow(TypeError)
  })
})
