/**
 * Check-in semanal automático (v83): piezas puras y llamadas a la base.
 * Todo mockeado: ningún test toca la base.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createSupabaseMock, resetSupabaseMock } from '@/test/mocks/supabase'

const supabaseMock = createSupabaseMock()
vi.mock('@/lib/supabase', () => ({ supabase: supabaseMock, supabaseIsolated: supabaseMock }))

const {
  countTemplateQuestions,
  exceedsWeeklyLimit,
  localMidnightISO,
  isCheckinEraWeekEvent,
  isAutoTrigger,
  requestMyCheckin,
  syncMyTimezone,
} = await import('./checkin')

beforeEach(() => {
  resetSupabaseMock(supabaseMock)
})

describe('exceedsWeeklyLimit (v92)', () => {
  const withN = (n) => ({
    modules: [
      {
        questions: [
          { id: 'weekly_feeling' },
          ...Array.from({ length: n }, (_, i) => ({ id: `q${i}` })),
          { id: 'weekly_comment' },
        ],
      },
    ],
  })
  it('4 preguntas propias entran, 5 no; las fijas no cuentan', () => {
    expect(exceedsWeeklyLimit(withN(4))).toBe(false)
    expect(exceedsWeeklyLimit(withN(5))).toBe(true)
    expect(exceedsWeeklyLimit(null)).toBe(false)
  })
})

describe('countTemplateQuestions', () => {
  it('cuenta solo módulos habilitados y no cuenta las preguntas fijas', () => {
    const config = {
      modules: [
        { enabled: true, questions: [{ id: 'a' }, { id: 'weekly_feeling' }] },
        { enabled: false, questions: [{ id: 'b' }] },
        { questions: [{ id: 'c' }, { id: 'weekly_comment' }] },
      ],
    }
    expect(countTemplateQuestions(config)).toBe(2)
    expect(countTemplateQuestions(null)).toBe(0)
  })
})

describe('localMidnightISO', () => {
  it('toma la medianoche local, no la de UTC', () => {
    const iso = localMidnightISO('2026-12-07')
    const d = new Date(iso)
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 11, 7, 0])
  })

  it('acepta un timestamp y rechaza basura', () => {
    expect(new Date(localMidnightISO('2026-12-07T15:00:00Z')).getDate()).toBe(7)
    expect(localMidnightISO('')).toBeNull()
    expect(localMidnightISO(null)).toBeNull()
  })
})

describe('isCheckinEraWeekEvent', () => {
  it('solo las semanas completas desde el lanzamiento', () => {
    expect(
      isCheckinEraWeekEvent({ kind: 'week_complete', occurred_at: '2026-12-05T20:00:00Z' })
    ).toBe(true)
    expect(
      isCheckinEraWeekEvent({ kind: 'week_complete', occurred_at: '2026-11-28T20:00:00Z' })
    ).toBe(false)
    expect(
      isCheckinEraWeekEvent({ kind: 'day_complete', occurred_at: '2026-12-05T20:00:00Z' })
    ).toBe(false)
  })
})

describe('isAutoTrigger', () => {
  it('reconoce los dos envíos automáticos', () => {
    expect(isAutoTrigger('auto_weekly')).toBe(true)
    expect(isAutoTrigger('auto_plan_end')).toBe(true)
    expect(isAutoTrigger('on_plan_end')).toBe(false)
  })
})

describe('requestMyCheckin', () => {
  it('devuelve la primera fila que trae la base', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({
      data: [{ assignment_id: 'f1', trigger_type: 'auto_weekly', period_start: '2026-11-30' }],
      error: null,
    })
    await expect(requestMyCheckin()).resolves.toEqual({
      assignment_id: 'f1',
      trigger_type: 'auto_weekly',
      period_start: '2026-11-30',
    })
    expect(supabaseMock.rpc).toHaveBeenCalledWith('request_my_checkin')
  })

  it('sin check-in o con error devuelve null', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: [], error: null })
    await expect(requestMyCheckin()).resolves.toBeNull()
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } })
    await expect(requestMyCheckin()).resolves.toBeNull()
    supabaseMock.rpc.mockRejectedValueOnce(new Error('red'))
    await expect(requestMyCheckin()).resolves.toBeNull()
  })
})

describe('syncMyTimezone', () => {
  it('manda la zona del celular a la base', async () => {
    await expect(syncMyTimezone('Australia/Sydney')).resolves.toBe(true)
    expect(supabaseMock.rpc).toHaveBeenCalledWith('set_my_timezone', { p_tz: 'Australia/Sydney' })
  })

  it('sin zona no llama a la base', async () => {
    await expect(syncMyTimezone(null)).resolves.toBe(false)
    expect(supabaseMock.rpc).not.toHaveBeenCalled()
  })
})
