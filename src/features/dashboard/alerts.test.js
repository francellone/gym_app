import { describe, it, expect } from 'vitest'
import i18n from '@/i18n'
import {
  computeLowAdherence,
  computeAdherenceDecline,
  computeInactiveStudents,
  computeFatigueStudents,
  computeStagnationByExercise,
  computePlanExpiringSoon,
  computePlanExpired,
  computePainStudents,
  computeSkipDiscomfort,
  ALERT_THRESHOLDS,
  groupAlertsByStudent,
  describeAlertItem,
  computeLastWeekCompliance,
} from './alerts'

// Los textos de los motivos salen de i18n (panel de la coach); los tests corren en español.
const t = i18n.getFixedT('es')

// Construye una semana cerrada {weekStart, completed, target, pct}
const wk = (weekStart, completed, target) => ({
  weekStart,
  completed,
  target,
  pct: Math.round((Math.min(completed, target) / target) * 100),
})

// Helpers de fixtures
const trainingStudent = (id, name) => ({
  id,
  name,
  plan_assignments: [{ status: 'active', plan_type: 'training' }],
})

describe('computeLowAdherence (última semana cerrada, umbral <100%)', () => {
  const students = [
    trainingStudent('s1', 'Ana'),
    trainingStudent('s2', 'Beto'),
    trainingStudent('s3', 'Caro'),
  ]

  it('dispara si la última semana cerrada quedó por debajo de 100%', () => {
    const weekly = new Map([
      ['s1', [wk('2026-06-01', 3, 3), wk('2026-06-08', 2, 3)]], // última 67% → dispara
      ['s2', [wk('2026-06-08', 3, 3)]], // última 100% → no
    ])
    const out = computeLowAdherence(students, weekly)
    expect(out.map((o) => o.studentId)).toEqual(['s1'])
    expect(out[0]).toMatchObject({ completed: 2, target: 3, pct: 67 })
  })

  it('no dispara con la última semana al 100%', () => {
    const weekly = new Map([['s2', [wk('2026-06-08', 4, 4)]]])
    expect(computeLowAdherence(students, weekly)).toEqual([])
  })

  it('omite alumnos sin semanas cerradas', () => {
    const weekly = new Map([['s3', []]])
    expect(computeLowAdherence(students, weekly)).toEqual([])
  })

  it('usa la ÚLTIMA semana, no las previas', () => {
    const weekly = new Map([
      ['s1', [wk('2026-06-01', 0, 3), wk('2026-06-08', 3, 3)]], // última 100% → no
    ])
    expect(computeLowAdherence(students, weekly)).toEqual([])
  })
})

describe('computeAdherenceDecline (caída sostenida)', () => {
  const students = [trainingStudent('s1', 'Ana'), trainingStudent('s2', 'Beto')]

  it('dispara con 3 semanas en baja estricta', () => {
    const weekly = new Map([
      ['s1', [wk('2026-05-25', 3, 3), wk('2026-06-01', 2, 3), wk('2026-06-08', 1, 3)]], // 100→67→33
    ])
    const out = computeAdherenceDecline(students, weekly)
    expect(out.map((o) => o.studentId)).toEqual(['s1'])
    expect(out[0].trend).toEqual([100, 67, 33])
  })

  it('no dispara si una semana se mantuvo o subió', () => {
    const weekly = new Map([
      ['s2', [wk('2026-05-25', 3, 3), wk('2026-06-01', 3, 3), wk('2026-06-08', 2, 3)]], // 100→100→67 (no estricta)
    ])
    expect(computeAdherenceDecline(students, weekly)).toEqual([])
  })

  it('no dispara con menos semanas que el mínimo', () => {
    const weekly = new Map([['s1', [wk('2026-06-01', 3, 3), wk('2026-06-08', 1, 3)]]])
    expect(computeAdherenceDecline(students, weekly)).toEqual([])
  })
})

describe('computeInactiveStudents (días hábiles)', () => {
  const students = [trainingStudent('s1', 'Ana')]

  it('NO marca si el hueco son solo días de finde (viernes → lunes = 1 hábil)', () => {
    const map = new Map([['s1', '2026-06-12']]) // viernes
    const today = new Date(2026, 5, 15) // lunes
    expect(computeInactiveStudents(students, map, today)).toEqual([])
  })

  it('marca a los 3 días hábiles (viernes → miércoles)', () => {
    const map = new Map([['s1', '2026-06-12']]) // viernes
    const today = new Date(2026, 5, 17) // miércoles → lun/mar/mié = 3 hábiles
    const out = computeInactiveStudents(students, map, today)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({
      studentId: 's1',
      daysSinceLastLog: 5, // corridos, para mostrar
      businessDaysSinceLastLog: 3,
    })
  })

  it('ignora alumnos sin plan de training activo', () => {
    const noPlan = [{ id: 's9', name: 'Sin Plan', plan_assignments: [] }]
    const map = new Map() // nunca logueó
    const today = new Date(2026, 5, 17)
    expect(computeInactiveStudents(noPlan, map, today)).toEqual([])
  })

  it('marca con Infinity al alumno con plan que nunca logueó', () => {
    const map = new Map()
    const today = new Date(2026, 5, 17)
    const out = computeInactiveStudents(students, map, today)
    expect(out[0]).toMatchObject({ studentId: 's1', daysSinceLastLog: Infinity })
  })
})

describe('computeFatigueStudents', () => {
  it('dispara con energía baja sostenida (3+ días en la ventana)', () => {
    const students = [{ id: 's1', name: 'Ana' }]
    const today = new Date(2026, 5, 17)
    const wb = [
      { user_id: 's1', date: '2026-06-15', energy_level: 3 },
      { user_id: 's1', date: '2026-06-14', energy_level: 4 },
      { user_id: 's1', date: '2026-06-13', energy_level: 2 },
    ]
    const out = computeFatigueStudents(students, wb, today)
    expect(out).toHaveLength(1)
    expect(out[0].lowEnergyDays).toBe(3)
  })

  it('no dispara con menos días que el umbral', () => {
    const students = [{ id: 's1', name: 'Ana' }]
    const today = new Date(2026, 5, 17)
    const wb = [{ user_id: 's1', date: '2026-06-15', energy_level: 3 }]
    expect(computeFatigueStudents(students, wb, today)).toEqual([])
  })
})

describe('computeStagnationByExercise', () => {
  it('marca un ejercicio sin progreso de peso entre mitades de la ventana', () => {
    const students = [{ id: 's1', name: 'Ana' }]
    const today = new Date(2026, 5, 17)
    const ex = { exercise: { id: 'e1', name: 'Sentadilla' } }
    const recentLogs = [
      { student_id: 's1', logged_date: '2026-06-01', actual_weight: 50, plan_exercise: ex },
      { student_id: 's1', logged_date: '2026-06-03', actual_weight: 50, plan_exercise: ex },
      { student_id: 's1', logged_date: '2026-06-12', actual_weight: 50, plan_exercise: ex },
      { student_id: 's1', logged_date: '2026-06-15', actual_weight: 50, plan_exercise: ex },
    ]
    const out = computeStagnationByExercise(students, recentLogs, today)
    expect(out).toHaveLength(1)
    expect(out[0].stagnantExercises[0]).toMatchObject({
      exerciseId: 'e1',
      exerciseName: 'Sentadilla',
    })
  })

  it('NO marca si el peso subió en la segunda mitad', () => {
    const students = [{ id: 's1', name: 'Ana' }]
    const today = new Date(2026, 5, 17)
    const ex = { exercise: { id: 'e1', name: 'Sentadilla' } }
    const recentLogs = [
      { student_id: 's1', logged_date: '2026-06-01', actual_weight: 50, plan_exercise: ex },
      { student_id: 's1', logged_date: '2026-06-03', actual_weight: 50, plan_exercise: ex },
      { student_id: 's1', logged_date: '2026-06-15', actual_weight: 60, plan_exercise: ex },
    ]
    expect(computeStagnationByExercise(students, recentLogs, today)).toEqual([])
  })
})

describe('ALERT_THRESHOLDS', () => {
  it('mantiene umbral de adherencia <100%, declive 3 semanas y días hábiles 3', () => {
    expect(ALERT_THRESHOLDS.ADHERENCE_LOW_PCT).toBe(100)
    expect(ALERT_THRESHOLDS.ADHERENCE_DECLINE_WEEKS).toBe(3)
    expect(ALERT_THRESHOLDS.INACTIVE_DAYS).toBe(3)
  })
})

// ============================================================
// Planes que vencen (v48)
// ------------------------------------------------------------
// Esta alerta existía desde el principio y NUNCA disparó: leía
// `end_date`, que es el cierre de la asignación y en un plan vivo
// siempre es null. Ahora lee `expected_end_date`.
// ============================================================
describe('computePlanExpiringSoon', () => {
  const TODAY = new Date(2026, 8, 10) // 2026-09-10
  const conPlan = (id, name, props) => ({
    id,
    name,
    plan_assignments: [
      {
        status: 'active',
        plan_type: 'training',
        expected_end_source: 'derived',
        plan: { title: 'Hipertrofia' },
        ...props,
      },
    ],
  })

  it('avisa por el vencimiento previsto, no por el cierre', () => {
    const out = computePlanExpiringSoon(
      [conPlan('1', 'Ana', { expected_end_date: '2026-09-14' })],
      TODAY
    )
    expect(out).toHaveLength(1)
    expect(out[0].daysUntilEnd).toBe(4)
    expect(out[0].planTitle).toBe('Hipertrofia')
  })

  it('no avisa por una asignación sin vencimiento (plan abierto)', () => {
    const out = computePlanExpiringSoon(
      [conPlan('1', 'Ana', { expected_end_date: null, closed_at: '2026-09-12' })],
      TODAY
    )
    expect(out).toHaveLength(0)
  })

  it('no avisa por planes ya vencidos ni por los lejanos', () => {
    const out = computePlanExpiringSoon(
      [
        conPlan('1', 'Ana', { expected_end_date: '2026-09-01' }),
        conPlan('2', 'Bea', { expected_end_date: '2026-10-30' }),
      ],
      TODAY
    )
    expect(out).toHaveLength(0)
  })

  it('ordena por urgencia y marca las fechas estimadas', () => {
    const out = computePlanExpiringSoon(
      [
        conPlan('1', 'Ana', { expected_end_date: '2026-09-16' }),
        conPlan('2', 'Bea', { expected_end_date: '2026-09-11', expected_end_source: 'backfill' }),
      ],
      TODAY
    )
    expect(out.map((o) => o.name)).toEqual(['Bea', 'Ana'])
    expect(out[0].isEstimated).toBe(true)
    expect(out[1].isEstimated).toBe(false)
  })
})

describe('groupAlertsByStudent (rediseño 2026-09-26)', () => {
  const alerts = {
    overdue: [{ studentId: 'm', name: 'Martín', daysOverdue: 11 }],
    inactiveStudents: [{ studentId: 't', name: 'Tomás', daysSinceLastLog: 5 }],
    adherenceDecline: [{ studentId: 't', name: 'Tomás', trend: [100, 67, 33] }],
    painStudents: [{ studentId: 'l', name: 'Lucía', lastNoteSnippet: 'rodilla' }],
    dueSoon: [{ studentId: 'x', name: 'Xime', daysUntilDue: 2 }],
    planExpiringSoon: [{ studentId: 'x', name: 'Xime', daysUntilEnd: 3 }],
    lowAdherence: [{ studentId: 'v', name: 'Vale' }],
  }

  it('una fila por persona con todos sus motivos, la más grave primero', () => {
    const { rows } = groupAlertsByStudent(alerts, t)
    expect(rows.map((r) => r.name)).toEqual(['Tomás', 'Martín', 'Lucía'])
    expect(rows[0].items.map((i) => i.text)).toEqual([
      'No entrena hace 5 días',
      'Cumplimiento en baja: 100 → 67 → 33 %',
    ])
  })

  it('lo que ya está en la agenda no se repite y la baja adherencia va aparte', () => {
    const { rows, quiet } = groupAlertsByStudent(alerts, t)
    expect(rows.find((r) => r.name === 'Xime')).toBeUndefined()
    expect(rows.find((r) => r.name === 'Vale')).toBeUndefined()
    expect(quiet).toEqual([{ studentId: 'v', name: 'Vale' }])
  })

  it('singular bien escrito', () => {
    expect(describeAlertItem('overdue', { daysOverdue: 1 }, t).text).toBe('Pago vencido hace 1 día')
    expect(describeAlertItem('overdue', { daysOverdue: 2 }, i18n.getFixedT('en')).text).toBe(
      'Payment overdue by 2 days'
    )
  })
})

describe('computeLastWeekCompliance', () => {
  it('suma hechos con tope sobre la suma de objetivos', () => {
    const m = new Map([
      ['a', [{ weekStart: '2026-09-14', completed: 5, target: 4 }]],
      ['b', [{ weekStart: '2026-09-14', completed: 1, target: 4 }]],
      ['c', [{ weekStart: '2026-09-07', completed: 3, target: 3 }]],
    ])
    expect(computeLastWeekCompliance(m, '2026-09-14')).toBe(63)
    expect(computeLastWeekCompliance(new Map(), '2026-09-14')).toBeNull()
  })
})

describe('computePlanExpired (2026-09-26)', () => {
  const hoy = new Date(2026, 8, 26)
  const persona = (id, asg) => ({ id, name: id, plan_assignments: asg })
  const training = (props) => ({
    status: 'active',
    plan_type: 'training',
    plan: { title: 'P' },
    ...props,
  })

  it('marca el plan activo con vencimiento pasado, el más viejo primero', () => {
    const out = computePlanExpired(
      [
        persona('a', [training({ expected_end_date: '2026-09-18' })]),
        persona('b', [training({ expected_end_date: '2026-08-28' })]),
        persona('c', [training({ expected_end_date: '2026-09-26' })]),
        persona('d', [training({ expected_end_date: null })]),
      ],
      hoy
    )
    expect(out.map((x) => [x.studentId, x.daysExpired])).toEqual([
      ['b', 29],
      ['a', 8],
    ])
  })

  it('no mira asignaciones reemplazadas ni evaluaciones', () => {
    const out = computePlanExpired(
      [
        persona('a', [training({ status: 'replaced', expected_end_date: '2026-09-01' })]),
        persona('b', [training({ plan_type: 'evaluation', expected_end_date: '2026-09-01' })]),
      ],
      hoy
    )
    expect(out).toEqual([])
  })

  it('en la lista por persona es un motivo "warn" que se suma a los otros', () => {
    const { rows } = groupAlertsByStudent(
      {
        planExpired: [{ studentId: 'a', name: 'Ana', daysExpired: 8 }],
        inactiveStudents: [{ studentId: 'a', name: 'Ana', daysSinceLastLog: 12 }],
      },
      t
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].items.map((i) => i.text)).toEqual([
      'No entrena hace 12 días',
      'Plan vencido hace 8 días',
    ])
    expect(describeAlertItem('planExpired', { daysExpired: 1 }, t).tone).toBe('warn')
  })
})

describe('computePainStudents en inglés (2026-09-26)', () => {
  const hoy = new Date(2026, 8, 26)
  const alumnos = [{ id: 's1', name: 'Kate' }]
  const nota = (notes) => [{ user_id: 's1', date: '2026-09-25', notes }]

  it.each(['Hamstring pain 5', 'My knee hurts', 'Old injury came back', 'Back aches'])(
    'detecta "%s"',
    (n) => {
      expect(computePainStudents(alumnos, nota(n), hoy)).toHaveLength(1)
    }
  )

  it.each(['Hamstrings soreness', 'Hamstrings', 'Stiff body from jogging'])(
    'no alerta con "%s"',
    (n) => {
      expect(computePainStudents(alumnos, nota(n), hoy)).toHaveLength(0)
    }
  )
})

describe('computeSkipDiscomfort (etapa 5)', () => {
  const hoy = new Date(2026, 8, 26)
  const alumnos = [
    { id: 's1', name: 'Ana' },
    { id: 's2', name: 'Bea' },
  ]
  it('alerta solo por molestia, dentro de la ventana, con los nombres', () => {
    const out = computeSkipDiscomfort(
      alumnos,
      [
        {
          student_id: 's1',
          logged_date: '2026-09-25',
          skip_reason: 'discomfort',
          name: 'Sentadilla',
        },
        {
          student_id: 's1',
          logged_date: '2026-09-24',
          skip_reason: 'discomfort',
          name: 'Sentadilla',
        },
        {
          student_id: 's1',
          logged_date: '2026-09-23',
          skip_reason: 'discomfort',
          name: 'Estocada',
        },
        { student_id: 's2', logged_date: '2026-09-25', skip_reason: 'time', name: 'Remo' },
        { student_id: 's2', logged_date: '2026-08-01', skip_reason: 'discomfort', name: 'Remo' },
      ],
      hoy
    )
    expect(out).toHaveLength(1)
    expect(out[0].exerciseNames).toEqual(['Sentadilla', 'Estocada'])
    expect(describeAlertItem('skipDiscomfort', out[0], t).text).toBe(
      'Omitió por molestia: Sentadilla, Estocada'
    )
    expect(describeAlertItem('skipDiscomfort', { exerciseNames: ['Remo'] }, t)).toEqual({
      tone: 'warn',
      text: 'Omitió Remo por molestia',
    })
  })

  it('en la fila de la persona va junto a los otros motivos', () => {
    const { rows } = groupAlertsByStudent(
      {
        painStudents: [{ studentId: 's1', name: 'Ana', lastNoteSnippet: 'rodilla' }],
        skipDiscomfort: [{ studentId: 's1', name: 'Ana', exerciseNames: ['Sentadilla'] }],
      },
      t
    )
    expect(rows[0].items.map((i) => i.kind)).toEqual(['painStudents', 'skipDiscomfort'])
  })
})

// ============================================================
// 2026-09-27 — formulario sin responder en "Necesitan atención"
// ============================================================
import { computeFormsUnanswered, describeAlertItem as describeItem } from './alerts'

describe('computeFormsUnanswered', () => {
  const today = new Date(2026, 8, 27)
  const students = [
    { id: 's1', name: 'Ana' },
    { id: 's2', name: 'Beto' },
  ]

  it('desde los 7 días; uno por persona con el más viejo y cuántos más', () => {
    const out = computeFormsUnanswered(
      students,
      [
        { student_id: 's1', template_id: 'x', status: 'pending', sent_at: '2026-09-20T15:00:00Z' }, // 7 días
        { student_id: 's1', template_id: 'y', status: 'pending', sent_at: '2026-08-31T15:00:00Z' }, // 27 días, otra plantilla
        { student_id: 's2', status: 'pending', sent_at: '2026-09-22T15:00:00Z' }, // 5 días
        { student_id: 's2', status: 'completed', sent_at: '2026-08-01T15:00:00Z' },
      ],
      today
    )
    expect(out).toEqual([
      { studentId: 's1', name: 'Ana', daysWaiting: 27, count: 2, formTitle: null },
    ])
    expect(describeItem('formUnanswered', out[0], t).text).toBe(
      'Formulario sin responder hace 27 días (y 1 otro)'
    )
  })

  it('v83: un check-in vencido o el semanal sin responder no cuentan', () => {
    const out = computeFormsUnanswered(
      students,
      [
        { student_id: 's1', status: 'expired', sent_at: '2026-09-12T15:00:00Z' },
        {
          student_id: 's2',
          status: 'pending',
          trigger_type: 'auto_weekly',
          sent_at: '2026-09-12T15:00:00Z',
        },
      ],
      today
    )
    expect(out).toEqual([])
  })

  it('un programado que todavía no salió no cuenta', () => {
    const out = computeFormsUnanswered(
      students,
      [{ student_id: 's1', status: 'scheduled', scheduled_for: '2026-10-05T12:00:00Z' }],
      today
    )
    expect(out).toEqual([])
  })
})

// ============================================================
// v59 (2026-09-28) — "no sabía cómo hacerlo" en "Necesitan atención"
// ============================================================
import { computeSkipUnclear, groupAlertsByStudent as groupRows } from './alerts'

describe('computeSkipUnclear', () => {
  const hoy = new Date(2026, 8, 28)
  const students = [
    { id: 's1', name: 'Franco' },
    { id: 's2', name: 'Ana' },
  ]

  it('junta los ejercicios que no supo hacer en 14 días; ignora otros motivos', () => {
    const out = computeSkipUnclear(
      students,
      [
        { student_id: 's1', logged_date: '2026-09-28', skip_reason: 'unclear', name: 'Sumo walk' },
        { student_id: 's1', logged_date: '2026-09-28', skip_reason: 'other', name: 'Remo' },
        { student_id: 's2', logged_date: '2026-09-28', skip_reason: 'discomfort', name: 'Remo' },
        { student_id: 's2', logged_date: '2026-08-01', skip_reason: 'unclear', name: 'Remo' },
      ],
      hoy
    )
    expect(out).toEqual([
      { studentId: 's1', name: 'Franco', exerciseNames: ['Sumo walk'], lastDate: '2026-09-28' },
    ])
  })

  it('tono "bad" y primero en la fila después de los pagos vencidos', () => {
    const { rows } = groupRows(
      {
        painStudents: [{ studentId: 's1', name: 'Franco', lastNoteSnippet: 'hombro' }],
        skipUnclear: [{ studentId: 's1', name: 'Franco', exerciseNames: ['Sumo walk'] }],
      },
      i18n.t.bind(i18n)
    )
    expect(rows[0].items[0]).toMatchObject({
      kind: 'skipUnclear',
      tone: 'bad',
      text: 'No supo cómo hacer Sumo walk',
    })
  })
})

// ============================================================
// 2026-11-25 — alertas rehechas para que no marquen a casi todos
// ============================================================
import {
  computeHighRpeStudents as highRpe,
  prescribedPseCeiling,
  isEffortAbovePrescribed,
  computeFormsUnanswered as formsUnanswered,
  groupAlertsByStudent as groupByStudent,
} from './alerts'

describe('esfuerzo por encima de lo indicado', () => {
  const hoy = new Date(2026, 10, 25)
  const students = [
    { id: 'a', name: 'Ana' },
    { id: 'b', name: 'Beto' },
  ]
  const log = (sid, date, pd, sp) => ({
    student_id: sid,
    logged_date: date,
    perceived_difficulty: pd,
    plan_exercise: { suggested_pse: sp },
  })

  it('lee el tope de cada opción de PSE', () => {
    expect(prescribedPseCeiling('Duro (5-6)')).toBe(6)
    expect(prescribedPseCeiling('Muy duro (7-9)')).toBe(9)
    expect(prescribedPseCeiling('Moderado (4)')).toBe(4)
    expect(prescribedPseCeiling('Esfuerzo máx (10)')).toBe(10)
    expect(prescribedPseCeiling(null)).toBeNull()
  })

  it('un número puntual es su propio tope; el texto libre no cuenta', () => {
    expect(prescribedPseCeiling('8')).toBe(8)
    expect(prescribedPseCeiling('10')).toBe(10)
    expect(prescribedPseCeiling('duro')).toBeNull()
    expect(isEffortAbovePrescribed(8, '7')).toBe(false)
    expect(isEffortAbovePrescribed(9, '7')).toBe(true)
  })

  it('PSE 8 o 9 con "Muy duro (7-9)" es lo pedido, no alerta', () => {
    expect(isEffortAbovePrescribed(9, 'Muy duro (7-9)')).toBe(false)
    expect(isEffortAbovePrescribed(10, 'Muy duro (7-9)')).toBe(true)
    expect(isEffortAbovePrescribed(7, 'Duro (5-6)')).toBe(false)
    expect(isEffortAbovePrescribed(8, 'Duro (5-6)')).toBe(true)
    expect(isEffortAbovePrescribed(9, null)).toBe(false)
    expect(isEffortAbovePrescribed(10, null)).toBe(true)
    expect(isEffortAbovePrescribed(10, 'Esfuerzo máx (10)')).toBe(false)
  })

  it('cuenta sesiones, no ejercicios, y pide al menos 2', () => {
    const out = highRpe(
      students,
      [
        // Ana: 3 ejercicios pasados en UNA sesión → no alcanza
        log('a', '2026-11-20', 9, 'Duro (5-6)'),
        log('a', '2026-11-20', 9, 'Duro (5-6)'),
        log('a', '2026-11-20', 10, null),
        // Beto: dos sesiones distintas
        log('b', '2026-11-18', 8, 'Duro (5-6)'),
        log('b', '2026-11-24', 10, 'Muy duro (7-9)'),
        // fuera de la ventana de 14 días
        log('a', '2026-11-01', 10, null),
      ],
      hoy
    )
    expect(out).toEqual([
      { studentId: 'b', name: 'Beto', highRpeCount: 2, peakRpe: 10, lastDate: '2026-11-24' },
    ])
  })
})

describe('formulario sin responder: caduca', () => {
  const hoy = new Date(2026, 10, 25)
  const students = [{ id: 'j', name: 'Jess' }]

  it('deja de alertar pasados los 30 días', () => {
    const out = formsUnanswered(
      students,
      [{ student_id: 'j', template_id: 'm', status: 'pending', sent_at: '2026-09-28T15:00:00Z' }],
      hoy
    )
    expect(out).toEqual([])
  })

  it('uno nuevo de la misma plantilla apaga el viejo; de otra plantilla no', () => {
    const out = formsUnanswered(
      students,
      [
        { student_id: 'j', template_id: 'm', status: 'pending', sent_at: '2026-11-01T15:00:00Z' },
        {
          student_id: 'j',
          template_id: 'm',
          status: 'completed',
          sent_at: '2026-11-10T15:00:00Z',
          completed_at: '2026-11-11T15:00:00Z',
        },
        { student_id: 'j', template_id: 'd', status: 'pending', sent_at: '2026-11-05T15:00:00Z' },
      ],
      hoy
    )
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ daysWaiting: 20, count: 1 })
  })
})

describe('"necesitan atención" solo con motivos que piden atención', () => {
  it('quien solo tiene "sin progreso" va al pie y no suma', () => {
    const { rows, later } = groupByStudent(
      {
        stagnationStudents: [{ studentId: 's', name: 'Sol', stagnantExercises: [] }],
        overdue: [{ studentId: 'm', name: 'Mara', daysOverdue: 3 }],
        painStudents: [{ studentId: 'p', name: 'Pía', lastNoteSnippet: 'codo' }],
        highRpeStudents: [{ studentId: 'h', name: 'Hugo', highRpeCount: 2 }],
      },
      t
    )
    expect(rows.map((r) => r.name)).toEqual(['Mara', 'Pía', 'Hugo'])
    expect(later).toEqual([{ studentId: 's', name: 'Sol' }])
  })

  it('el dolor es de lo más grave', () => {
    expect(describeAlertItem('painStudents', { lastNoteSnippet: 'codo' }, t).tone).toBe('bad')
    expect(describeAlertItem('highRpeStudents', { highRpeCount: 3 }, t).text).toBe(
      'PSE por encima de lo indicado en 3 sesiones'
    )
  })
})
