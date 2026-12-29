// ============================================================
// Progresión por semanas (v95).
//
// La semana 1 son los valores de siempre (suggested_*). `week_targets` guarda
// solo lo que cambia después: { "2": { reps: "4", pse: "7" } }.
//
// Reglas de lectura, las mismas para el armador y para quien entrena:
//   - Una semana sin cambios es igual a la semana 1.
//   - Series, reps, % y esfuerzo que no se cargan se toman de la semana 1.
//   - Los kilos son opcionales: si la semana cambia algo y no tiene kilos, los
//     elige la persona según el esfuerzo. No se arrastran los de la semana 1,
//     porque contradirían el cambio.
//   - Cada semana son 7 días desde el inicio del plan. Pasado el final, sigue
//     la última.
// ============================================================
import { displayReps } from './helpers'

export const WEEK_FIELDS = ['sets', 'reps', 'kg', 'pct', 'pse']
export const MAX_WEEKS = 12

const isEmpty = (v) => v == null || String(v).trim() === ''

/** Deja solo semanas 2+ con algún valor cargado, todo como texto. */
export function normalizeWeekTargets(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [week, values] of Object.entries(raw)) {
    if (!(Number.isInteger(Number(week)) && Number(week) >= 2)) continue
    const clean = {}
    for (const f of WEEK_FIELDS) {
      if (!isEmpty(values?.[f])) clean[f] = String(values[f]).trim()
    }
    if (Object.keys(clean).length > 0) out[String(Number(week))] = clean
  }
  return out
}

/** Cambia un valor de una semana; vacío lo borra y vuelve a la semana 1. */
export function setWeekValue(targets, week, field, value) {
  const current = { ...(targets?.[week] || {}) }
  if (isEmpty(value)) delete current[field]
  else current[field] = value
  const next = { ...(targets || {}) }
  if (Object.keys(current).length > 0) next[week] = current
  else delete next[week]
  return next
}

export function hasWeekTargets(targets, durationWeeks) {
  const max = parseInt(durationWeeks) || 0
  return Object.keys(normalizeWeekTargets(targets)).some((w) => Number(w) <= max)
}

const dayNumber = (ymd) => {
  const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 86400000
}

/**
 * Semana del plan (1..duración) que corresponde a una fecha 'yyyy-MM-dd'.
 * null si el plan no tiene inicio o duración: ahí no hay semanas que contar.
 */
export function planWeekFor(startDate, dateYmd, durationWeeks) {
  const total = parseInt(durationWeeks) || 0
  if (!startDate || !dateYmd || total < 1) return null
  const days = dayNumber(dateYmd) - dayNumber(startDate)
  if (!Number.isFinite(days)) return null
  return Math.min(total, Math.max(1, Math.floor(days / 7) + 1))
}

/** ¿Esa semana deja los kilos a elección de la persona? */
export function isFreeWeight(targets, week) {
  const changes = targets?.[week]
  return !!changes && Object.keys(changes).length > 0 && isEmpty(changes.kg)
}

/**
 * Fila de plan_exercises (formato DB) con los valores de esa semana puestos en
 * suggested_*, para que el resto de la app la lea como siempre.
 */
export function exerciseForWeek(row, week) {
  const changes = normalizeWeekTargets(row?.week_targets)[String(week)]
  if (!changes) return row
  return {
    ...row,
    suggested_sets: changes.sets
      ? parseInt(changes.sets) || row.suggested_sets
      : row.suggested_sets,
    suggested_reps: changes.reps ?? row.suggested_reps,
    suggested_weights: changes.kg ?? null,
    suggested_weight: changes.kg ?? null,
    pct_1rm: changes.pct != null ? Number(changes.pct) : row.pct_1rm,
    suggested_pse: changes.pse ?? row.suggested_pse,
  }
}

/** Lo mismo para un registro, según la fecha en que se hizo. */
export function exerciseForDate(row, { startDate, durationWeeks, date }) {
  return exerciseForWeek(row, planWeekFor(startDate, date, durationWeeks))
}

/** Resumen por semana para leer el mes de un vistazo. */
export function weekSummaries(row, durationWeeks) {
  const targets = normalizeWeekTargets(row?.week_targets)
  const max = parseInt(durationWeeks) || 0
  return Object.keys(targets)
    .map(Number)
    .filter((w) => w <= max)
    .sort((a, b) => a - b)
    .map((week) => {
      const ex = exerciseForWeek(row, week)
      return {
        week,
        sets: ex.suggested_sets,
        reps: displayReps(ex.suggested_reps),
        kg: targets[week].kg || null,
        pct: row.weight_mode === 'pct_1rm' ? ex.pct_1rm : null,
        pse: ex.suggested_pse,
      }
    })
}

/**
 * Pone el mismo esfuerzo en una semana, para todos los ejercicios de fuerza de
 * las secciones indicadas. La semana 1 escribe en suggested_pse.
 */
export function setWeekEffort(planBlocks, sectionIds, week, pse) {
  const next = { ...planBlocks }
  for (const id of sectionIds) {
    next[id] = (planBlocks[id] || []).map((b) =>
      b.block_type !== 'strength'
        ? b
        : {
            ...b,
            exercises: (b.exercises || []).map((ex) =>
              week === 1
                ? { ...ex, suggested_pse: pse }
                : { ...ex, week_targets: setWeekValue(ex.week_targets, week, 'pse', pse) }
            ),
          }
    )
  }
  return next
}
