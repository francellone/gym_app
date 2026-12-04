// ============================================================
// celebrationModel.js — de hito a "qué se muestra" (Etapa 3)
// ------------------------------------------------------------
// Puro. Traduce un hito (el que acaba de otorgar award_milestone o uno
// pendiente de la base) a un modelo de pantalla: nivel visual, claves de
// i18n con sus variables, estadísticas y cuánto confeti. Los componentes
// solo pintan esto.
//
// Niveles (decisión Franco 2026-09-24, maqueta "Celebraciones de la app"):
//   toast  → día completo o mejor marca (se va solo)
//   sheet  → semana completa (hoja desde abajo, se cierra a mano)
//   full   → plan terminado (pantalla completa)
// El día parcial no pasa por acá: ya tiene su banner ámbar en Entrenar.
// ============================================================

import { groupExercisesIntoBlocks, DAY_SECTION_IDS } from '@/features/plans/helpers'
import {
  closedSessionDates,
  detectDayMilestone,
  detectWeekMilestone,
  detectPlanMilestone,
  detectExtraDayMilestone,
  buildWeekStatuses,
  isoWeekKey,
} from './milestoneRules'
import { computeWeekAdherence } from '@/features/plans/assignmentHelpers'
import { isWeekComplete } from '@/features/workouts/sessionProgress'
import { isDayStateClosed } from '@/features/workouts/completionRules'
import { mandatoryDays, optionalDaysIn } from '@/features/plans/optionalDays'

export const LEVEL_RANK = { toast: 1, sheet: 2, full: 3 }
export const CONFETTI = {
  toast: 60,
  extra: 90,
  best: 30,
  sheet: 140,
  full: { strong: 220, good: 120, gentle: 0 },
}
export const BEST_TOAST_MS = 7000
export const TOAST_MS = 4200

// Plan en bloques por sección (mismo armado que TodayWorkoutPage).
export function buildBlocksBySection(planExercises, planBlocks) {
  const bySection = {}
  for (const b of groupExercisesIntoBlocks(planExercises || [], planBlocks || [])) {
    if (!b.section) continue
    if (!bySection[b.section]) bySection[b.section] = []
    bySection[b.section].push(b)
  }
  return bySection
}

export function activeDaysOf(blocksBySection) {
  return DAY_SECTION_IDS.filter((id) => (blocksBySection?.[id] || []).length > 0)
}

// "day_b" → "B"
export function dayLetter(dayId) {
  return (
    String(dayId || '')
      .split('_')[1]
      ?.toUpperCase() || ''
  )
}

// ============================================================
// Candidatos en vivo al cerrar un día (complete o partial)
// ------------------------------------------------------------
// prevStates / nextStates: mapas día → estado de la FECHA guardada.
// activity: { logs, blockLogs } del plan (todas las fechas, ya incluye
// lo recién guardado). Devuelve la lista ordenada día → semana → plan.
// ============================================================
export function computeLiveCandidates({
  dayId,
  date,
  prevStates,
  nextStates,
  assignment,
  blocksBySection,
  activity,
  optionalDays,
  today,
} = {}) {
  const prevState = prevStates?.[dayId]
  const nextState = nextStates?.[dayId]
  if (!isDayStateClosed(nextState) || isDayStateClosed(prevState)) return []

  // v90: un día OPCIONAL no toca semana, racha ni plan; solo su festejo.
  const activeDays = activeDaysOf(blocksBySection)
  const optionalIds = optionalDaysIn(activeDays, optionalDays)
  if (optionalIds.includes(dayId)) {
    const extraM = detectExtraDayMilestone({ prevStates, nextStates, date, dayId, optionalIds })
    return extraM ? [extraM] : []
  }
  const mandatory = new Set(mandatoryDays(activeDays, optionalDays))

  const out = []
  const dayM = detectDayMilestone({ prevState, nextState, date, dayId })
  if (dayM) out.push(dayM)

  const closed = closedSessionDates({
    activeDays,
    optionalDays,
    blocksBySection,
    logs: activity?.logs,
    blockLogs: activity?.blockLogs,
  })
  // Antes del guardado la fecha ya contaba si OTRO día (obligatorio)
  // estaba cerrado.
  const otherWasClosed = Object.entries(prevStates || {}).some(
    ([id, st]) => id !== dayId && mandatory.has(id) && isDayStateClosed(st)
  )
  const prevClosed = otherWasClosed ? closed : closed.filter((d) => d !== date)
  const nextClosed = closed.includes(date) ? closed : [...closed, date].sort()

  const weekM = detectWeekMilestone({
    assignment,
    prevDates: prevClosed,
    nextDates: nextClosed,
    date,
    today,
  })
  if (weekM) out.push(weekM)

  const planM = detectPlanMilestone({
    assignment,
    closedDates: nextClosed,
    today,
    weekMilestone: weekM,
  })
  if (planM) out.push(enrichPlanCandidate(planM, { assignment, closedDates: nextClosed, today }))
  return out
}

// ============================================================
// Al DESMARCAR (decisión Franco 2026-09-25): "si se desmarca, que la coach
// no reciba el aviso". Qué hitos dejan de ser ciertos para la fecha:
//   - día: antes había un día completo en la fecha y ya no;
//   - semana: la fecha dejó de contar como sesión cerrada y, sin ella, la
//     semana ya no llega a lo previsto;
//   - plan: la semana revocada es la última del plan y el plan todavía no
//     venció (vencido, el cierre por fecha vale igual).
// ============================================================
export function hasLostClosure(prevStates, nextStates) {
  const prev = Object.values(prevStates || {})
  const next = Object.values(nextStates || {})
  const hadComplete = prev.includes('complete')
  const hasComplete = next.includes('complete')
  const hadClosed = prev.some(isDayStateClosed)
  const hasClosed = next.some(isDayStateClosed)
  return (hadComplete && !hasComplete) || (hadClosed && !hasClosed)
}

export function computeLiveRevocations({
  date,
  prevStates,
  nextStates,
  assignment,
  blocksBySection,
  activity,
  optionalDays,
  today,
} = {}) {
  const out = []
  // v90: los días opcionales se miran aparte (hito extra_day).
  const activeDays = activeDaysOf(blocksBySection)
  const optionalIds = optionalDaysIn(activeDays, optionalDays)
  const pick = (states, opt) =>
    Object.entries(states || {})
      .filter(([id]) => optionalIds.includes(id) === opt)
      .map(([, st]) => st)
  const prevExtra = pick(prevStates, true)
  const nextExtra = pick(nextStates, true)
  if (prevExtra.includes('complete') && !nextExtra.includes('complete')) {
    out.push({ kind: 'extra_day', periodKey: date })
  }
  const prev = pick(prevStates, false)
  const next = pick(nextStates, false)
  if (prev.includes('complete') && !next.includes('complete')) {
    out.push({ kind: 'day_complete', periodKey: date })
  }
  const lostSession = prev.some(isDayStateClosed) && !next.some(isDayStateClosed)
  if (!lostSession || !assignment) return out

  const closed = closedSessionDates({
    activeDays,
    optionalDays,
    blocksBySection,
    logs: activity?.logs,
    blockLogs: activity?.blockLogs,
  }).filter((d) => d !== date)
  const anchor = new Date(`${date}T12:00:00`)
  const now = today || new Date()
  const withDate = computeWeekAdherence(assignment, [...closed, date], anchor, now)
  const withoutDate = computeWeekAdherence(assignment, closed, anchor, now)
  if (!isWeekComplete(withDate) || isWeekComplete(withoutDate)) return out

  const weekKey = isoWeekKey(date)
  out.push({ kind: 'week_complete', periodKey: weekKey })
  const end = assignment.expected_end_date
  if (end && isoWeekKey(end) === weekKey && new Date(`${end}T23:59:59`) >= now) {
    out.push({ kind: 'plan_complete', periodKey: String(assignment.id) })
  }
  return out
}

// Suma al payload del plan lo que la pantalla de cierre necesita para
// poder mostrarse más tarde (hito pendiente) sin volver a calcular:
// semanas completas, título del plan y el mensaje de la coach.
export function enrichPlanCandidate(candidate, { assignment, closedDates, today } = {}) {
  const end = assignment?.expected_end_date
  const now = today || new Date()
  const until = end && new Date(`${end}T12:00:00`) < now ? new Date(`${end}T12:00:00`) : now
  const weeks = buildWeekStatuses({
    assignments: [assignment],
    closedDates,
    fromDate: assignment?.start_date,
    today: until,
  })
  return {
    ...candidate,
    payload: {
      ...candidate.payload,
      weeks_complete: weeks.filter((w) => w.status === 'complete').length,
      plan_title: assignment?.plan?.title ?? null,
      message: assignment?.plan?.completion_message ?? null,
    },
  }
}

// La hoja de semana suma la racha: cuántas semanas seguidas, si esta semana
// ganó un comodín y si la racha llegó a un número que se celebra (el hito
// de racha se otorga igual, pero se muestra dentro de esta hoja).
export function withStreak(weekItem, streakState, { streakMilestoneNew = false } = {}) {
  if (!weekItem || !streakState) return weekItem
  const weeks = Number(streakState.streak) || 0
  const stats = [...(weekItem.stats || [])]
  if (weeks > 0) stats.push({ value: String(weeks), labelKey: 'celebrations.week.statStreak' })
  return {
    ...weekItem,
    stats,
    streakWeeks: weeks,
    streakHighlight: streakMilestoneNew && weeks > 0,
    freezeEarned: !!streakState.freezeEarnedThisWeek,
    freezes: streakState.freezes ?? 0,
  }
}

// De varios hitos otorgados a la vez se muestra el de más nivel; los
// demás quedan registrados igual (y la coach recibe sus avisos).
export function pickTopCelebration(items) {
  let best = null
  for (const it of items || []) {
    if (!it) continue
    if (!best || LEVEL_RANK[it.level] > LEVEL_RANK[best.level]) best = it
  }
  return best
}

// ============================================================
// Hito → modelo de pantalla
// milestone: { id, kind, period_key, payload, created_by } (fila de la
// base o armado a partir del candidato + respuesta de la RPC).
// ============================================================
export function toCelebration(milestone, { studentId } = {}) {
  if (!milestone) return null
  const p = milestone.payload || {}
  const base = { id: milestone.id ?? null, kind: milestone.kind }
  const fromCoach = !!(milestone.created_by && studentId && milestone.created_by !== studentId)

  if (milestone.kind === 'day_complete') {
    return {
      ...base,
      level: 'toast',
      confetti: CONFETTI.toast,
      titleKey: 'celebrations.day.title',
      titleVars: { letter: dayLetter(p.day_id) },
      bodyKey: fromCoach ? 'celebrations.day.bodyFromCoach' : 'celebrations.day.body',
      bodyVars: { date: milestone.period_key },
      fromCoach,
    }
  }

  // v90 — día extra: hoja chica con lluvia de estrellitas.
  if (milestone.kind === 'extra_day') {
    return {
      ...base,
      level: 'sheet',
      confetti: CONFETTI.extra,
      confettiShape: 'star',
      icon: '⭐',
      titleKey: 'celebrations.extra.title',
      bodyKey: fromCoach ? 'celebrations.extra.bodyFromCoach' : 'celebrations.extra.body',
      bodyVars: { date: milestone.period_key },
      stats: [],
      fromCoach,
    }
  }

  if (milestone.kind === 'week_complete') {
    const expected = Number(p.expected) || 0
    const completed = Number(p.completed) || expected
    return {
      ...base,
      level: 'sheet',
      confetti: CONFETTI.sheet,
      titleKey: 'celebrations.week.title',
      bodyKey: 'celebrations.week.body',
      bodyVars: { count: expected },
      weekStart: p.week_start ?? null,
      stats: [{ value: `${completed}/${expected}`, labelKey: 'celebrations.week.statSessions' }],
      fromCoach,
    }
  }

  if (milestone.kind === 'plan_complete') {
    const tone = ['strong', 'good', 'gentle'].includes(p.tone) ? p.tone : 'good'
    const hasAdh = Number(p.sessions_expected) > 0 && p.sessions_closed != null
    const perTen = hasAdh ? Math.round((Number(p.adherence) || 0) * 10) : null
    let bodyKey = 'celebrations.plan.bodyNoData'
    if (hasAdh)
      bodyKey =
        tone === 'gentle' ? 'celebrations.plan.body.gentle' : `celebrations.plan.body.${tone}`
    const stats = []
    if (hasAdh) {
      stats.push({
        value: `${p.sessions_closed}/${p.sessions_expected}`,
        labelKey: 'celebrations.plan.statSessions',
      })
    }
    if (p.weeks_complete != null) {
      stats.push({ value: String(p.weeks_complete), labelKey: 'celebrations.plan.statWeeks' })
    }
    return {
      ...base,
      level: 'full',
      tone,
      confetti: CONFETTI.full[tone],
      titleKey: `celebrations.plan.title.${tone}`,
      bodyKey,
      bodyVars: { n: perTen, closed: p.sessions_closed, expected: p.sessions_expected },
      planTitle: p.plan_title ?? null,
      message: p.message ?? null,
      autoMessageKey: `celebrations.plan.autoMessage.${tone === 'gentle' ? 'gentle' : 'default'}`,
      stats,
      fromCoach,
    }
  }
  if (milestone.kind === 'streak') {
    const weeks = Number(p.weeks) || 0
    return {
      ...base,
      level: 'sheet',
      confetti: CONFETTI.sheet,
      titleKey: 'celebrations.streak.title',
      titleVars: { count: weeks },
      bodyKey: 'celebrations.streak.body',
      bodyVars: { count: weeks },
      streakWeeks: weeks,
      stats: [],
      fromCoach,
    }
  }

  if (milestone.kind === 'streak_freeze_used') {
    const weeks = Number(p.streak) || 0
    return {
      ...base,
      level: 'sheet',
      confetti: 0,
      eyebrowKey: 'celebrations.freeze.eyebrow',
      titleKey: 'celebrations.freeze.title',
      bodyKey: 'celebrations.freeze.body',
      bodyVars: { count: weeks },
      streakWeeks: weeks,
      showFreezeUsed: true,
      stats: [],
      fromCoach,
    }
  }

  if (milestone.kind === 'personal_best') {
    const unit =
      {
        reps: 'reps',
        seconds: 'seconds',
        reps_at_weight: 'repsAtWeight',
        seconds_at_weight: 'secondsAtWeight',
      }[p.metric] || 'kg'
    return {
      ...base,
      level: 'toast',
      variant: 'best',
      confetti: CONFETTI.best,
      titleKey: p.exercise_name ? 'celebrations.best.title' : 'celebrations.best.titleNoName',
      titleVars: { exercise: p.exercise_name ?? '' },
      bodyKey: `celebrations.best.body.${unit}`,
      bodyVars: { value: p.value, previous: p.previous_max, weight: p.weight ?? null },
      planExerciseId: p.plan_exercise_id ?? null,
      fromCoach,
    }
  }
  return null
}
