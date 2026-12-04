import { describe, it, expect } from 'vitest'
import {
  normalizeOptionalDays,
  optionalDayIds,
  isOptionalDay,
  optionalCountOf,
  mandatoryDays,
  optionalDaysIn,
  optionalDayMessage,
  optionalIdsFor,
  buildOptionalDays,
} from './optionalDays'

describe('normalizeOptionalDays', () => {
  it('limpia claves inválidas y mensajes vacíos', () => {
    expect(
      normalizeOptionalDays({ day_c: { message: '  hola ' }, day_z: {}, day_d: { message: '' } })
    ).toEqual({ day_c: { message: 'hola' }, day_d: {} })
  })
  it('tolera null, arrays y JSON en texto', () => {
    expect(normalizeOptionalDays(null)).toEqual({})
    expect(normalizeOptionalDays([])).toEqual({})
    expect(normalizeOptionalDays('{"day_c":{}}')).toEqual({ day_c: {} })
    expect(normalizeOptionalDays('no')).toEqual({})
  })
})

describe('lectura', () => {
  const plan = { optional_days: { day_d: {}, day_c: { message: 'Dale' } } }
  it('ids en orden de día, desde el plan o desde el mapa', () => {
    expect(optionalDayIds(plan)).toEqual(['day_c', 'day_d'])
    expect(optionalDayIds(plan.optional_days)).toEqual(['day_c', 'day_d'])
    expect(optionalCountOf(plan)).toBe(2)
    expect(isOptionalDay(plan, 'day_c')).toBe(true)
    expect(isOptionalDay(plan, 'day_a')).toBe(false)
    expect(optionalDayMessage(plan, 'day_c')).toBe('Dale')
    expect(optionalDayMessage(plan, 'day_d')).toBeNull()
  })
  it('plan sin columna = sin opcionales', () => {
    expect(optionalDayIds({ id: 'x' })).toEqual([])
    expect(optionalDayIds(null)).toEqual([])
  })
  it('separa obligatorios y opcionales', () => {
    const days = ['day_a', 'day_b', 'day_c']
    expect(mandatoryDays(days, plan)).toEqual(['day_a', 'day_b'])
    expect(optionalDaysIn(days, plan)).toEqual(['day_c'])
  })
  it('si todo quedara opcional, todo cuenta como obligatorio', () => {
    expect(mandatoryDays(['day_c'], plan)).toEqual(['day_c'])
    expect(optionalDaysIn(['day_c'], plan)).toEqual([])
  })
})

describe('armador', () => {
  it('los opcionales siguen a los obligatorios', () => {
    expect(optionalIdsFor(2, 1)).toEqual(['day_c'])
    expect(optionalIdsFor(3, 2)).toEqual(['day_d', 'day_e'])
    expect(optionalIdsFor(6, 3)).toEqual(['day_g'])
    expect(optionalIdsFor(7, 1)).toEqual([])
    expect(optionalIdsFor(2, 0)).toEqual([])
  })
  it('conserva mensajes y guarda vacío el automático', () => {
    const isAuto = (t) => t === 'AUTO'
    expect(buildOptionalDays(2, 2, { day_c: 'Mío', day_d: 'AUTO', day_e: 'x' }, isAuto)).toEqual({
      day_c: { message: 'Mío' },
      day_d: {},
    })
  })
})
