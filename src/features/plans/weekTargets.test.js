import { describe, expect, it } from 'vitest'
import {
  exerciseForDate,
  exerciseForWeek,
  hasWeekTargets,
  isFreeWeight,
  normalizeWeekTargets,
  planWeekFor,
  setWeekEffort,
  setWeekValue,
  weekSummaries,
} from './weekTargets'
import { dbExToUIEx, pseToRir, uiExToDBEx } from './helpers'

const row = {
  suggested_sets: 4,
  suggested_reps: '3',
  suggested_weights: '70',
  suggested_weight: '70',
  suggested_pse: '6',
  week_targets: { 2: { reps: '4', pse: '7' }, 4: { sets: '3', kg: '60', pse: '5' } },
}

describe('planWeekFor', () => {
  it('cuenta 7 días desde el inicio, sin pasar de la última semana', () => {
    expect(planWeekFor('2026-12-30', '2026-12-30', 4)).toBe(1)
    expect(planWeekFor('2026-12-30', '2027-01-05', 4)).toBe(1)
    expect(planWeekFor('2026-12-30', '2027-01-06', 4)).toBe(2)
    expect(planWeekFor('2026-12-30', '2027-06-01', 4)).toBe(4)
    expect(planWeekFor('2026-12-30', '2026-12-01', 4)).toBe(1)
  })
  it('sin inicio o sin duración no hay semana', () => {
    expect(planWeekFor(null, '2026-12-30', 4)).toBeNull()
    expect(planWeekFor('2026-12-30', '2026-12-30', null)).toBeNull()
  })
})

describe('exerciseForWeek', () => {
  it('un plan sin semanas devuelve la misma fila', () => {
    const plain = { ...row, week_targets: {} }
    expect(exerciseForWeek(plain, 3)).toBe(plain)
    expect(exerciseForWeek({ ...row, week_targets: undefined }, 2).suggested_weight).toBe('70')
  })
  it('la semana sin cambios es igual a la semana 1', () => {
    expect(exerciseForWeek(row, 1)).toBe(row)
    expect(exerciseForWeek(row, 3)).toBe(row)
  })
  it('toma de la semana 1 lo que no cambia y deja libres los kilos vacíos', () => {
    expect(exerciseForWeek(row, 2)).toMatchObject({
      suggested_sets: 4,
      suggested_reps: '4',
      suggested_pse: '7',
      suggested_weights: null,
      suggested_weight: null,
    })
    expect(exerciseForWeek(row, 4)).toMatchObject({
      suggested_sets: 3,
      suggested_reps: '3',
      suggested_weights: '60',
      suggested_pse: '5',
    })
  })
  it('el % del máximo sí se arrastra', () => {
    const pct = {
      weight_mode: 'pct_1rm',
      pct_1rm: 70,
      week_targets: { 2: { pse: '8' }, 3: { pct: '80' } },
    }
    expect(exerciseForWeek(pct, 2).pct_1rm).toBe(70)
    expect(exerciseForWeek(pct, 3).pct_1rm).toBe(80)
  })
  it('resuelve por fecha', () => {
    const at = (date) =>
      exerciseForDate(row, { startDate: '2026-12-30', durationWeeks: 4, date }).suggested_pse
    expect(at('2026-12-31')).toBe('6')
    expect(at('2027-01-07')).toBe('7')
  })
})

describe('edición', () => {
  it('vaciar el último valor borra la semana', () => {
    const one = setWeekValue({}, 2, 'reps', '5')
    expect(one).toEqual({ 2: { reps: '5' } })
    expect(isFreeWeight(one, 2)).toBe(true)
    expect(setWeekValue(one, 2, 'reps', '')).toEqual({})
  })
  it('descarta semanas y valores que no sirven', () => {
    expect(
      normalizeWeekTargets({ 1: { reps: '3' }, x: { reps: '3' }, 3: { reps: ' ', otro: 1 } })
    ).toEqual({})
    expect(normalizeWeekTargets(null)).toEqual({})
  })
  it('las semanas fuera de la duración no cuentan', () => {
    expect(hasWeekTargets({ 5: { pse: '8' } }, 4)).toBe(false)
    expect(hasWeekTargets({ 5: { pse: '8' } }, 5)).toBe(true)
  })
  it('el esfuerzo de la semana va solo a los ejercicios de fuerza', () => {
    const blocks = {
      day_a: [
        { block_type: 'strength', exercises: [{ suggested_pse: '', week_targets: {} }] },
        { block_type: 'circuit', exercises: [{}] },
      ],
      day_b: [{ block_type: 'strength', exercises: [{ week_targets: { 2: { reps: '5' } } }] }],
    }
    const s1 = setWeekEffort(blocks, ['day_a'], 1, '8')
    expect(s1.day_a[0].exercises[0].suggested_pse).toBe('8')
    const s2 = setWeekEffort(blocks, ['day_a', 'day_b'], 2, '9')
    expect(s2.day_a[0].exercises[0].week_targets).toEqual({ 2: { pse: '9' } })
    expect(s2.day_a[1]).toBe(blocks.day_a[1])
    expect(s2.day_b[0].exercises[0].week_targets).toEqual({ 2: { reps: '5', pse: '9' } })
  })
})

it('ida y vuelta a la base conserva las semanas', () => {
  const db = uiExToDBEx(dbExToUIEx({ exercise_id: 'e', ...row }), 'p', 'day_a', 0)
  expect(db.week_targets).toEqual(row.week_targets)
})

it('resume el mes', () => {
  expect(weekSummaries(row, 3)).toEqual([
    { week: 2, sets: 4, reps: '4', kg: null, pct: null, pse: '7' },
  ])
})

it('equivalencia PSE → RIR', () => {
  expect(pseToRir('8')).toBe('2')
  expect(pseToRir('Muy duro (7-9)')).toBe('1-3')
  expect(pseToRir('10')).toBe('0')
  expect(pseToRir('4')).toBe('')
  expect(pseToRir('')).toBe('')
})
