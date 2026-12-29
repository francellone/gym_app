import { isOptionalLog } from '@/features/plans/optionalDays'
import { exerciseForDate } from '@/features/plans/weekTargets'
import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { computeAllAlerts, computeLastWeekCompliance, ALERT_THRESHOLDS } from '../alerts'
import { isLogSkipped, isTrainingActivity } from '@/features/workouts/completionRules'

// ============================================================
// useCoachAlerts
// ------------------------------------------------------------
// Hook que orquesta los fetches y delega el cómputo a las funciones
// puras de coachAlerts.js.
//
// Devuelve:
//   { loading, alerts, refresh, error }
//
// alerts = {
//   overdue, dueSoon, noActivePlan,
//   planExpiringSoon, inactiveStudents, highRpeStudents
// }
//
// Diseño de fetches:
//   - profiles activos con plan_assignments embebidos (igual al
//     fetch original del dashboard, pero ampliado para incluir
//       expected_end_date de la asignación y el title del plan).
//   - workout_logs en una ventana suficiente para alimentar a
//     ambas alertas que dependen de logs:
//       * inactividad: necesitamos last log per student → 30 días
//         alcanzan para detectar inactivos típicos. Si nadie logueó
//         en esa ventana, los marcamos con daysSince=Infinity igual.
//       * RPE alto sostenido: solo mira los últimos
//         HIGH_RPE_WINDOW_DAYS (14 por default) → cubierto.
// ============================================================
export default function useCoachAlerts() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [students, setStudents] = useState([])
  const [logs, setLogs] = useState([])
  const [wellbeingLogs, setWellbeingLogs] = useState([])
  // v54: omisiones (ejercicio y bloque) para la alerta "omitió por molestia"
  const [skippedLogs, setSkippedLogs] = useState([])
  // 2026-09-27: formularios sin responder (motivo en "Necesitan atención")
  const [forms, setForms] = useState([])
  const [refreshTick, setRefreshTick] = useState(0)
  const reqIdRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    const myReqId = ++reqIdRef.current
    setLoading(true)
    setError(null)

    async function run() {
      try {
        const today = new Date()
        const ymdToday = formatYMD(today)
        const logsLookbackDays = Math.max(
          30,
          ALERT_THRESHOLDS.HIGH_RPE_WINDOW_DAYS + 1,
          ALERT_THRESHOLDS.STAGNATION_WINDOW_DAYS + 1,
          // suficientes semanas cerradas para la alerta de declive
          7 * (ALERT_THRESHOLDS.ADHERENCE_DECLINE_WEEKS + 3) + 7
        )
        const ymdSince = formatYMD(addDaysSafe(today, -logsLookbackDays))
        const wellbeingLookbackDays = Math.max(
          ALERT_THRESHOLDS.WELLBEING_WINDOW_DAYS,
          ALERT_THRESHOLDS.PAIN_WINDOW_DAYS
        )
        const ymdWellbeingSince = formatYMD(addDaysSafe(today, -wellbeingLookbackDays))

        // ⚠️ Supabase devuelve máx. 1000 filas por request, EN SILENCIO.
        // workout_logs en 49 días ya supera eso (bug 2026-08-27: la alerta
        // de inactividad marcaba 22/23 alumnos porque a la mayoría le
        // faltaban los logs recientes en la página truncada). Por eso los
        // fetches de logs paginan con fetchAllRows + orden estable.
        const [studentsRes, logRows, wellbeingRows, skippedBlockRows, formRows] = await Promise.all(
          [
            supabase
              .from('profiles')
              .select(
                `
              id, name, next_payment_due,
              plan_assignments:plan_assignments!student_id(
                id, plan_id, active, status, plan_type, start_date, closed_at,
                expected_end_date, expected_end_source,
                plan:plans!plan_id(plan_type, title, sessions_per_week, duration_weeks)
              )
            `
              )
              .eq('role', 'student')
              .eq('active', true),
            // Sumamos actual_weight + plan_exercise → exercise.name para que
            // la alerta de estancamiento sea por ejercicio (no aggregate).
            fetchAllRows((from, to) =>
              supabase
                .from('workout_logs')
                .select(
                  `id, student_id, logged_date, perceived_difficulty, actual_weight, plan_id, plan_exercise_id,
                 status, skip_reason,
                 plan:plans!plan_id(optional_days),
                 plan_exercise:plan_exercises!plan_exercise_id(
                   section,
                   suggested_pse,
                   week_targets,
                   exercise:exercises!exercise_id(id, name)
                 )`
                )
                .gte('logged_date', ymdSince)
                .lte('logged_date', ymdToday)
                .order('logged_date', { ascending: true })
                .order('id', { ascending: true })
                .range(from, to)
            ),
            fetchAllRows((from, to) =>
              supabase
                .from('wellbeing_logs')
                .select('id, user_id, date, energy_level, muscle_fatigue, stress_level, notes')
                .gte('date', ymdWellbeingSince)
                .lte('date', ymdToday)
                .order('date', { ascending: true })
                .order('id', { ascending: true })
                .range(from, to)
            ),
            // v54/v59: bloques (circuito / aeróbico) omitidos por molestia o por no saber cómo. Solo
            // esos: el resto de las alertas sigue mirando workout_logs.
            fetchAllRows((from, to) =>
              supabase
                .from('workout_block_logs')
                .select(
                  `id, student_id, logged_date, status, skip_reason,
                 block:plan_blocks!plan_block_id(title, block_type)`
                )
                .eq('status', 'skipped')
                .in('skip_reason', ['discomfort', 'unclear'])
                .gte('logged_date', ymdWellbeingSince)
                .lte('logged_date', ymdToday)
                .order('id', { ascending: true })
                .range(from, to)
            ).catch((err) => {
              console.error('[useCoachAlerts] block logs omitidos', err)
              return []
            }),
            // Formularios todavía sin responder (RLS: solo los de esta coach).
            fetchAllRows((from, to) =>
              supabase
                .from('intake_form_assignments')
                .select(
                  'id, student_id, template_id, status, trigger_type, sent_at, scheduled_for, completed_at, template:intake_form_templates!template_id(name)'
                )
                // Trae también los completados (2026-11-25): un formulario
                // más nuevo de la misma plantilla apaga la alerta del viejo.
                .order('id', { ascending: true })
                .range(from, to)
            ).catch((err) => {
              console.error('[useCoachAlerts] formularios', err)
              return []
            }),
          ]
        )

        if (cancelled || reqIdRef.current !== myReqId) return

        if (studentsRes.error) throw studentsRes.error

        setStudents(studentsRes.data || [])
        // v54: una omisión declarada NO es entrenamiento. Sin este filtro,
        // omitir contaba como "entrenó" para inactividad, adherencia y
        // "entrenaron hoy". Las omisiones van aparte, a la alerta de molestia.
        setLogs(withWeekPrescription(logRows.filter(isTrainingActivity), studentsRes.data))
        setSkippedLogs([
          ...logRows.filter(isLogSkipped).map((l) => ({
            student_id: l.student_id,
            logged_date: l.logged_date,
            skip_reason: l.skip_reason,
            name: l.plan_exercise?.exercise?.name || null,
          })),
          ...(skippedBlockRows || []).map((b) => ({
            student_id: b.student_id,
            logged_date: b.logged_date,
            skip_reason: b.skip_reason,
            name:
              b.block?.title ||
              (b.block?.block_type === 'aerobic'
                ? 'el aeróbico'
                : b.block?.block_type === 'circuit'
                  ? 'el circuito'
                  : null),
          })),
        ])
        setWellbeingLogs(wellbeingRows)
        setForms(formRows || [])
      } catch (err) {
        console.error('[useCoachAlerts] fetch', err)
        if (!cancelled && reqIdRef.current === myReqId) setError(err)
      } finally {
        if (!cancelled && reqIdRef.current === myReqId) setLoading(false)
      }
    }

    run()
    return () => {
      cancelled = true
    }
  }, [refreshTick])

  // Pre-computamos last log date por alumno (solo se rehace si cambian
  // los logs).
  const lastLogDateByStudent = useMemo(() => {
    const map = new Map()
    for (const l of logs) {
      const sid = l.student_id
      const ymd = String(l.logged_date).slice(0, 10)
      const cur = map.get(sid)
      if (!cur || ymd > cur) map.set(sid, ymd)
    }
    return map
  }, [logs])

  // Adherencia por SEMANAS CERRADAS (lun-dom ya terminadas).
  //   target    = sessions_per_week del plan training activo (>0)
  //   completed = días distintos entrenados en esa semana (cap a target)
  // Nunca se mide la semana en curso (evita el falso positivo de
  // principio de semana). Devolvemos por alumno un array ascendente de
  // semanas cerradas; la lógica pura (computeLowAdherence /
  // computeAdherenceDecline) decide los umbrales.
  const weeklyByStudent = useMemo(() => {
    const WEEKS = ALERT_THRESHOLDS.ADHERENCE_DECLINE_WEEKS + 2

    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const dow = today.getDay() // 0=dom..6=sáb
    const thisMonday = new Date(today)
    thisMonday.setDate(today.getDate() + (dow === 0 ? -6 : 1 - dow))

    // target + start_date del plan training activo, por alumno
    const meta = new Map()
    for (const s of students) {
      const a = (s.plan_assignments || []).find((x) => {
        const pt = x.plan_type || x.plan?.plan_type || 'training'
        if (pt !== 'training') return false
        return x.status ? x.status === 'active' : !!x.active
      })
      const spw = Number(a?.plan?.sessions_per_week)
      if (Number.isFinite(spw) && spw > 0) {
        meta.set(s.id, {
          target: spw,
          start: a?.start_date ? String(a.start_date).slice(0, 10) : null,
        })
      }
    }

    // fechas distintas entrenadas por alumno (dentro de los logs traídos)
    const datesByStudent = new Map()
    for (const l of logs) {
      // v90: un día opcional no cuenta como sesión de la semana
      if (isOptionalLog(l)) continue
      const ymd = String(l.logged_date).slice(0, 10)
      if (!datesByStudent.has(l.student_id)) datesByStudent.set(l.student_id, new Set())
      datesByStudent.get(l.student_id).add(ymd)
    }

    const map = new Map()
    for (const [sid, { target, start }] of meta) {
      const dates = datesByStudent.get(sid) || new Set()
      const weeks = []
      // de la más vieja (i=WEEKS) a la más reciente (i=1) → ascendente
      for (let i = WEEKS; i >= 1; i--) {
        const ws = new Date(thisMonday)
        ws.setDate(thisMonday.getDate() - 7 * i)
        const we = new Date(ws)
        we.setDate(ws.getDate() + 6)
        const wsY = formatYMD(ws)
        const weY = formatYMD(we)
        // solo semanas completas bajo el plan (no penalizar pre-asignación)
        if (start && wsY < start) continue
        let completed = 0
        for (const d of dates) if (d >= wsY && d <= weY) completed += 1
        const capped = Math.min(completed, target)
        const pct = Math.round((capped / target) * 100)
        weeks.push({ weekStart: wsY, completed, target, pct })
      }
      if (weeks.length > 0) map.set(sid, weeks)
    }
    return map
  }, [students, logs])

  const alerts = useMemo(
    () =>
      computeAllAlerts({
        students,
        lastLogDateByStudent,
        weeklyByStudent,
        recentLogs: logs,
        wellbeingLogs,
        skippedLogs,
        forms,
        today: new Date(),
      }),
    [students, lastLogDateByStudent, weeklyByStudent, logs, wellbeingLogs, skippedLogs, forms]
  )

  // Números del encabezado del dashboard (rediseño 2026-09-26):
  //   activeCount   personas activas
  //   trainedToday  cuántas de ellas registraron algo hoy
  //   lastWeekPct   cumplimiento de la última semana cerrada (todas)
  const summary = useMemo(() => {
    const ids = new Set(students.map((s) => s.id))
    const todayYmd = formatYMD(new Date())
    const trained = new Set()
    for (const l of logs) {
      if (String(l.logged_date).slice(0, 10) === todayYmd && ids.has(l.student_id)) {
        trained.add(l.student_id)
      }
    }
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const dow = today.getDay()
    const lastMonday = new Date(today)
    lastMonday.setDate(today.getDate() + (dow === 0 ? -6 : 1 - dow) - 7)
    return {
      activeCount: students.length,
      trainedToday: trained.size,
      lastWeekPct: computeLastWeekCompliance(weeklyByStudent, formatYMD(lastMonday)),
    }
  }, [students, logs, weeklyByStudent])

  function refresh() {
    setRefreshTick((t) => t + 1)
  }

  return { loading, error, alerts, summary, refresh }
}

// ── Date utils locales ──
function formatYMD(date) {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function addDaysSafe(date, n) {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + n)
  return d
}

// v95: en un plan con semanas, el esfuerzo indicado depende de cuándo entrenó.
// Sin esto, una semana 3 pedida a PSE 9 saltaría como "por encima de lo indicado".
function withWeekPrescription(logRows, students) {
  const assignments = new Map()
  for (const s of students || []) {
    for (const a of s.plan_assignments || []) assignments.set(`${s.id}|${a.plan_id}`, a)
  }
  return logRows.map((l) => {
    const a = assignments.get(`${l.student_id}|${l.plan_id}`)
    if (!a || !l.plan_exercise) return l
    return {
      ...l,
      plan_exercise: exerciseForDate(l.plan_exercise, {
        startDate: a.start_date,
        durationWeeks: a.plan?.duration_weeks,
        date: l.logged_date,
      }),
    }
  })
}
