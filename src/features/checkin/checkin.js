/**
 * Check-in semanal automático (v83, 2026-12-01).
 *
 * Diseño y decisiones: artifact "Check-in semanal automático" y la migración
 * supabase/migrations/20261201150000_v83_check_in_semanal.sql.
 *
 * - Cada coach elige una vez su check-in semanal y su formulario de fin de
 *   plan (tabla coach_auto_forms). La base genera los envíos sola.
 * - La pregunta fija (weekly_feeling, escala 1-5) va siempre primera. No
 *   vive en la plantilla: la agrega la base al armar el envío.
 */

import { supabase } from '@/lib/supabase'

export const ANCHOR_QUESTION_ID = 'weekly_feeling'
export const COMMENT_QUESTION_ID = 'weekly_comment'
export const AUTO_TRIGGERS = ['auto_weekly', 'auto_plan_end']

// Más de esto y el check-in deja de responderse en un minuto. Desde v92 es
// un límite firme: la app no deja elegir ni guardar un check-in que lo pase,
// y la base corta en este mismo número (_auto_form_snapshot).
export const WEEKLY_MAX_EXTRA_QUESTIONS = 4

// Desde esta fecha la celebración de semana completa del chat lleva al
// check-in en vez de hacer la pregunta abierta (1 de 56 respondida).
export const CHECKIN_LAUNCH_DATE = '2026-12-01'

const DEFAULT_TZ = 'America/Argentina/Cordoba'

export function isAutoTrigger(triggerType) {
  return AUTO_TRIGGERS.includes(triggerType)
}

/** Preguntas de una plantilla (módulos habilitados), sin las fijas. */
export function countTemplateQuestions(config) {
  return (config?.modules || [])
    .filter((m) => m?.enabled !== false)
    .flatMap((m) => m?.questions || [])
    .filter((q) => q?.id !== ANCHOR_QUESTION_ID && q?.id !== COMMENT_QUESTION_ID).length
}

/** ¿Esta plantilla tiene más preguntas de las que admite el check-in semanal? */
export function exceedsWeeklyLimit(config) {
  return countTemplateQuestions(config) > WEEKLY_MAX_EXTRA_QUESTIONS
}

/** Zona horaria del dispositivo, o null si el navegador no la informa. */
export function deviceTimezone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof tz === 'string' && tz.length > 0 && tz.length <= 64 ? tz : null
  } catch {
    return null
  }
}

/**
 * Le informa a la base la zona horaria del celular. La base la valida y solo
 * escribe si cambió. Nunca tira: si falla, se usa la de Córdoba.
 */
export async function syncMyTimezone(tz = deviceTimezone()) {
  if (!tz) return false
  try {
    const { error } = await supabase.rpc('set_my_timezone', { p_tz: tz })
    return !error
  } catch {
    return false
  }
}

/**
 * Al cerrar el último día de la semana: la base genera el check-in si
 * corresponde y devuelve el pendiente de quien entrena (o null).
 * @returns {Promise<{assignment_id: string, trigger_type: string, period_start: string}|null>}
 */
export async function requestMyCheckin() {
  try {
    const { data, error } = await supabase.rpc('request_my_checkin')
    if (error) return null
    const row = Array.isArray(data) ? data[0] : data
    return row?.assignment_id ? row : null
  } catch {
    return null
  }
}

// 'YYYY-MM-DD' → medianoche LOCAL de ese día. new Date('2026-12-07') es
// medianoche UTC, que en Córdoba cae a las 21 h del día anterior.
export function localMidnightISO(ymd) {
  const [y, m, d] = String(ymd || '')
    .slice(0, 10)
    .split('-')
    .map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d).toISOString()
}

/**
 * ¿Esta celebración de semana completa del chat ya es de la época del
 * check-in? Las anteriores conservan su pregunta abierta, como quedaron.
 */
export function isCheckinEraWeekEvent(event) {
  if (event?.kind !== 'week_complete') return false
  const at = String(event.occurred_at || event.created_at || '')
  return at.slice(0, 10) >= CHECKIN_LAUNCH_DATE
}

export { DEFAULT_TZ }
