// v90 — los días opcionales no cuentan en la asistencia del plan; se
// informan aparte. Todo mockeado.
import { describe, it, expect } from 'vitest'
import { buildReport } from './reportEngine'
import { buildClientContent } from './clientReportContent'

const OPT = { day_c: {} }
let n = 0
const log = (date, section) => ({
  id: `l-${++n}`,
  logged_date: date,
  actual_reps_jsonb: [10],
  plan: { plan_type: 'training', optional_days: OPT },
  plan_exercise: { section, exercise: { id: 'ex-1', name: 'Sentadilla' } },
})

describe('informe con días opcionales', () => {
  const r = buildReport({
    from: '2026-08-03',
    to: '2026-08-16',
    logs: [
      log('2026-08-03', 'day_a'),
      log('2026-08-04', 'day_c'), // solo extra
      log('2026-08-05', 'day_b'),
      log('2026-08-05', 'day_c'), // extra el mismo día que B
      log('2026-08-10', 'day_a'),
    ],
  })

  it('el extra no suma días entrenados ni días completos', () => {
    expect(r.attendance.daysTrained).toBe(3)
    expect(r.attendance.fullDays).toBe(3)
    expect(r.attendance.extraDays).toBe(1)
  })

  it('semanas con extra sobre las semanas del período', () => {
    expect(r.attendance.extraWeeks).toBe(1)
    expect(r.attendance.weeksCount).toBe(2)
  })

  it('el informe para la persona suma el punto de días extra', () => {
    const c = buildClientContent(r)
    const p = c.points.find((x) => x.id === 'extraDays')
    expect(p.params).toEqual({ withExtra: 1, weeks: 2 })
  })
})
