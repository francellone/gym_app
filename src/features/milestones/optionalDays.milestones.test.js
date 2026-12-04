// v90 — días opcionales: suman (se festejan) y nunca restan (no entran en
// semana, racha ni plan). Ver features/plans/optionalDays.js.
import { describe, it, expect } from 'vitest'
import {
  buildBlocksBySection,
  computeLiveCandidates,
  computeLiveRevocations,
  toCelebration,
} from './celebrationModel'
import {
  closedSessionDates,
  closedExtraDates,
  detectExtraDayMilestone,
  buildWeekStatuses,
} from './milestoneRules'
import { getDynamicSections, suggestNextDay } from '@/features/plans/helpers'

const d = (s) => new Date(`${s}T12:00:00`)
// Plan 2 por semana: A y B obligatorios + C opcional.
const planExercises = [
  { id: 'x1', section: 'day_a', block_id: 'b1', order_index: 0 },
  { id: 'y1', section: 'day_b', block_id: 'b2', order_index: 0 },
  { id: 'z1', section: 'day_c', block_id: 'b3', order_index: 0 },
]
const planBlocks = [
  { id: 'b1', section: 'day_a', block_type: 'strength', order_index: 0 },
  { id: 'b2', section: 'day_b', block_type: 'strength', order_index: 1 },
  { id: 'b3', section: 'day_c', block_type: 'strength', order_index: 2 },
]
const blocksBySection = buildBlocksBySection(planExercises, planBlocks)
const activeDays = ['day_a', 'day_b', 'day_c']
const optionalDays = { day_c: { message: 'Dale' } }
const done = (pe, date) => ({
  plan_exercise_id: pe,
  logged_date: date,
  completed: true,
  status: 'done',
})
const assignment = {
  id: 'asg-1',
  plan_id: 'p1',
  start_date: '2026-11-30',
  expected_end_date: '2027-01-31',
  schedule_mode: 'flexible',
  status: 'active',
  plan: { sessions_per_week: 2, optional_days: optionalDays },
}

describe('fechas del plan vs fechas extra', () => {
  const logs = [done('x1', '2026-12-01'), done('z1', '2026-12-02'), done('y1', '2026-12-03')]
  it('el día opcional no cuenta como sesión del plan', () => {
    expect(closedSessionDates({ activeDays, optionalDays, blocksBySection, logs })).toEqual([
      '2026-12-01',
      '2026-12-03',
    ])
    // sin optionalDays, comportamiento de siempre
    expect(closedSessionDates({ activeDays, blocksBySection, logs })).toHaveLength(3)
  })
  it('las fechas extra son las del opcional completo', () => {
    expect(closedExtraDates({ activeDays, optionalDays, blocksBySection, logs })).toEqual([
      '2026-12-02',
    ])
    expect(closedExtraDates({ activeDays, blocksBySection, logs })).toEqual([])
  })
})

describe('hito de día extra', () => {
  it('solo en la transición a completo de un opcional, uno por fecha', () => {
    const base = { date: '2026-12-02', dayId: 'day_c', optionalIds: ['day_c'] }
    expect(
      detectExtraDayMilestone({
        ...base,
        prevStates: { day_c: 'open' },
        nextStates: { day_c: 'complete' },
      })
    ).toEqual({ kind: 'extra_day', periodKey: '2026-12-02', payload: { sections: ['day_c'] } })
    expect(
      detectExtraDayMilestone({ ...base, prevStates: {}, nextStates: { day_c: 'partial' } })
    ).toBeNull()
    expect(
      detectExtraDayMilestone({
        ...base,
        dayId: 'day_a',
        prevStates: {},
        nextStates: { day_a: 'complete' },
      })
    ).toBeNull()
  })

  it('completar el opcional no festeja semana aunque sea la segunda fecha', () => {
    const c = computeLiveCandidates({
      dayId: 'day_c',
      date: '2026-12-02',
      prevStates: { day_c: 'open' },
      nextStates: { day_c: 'complete' },
      assignment,
      blocksBySection,
      optionalDays,
      activity: { logs: [done('x1', '2026-12-01'), done('z1', '2026-12-02')], blockLogs: [] },
      today: d('2026-12-02'),
    })
    expect(c.map((x) => x.kind)).toEqual(['extra_day'])
  })

  it('A + extra no cierran la semana: falta B (no reemplaza)', () => {
    const c = computeLiveCandidates({
      dayId: 'day_a',
      date: '2026-12-03',
      prevStates: { day_a: 'open' },
      nextStates: { day_a: 'complete' },
      assignment,
      blocksBySection,
      optionalDays,
      activity: { logs: [done('z1', '2026-12-02'), done('x1', '2026-12-03')], blockLogs: [] },
      today: d('2026-12-03'),
    })
    expect(c.map((x) => x.kind)).toEqual(['day_complete'])
  })

  it('con A y B la semana se cierra igual que siempre', () => {
    const c = computeLiveCandidates({
      dayId: 'day_b',
      date: '2026-12-03',
      prevStates: { day_b: 'open' },
      nextStates: { day_b: 'complete' },
      assignment,
      blocksBySection,
      optionalDays,
      activity: {
        logs: [done('x1', '2026-12-01'), done('z1', '2026-12-02'), done('y1', '2026-12-03')],
        blockLogs: [],
      },
      today: d('2026-12-03'),
    })
    expect(c.map((x) => x.kind)).toEqual(['day_complete', 'week_complete'])
  })

  it('desmarcar el opcional revoca solo el día extra', () => {
    const r = computeLiveRevocations({
      date: '2026-12-02',
      prevStates: { day_c: 'complete' },
      nextStates: { day_c: 'open' },
      assignment,
      blocksBySection,
      optionalDays,
      activity: { logs: [], blockLogs: [] },
      today: d('2026-12-02'),
    })
    expect(r).toEqual([{ kind: 'extra_day', periodKey: '2026-12-02' }])
  })

  it('la celebración es una hoja con estrellitas', () => {
    const c = toCelebration({ id: 'm1', kind: 'extra_day', period_key: '2026-12-02', payload: {} })
    expect(c.level).toBe('sheet')
    expect(c.confettiShape).toBe('star')
    expect(c.titleKey).toBe('celebrations.extra.title')
  })
})

describe('racha', () => {
  it('marca con estrella la semana con día extra sin cambiar su estado', () => {
    const weeks = buildWeekStatuses({
      assignments: [assignment],
      closedDates: ['2026-12-01', '2026-12-03'],
      extraDates: ['2026-12-02'],
      fromDate: '2026-11-30',
      today: d('2026-12-08'),
    })
    expect(weeks[0]).toEqual({ weekKey: '2026-W49', status: 'complete', extra: true })
    expect(weeks[1].extra).toBeUndefined()
  })
})

describe('armador y día sugerido', () => {
  it('las secciones opcionales siguen a las obligatorias', () => {
    const s = getDynamicSections(2, true, 1)
    expect(s.map((x) => x.id)).toEqual(['activation', 'day_a', 'day_b', 'day_c'])
    expect(s.filter((x) => x.optional).map((x) => x.id)).toEqual(['day_c'])
    expect(getDynamicSections(7, false, 2)).toHaveLength(7)
  })

  it('nunca sugiere el opcional salvo que se esté cargando hoy', () => {
    const exSection = { x1: 'day_a', y1: 'day_b', z1: 'day_c' }
    const logsB = [{ logged_date: '2026-12-03', plan_exercise_id: 'y1' }]
    expect(suggestNextDay(activeDays, logsB, exSection, '2026-12-04', ['day_c'])).toBe('day_a')
    const logsC = [...logsB, { logged_date: '2026-12-04', plan_exercise_id: 'z1' }]
    expect(suggestNextDay(activeDays, logsC, exSection, '2026-12-04', ['day_c'])).toBe('day_c')
    // el extra de ayer no mueve el ciclo: después de A viene B
    const logsAC = [
      { logged_date: '2026-12-01', plan_exercise_id: 'x1' },
      { logged_date: '2026-12-02', plan_exercise_id: 'z1' },
    ]
    expect(suggestNextDay(activeDays, logsAC, exSection, '2026-12-04', ['day_c'])).toBe('day_b')
  })
})
