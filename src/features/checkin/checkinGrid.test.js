/**
 * Tabla de check-ins de la semana: lógica pura (sin base ni red).
 */
import { describe, it, expect } from 'vitest'
import {
  buildWeekRows,
  defaultWeek,
  filterRows,
  gridColumns,
  isPainQuestion,
  latestWeekWithData,
  shiftWeek,
  summarizeWeek,
  toneOf,
  toneOfOption,
  unansweredStreak,
  weekEndOf,
  weekStartOf,
} from './checkinGrid'

const Q = {
  feeling: {
    id: 'weekly_feeling',
    type: 'scale',
    min: 1,
    max: 5,
    label: '¿Cómo te sentiste esta semana?',
  },
  intensity: {
    id: 'q_int',
    type: 'multiselect',
    label: '¿Cómo sentiste la intensidad?',
    options: ['Muy liviana', 'Adecuada', 'Exigente, pero manejable', 'Demasiado exigente'],
  },
  pain: { id: 'q_pain', type: 'boolean', label: '¿Sentiste alguna molestia o dolor?' },
  zone: {
    id: 'q_zone',
    type: 'textarea',
    label: '¿En qué zona?',
    conditional: { dependsOn: 'q_pain', showWhen: true },
  },
  comment: { id: 'weekly_comment', type: 'textarea', label: 'Comentario para tu coach (opcional)' },
}
const SNAP = { modules: [{ questions: [Q.feeling, Q.intensity, Q.pain, Q.zone, Q.comment] }] }
const WEEK = '2026-12-14'

function assignment(id, studentId, name, status, extra = {}) {
  return {
    id,
    student_id: studentId,
    status,
    trigger_type: 'auto_weekly',
    period_start: WEEK,
    form_snapshot: SNAP,
    student: { name, avatar_url: null },
    ...extra,
  }
}

describe('semanas', () => {
  it('la semana va de lunes a domingo', () => {
    expect(weekStartOf(new Date(2026, 11, 23))).toBe('2026-12-21') // miércoles
    expect(weekStartOf(new Date(2026, 11, 27))).toBe('2026-12-21') // domingo
    expect(weekStartOf(new Date(2026, 11, 21))).toBe('2026-12-21') // lunes
    expect(weekEndOf('2026-12-21')).toBe('2026-12-27')
    expect(shiftWeek('2026-12-28', 1)).toBe('2027-01-04')
    expect(shiftWeek('2026-12-21', -1)).toBe('2026-12-14')
  })

  it('latestWeekWithData ignora semanas futuras', () => {
    const h = [
      { period_start: '2026-12-07' },
      { period_start: '2026-12-14' },
      { period_start: '2027-01-04' },
    ]
    expect(latestWeekWithData(h, new Date(2026, 11, 23))).toBe('2026-12-14')
    expect(latestWeekWithData([], new Date(2026, 11, 23))).toBeNull()
  })
})

describe('defaultWeek', () => {
  const h = [
    { period_start: '2026-12-07' },
    { period_start: '2026-12-14' },
    { period_start: '2026-12-21' }, // alguien cerró sus días el lunes
  ]
  it('de lunes a sábado a la tarde abre en la semana anterior', () => {
    expect(defaultWeek(h, new Date(2026, 11, 23, 18, 0))).toBe('2026-12-14') // miércoles
    expect(defaultWeek(h, new Date(2026, 11, 26, 16, 59))).toBe('2026-12-14') // sábado 16:59
  })
  it('desde el sábado a las 17 h abre en la semana que corre', () => {
    expect(defaultWeek(h, new Date(2026, 11, 26, 17, 0))).toBe('2026-12-21')
    expect(defaultWeek(h, new Date(2026, 11, 27, 10, 0))).toBe('2026-12-21') // domingo
  })
  it('si la semana anterior no tuvo envíos, va a la última que sí', () => {
    const gap = [{ period_start: '2026-12-07' }, { period_start: '2026-12-21' }]
    expect(defaultWeek(gap, new Date(2026, 11, 23))).toBe('2026-12-07')
  })
  it('coach que recién empieza: la única semana que hay', () => {
    expect(defaultWeek([{ period_start: '2026-12-21' }], new Date(2026, 11, 23))).toBe('2026-12-21')
    expect(defaultWeek([], new Date(2026, 11, 23))).toBeNull()
  })
})

describe('colores', () => {
  it('escala: extremos bajos en rojo, medio en ámbar, altos en verde', () => {
    expect(toneOf(Q.feeling, 1)).toBe('bad')
    expect(toneOf(Q.feeling, 2)).toBe('bad')
    expect(toneOf(Q.feeling, 3)).toBe('warn')
    expect(toneOf(Q.feeling, 4)).toBe('good')
    expect(toneOf(Q.feeling, 5)).toBe('good')
    expect(toneOf(Q.feeling, undefined)).toBe('neutral')
  })

  it('opciones: se pinta solo lo que se reconoce', () => {
    expect(toneOfOption('Demasiado exigente')).toBe('bad')
    expect(toneOfOption('Exigente, pero manejable')).toBe('warn')
    expect(toneOfOption('Adecuada')).toBe('good')
    expect(toneOfOption('Muy Buena')).toBe('good')
    expect(toneOfOption('Mala')).toBe('bad')
    expect(toneOfOption('Regular')).toBe('warn')
    expect(toneOfOption('Muy liviana')).toBe('neutral')
  })

  it('con varias opciones marcadas manda la peor', () => {
    expect(toneOf(Q.intensity, ['Adecuada', 'Exigente, pero manejable'])).toBe('warn')
    expect(toneOf(Q.intensity, ['Adecuada'])).toBe('good')
    expect(toneOf(Q.intensity, ['Muy liviana'])).toBe('neutral')
  })

  it('un sí solo es rojo si la pregunta habla de dolor o molestia', () => {
    expect(isPainQuestion(Q.pain)).toBe(true)
    expect(toneOf(Q.pain, true)).toBe('bad')
    expect(toneOf(Q.pain, false)).toBe('neutral')
    const other = { id: 'x', type: 'boolean', label: '¿Algo para tener en cuenta?' }
    expect(isPainQuestion(other)).toBe(false)
    expect(toneOf(other, true)).toBe('neutral')
  })
})

describe('gridColumns', () => {
  it('toma las preguntas cerradas, con la fija primera, y deja afuera las de texto', () => {
    const cols = gridColumns([assignment('a1', 's1', 'Ana', 'pending')])
    expect(cols.map((c) => c.id)).toEqual(['weekly_feeling', 'q_int', 'q_pain'])
  })

  it('de un fin de plan solo suma la pregunta fija', () => {
    const planEnd = assignment('a2', 's2', 'Beto', 'pending', {
      trigger_type: 'auto_plan_end',
      form_snapshot: {
        modules: [{ questions: [Q.feeling, { id: 'q_x', type: 'boolean', label: 'Otra' }] }],
      },
    })
    expect(gridColumns([planEnd]).map((c) => c.id)).toEqual(['weekly_feeling'])
  })
})

describe('buildWeekRows', () => {
  const history = [
    assignment('a1', 's1', 'Ana', 'completed'),
    assignment('a2', 's2', 'Beto', 'completed'),
    assignment('a3', 's3', 'Caro', 'pending'),
    assignment('a4', 's4', 'Dani', 'pending'),
    assignment('p1', 's4', 'Dani', 'expired', { period_start: '2026-12-07' }),
    assignment('p2', 's4', 'Dani', 'expired', { period_start: '2026-11-30' }),
    assignment('p3', 's3', 'Caro', 'completed', { period_start: '2026-12-07' }),
  ]
  const submissions = [
    {
      assignment_id: 'a1',
      responses: { weekly_feeling: 5, q_int: ['Adecuada'], q_pain: false },
      submitted_at: '2026-12-19T20:10:00Z',
    },
    {
      assignment_id: 'a2',
      responses: {
        weekly_feeling: 2,
        q_int: ['Demasiado exigente'],
        q_pain: true,
        q_zone: 'Zona lumbar',
        weekly_comment: 'Dormí mal',
      },
      submitted_at: '2026-12-19T21:00:00Z',
    },
  ]
  const { columns, rows } = buildWeekRows(history, submissions, WEEK)

  it('una fila por persona de esa semana', () => {
    expect(columns).toHaveLength(3)
    expect(rows).toHaveLength(4)
  })

  it('ordena primero la molestia, después quien lleva semanas sin responder', () => {
    expect(rows.map((r) => r.name)).toEqual(['Beto', 'Dani', 'Ana', 'Caro'])
  })

  it('arma celdas, molestia con su zona y textos del detalle', () => {
    const beto = rows[0]
    expect(beto.state).toBe('answered')
    expect(beto.hasPain).toBe(true)
    expect(beto.painDetail).toBe('Zona lumbar')
    expect(beto.cells.weekly_feeling).toMatchObject({ value: 2, tone: 'bad' })
    expect(beto.cells.q_int.tone).toBe('bad')
    expect(beto.texts.map((x) => x.text)).toEqual(['Zona lumbar', 'Dormí mal'])
  })

  it('cuenta las semanas seguidas sin responder', () => {
    expect(rows.find((r) => r.name === 'Dani').streak).toBe(3)
    expect(rows.find((r) => r.name === 'Caro').streak).toBe(1)
    expect(unansweredStreak(history, 's1', WEEK)).toBe(0)
  })

  it('resume y filtra', () => {
    const s = summarizeWeek(rows)
    expect(s).toMatchObject({ total: 4, answered: 2, unanswered: 2 })
    expect(s.pain.map((r) => r.name)).toEqual(['Beto'])
    expect(s.lowFeeling.map((r) => r.name)).toEqual(['Beto'])
    expect(s.longUnanswered.map((r) => r.name)).toEqual(['Dani'])
    expect(filterRows(rows, 'pain')).toHaveLength(1)
    expect(filterRows(rows, 'unanswered')).toHaveLength(2)
    expect(filterRows(rows, 'all')).toHaveLength(4)
  })

  it('suma la nota privada de cada envío, la más nueva si hay varias', () => {
    const notes = [
      { id: 'n1', context_id: 'a2', body: 'vieja', created_at: '2026-12-20T10:00:00Z' },
      { id: 'n2', context_id: 'a2', body: 'nueva', created_at: '2026-12-21T10:00:00Z' },
      {
        id: 'n3',
        context_id: 'a1',
        body: 'borrada',
        created_at: '2026-12-21T10:00:00Z',
        deleted_at: 'x',
      },
    ]
    const r = buildWeekRows(history, submissions, WEEK, undefined, notes)
    expect(r.rows.find((x) => x.name === 'Beto').privateNote.body).toBe('nueva')
    expect(r.rows.find((x) => x.name === 'Ana').privateNote).toBeNull()
  })

  it('un envío marcado completo sin respuesta guardada no rompe', () => {
    const r = buildWeekRows([assignment('z', 's9', 'Zoe', 'completed')], [], WEEK)
    expect(r.rows[0].state).toBe('answered')
    expect(r.rows[0].cells.weekly_feeling.value).toBeUndefined()
  })
})
