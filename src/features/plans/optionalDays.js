// ============================================================
// optionalDays.js — días opcionales del plan ("día extra", v90)
// ------------------------------------------------------------
// Pedido de la coach (2026-12-04): en un plan de N días por semana, sumar
// días OPCIONALES. Regla de Franco: suman pero nunca restan, y no
// reemplazan a un obligatorio.
//
//   - plans.optional_days (jsonb): {"day_c": {"message": "..."}}.
//   - En el armador la coach elige CUÁNTOS opcionales quiere. Son siempre
//     las letras que siguen a las obligatorias: con 2 sesiones por semana y
//     1 opcional, A y B son obligatorios y C es opcional. Así
//     sessions_per_week sigue siendo "cuántos días cuentan" y la cantidad
//     de secciones es sessions_per_week + opcionales.
//   - Una FECHA cuenta como día del plan si cerró algún día obligatorio
//     (adherencia, racha, cumplimiento, festejo de semana y de plan). Una
//     fecha con solo días opcionales es una fecha EXTRA: se festeja y se
//     muestra aparte, nunca entra en esas cuentas.
//
// message NULL o ausente = texto automático en el idioma de quien lo lee.
// Funciones puras.
// ============================================================

import { DAY_SECTION_IDS } from './helpers'

export const OPTIONAL_DAY_MESSAGE_MAX = 500
export const MAX_DAYS = DAY_SECTION_IDS.length

// Lo que venga de la base (null, string JSON, objeto) → objeto limpio.
export function normalizeOptionalDays(raw) {
  let obj = raw
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj)
    } catch {
      obj = null
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
  const out = {}
  for (const id of DAY_SECTION_IDS) {
    const v = obj[id]
    if (!v || typeof v !== 'object') continue
    const msg = typeof v.message === 'string' ? v.message.trim() : ''
    out[id] = msg ? { message: msg.slice(0, OPTIONAL_DAY_MESSAGE_MAX) } : {}
  }
  return out
}

// Acepta el plan entero o directamente su optional_days.
function optionalMapOf(planOrMap) {
  if (!planOrMap) return {}
  if (Object.prototype.hasOwnProperty.call(planOrMap, 'optional_days')) {
    return normalizeOptionalDays(planOrMap.optional_days)
  }
  return normalizeOptionalDays(planOrMap)
}

export function optionalDayIds(planOrMap) {
  const map = optionalMapOf(planOrMap)
  return DAY_SECTION_IDS.filter((id) => map[id])
}

export function isOptionalDay(planOrMap, dayId) {
  return optionalDayIds(planOrMap).includes(dayId)
}

export function optionalCountOf(planOrMap) {
  return optionalDayIds(planOrMap).length
}

// Días que cuentan. Si por algún motivo TODOS quedaran opcionales (dato
// viejo o editado a mano), se tratan como obligatorios: preferimos contar
// de más a dejar a alguien sin semanas.
export function mandatoryDays(activeDays, planOrMap) {
  const opt = new Set(optionalDayIds(planOrMap))
  const days = (activeDays || []).filter((id) => !opt.has(id))
  return days.length > 0 ? days : [...(activeDays || [])]
}

export function optionalDaysIn(activeDays, planOrMap) {
  const mandatory = new Set(mandatoryDays(activeDays, planOrMap))
  return (activeDays || []).filter((id) => !mandatory.has(id))
}

// Mensaje de invitación guardado (null = automático).
export function optionalDayMessage(planOrMap, dayId) {
  return optionalMapOf(planOrMap)[dayId]?.message ?? null
}

// ── Armador ─────────────────────────────────────────────────────────────
// Ids opcionales según sesiones por semana + cantidad de opcionales.
export function optionalIdsFor(sessionsPerWeek, optionalCount) {
  const spw = Math.max(1, Math.min(MAX_DAYS, parseInt(sessionsPerWeek) || 1))
  const n = Math.max(0, Math.min(MAX_DAYS - spw, parseInt(optionalCount) || 0))
  return DAY_SECTION_IDS.slice(spw, spw + n)
}

// Arma el jsonb a guardar conservando los mensajes que ya había por día.
// `messages`: { day_c: 'texto' } (vacío o igual al automático → null).
export function buildOptionalDays(
  sessionsPerWeek,
  optionalCount,
  messages = {},
  isAuto = () => false
) {
  const out = {}
  for (const id of optionalIdsFor(sessionsPerWeek, optionalCount)) {
    const text = String(messages?.[id] ?? '').trim()
    out[id] = text && !isAuto(text) ? { message: text.slice(0, OPTIONAL_DAY_MESSAGE_MAX) } : {}
  }
  return out
}

// ── Registros ───────────────────────────────────────────────────────────
// ¿Este registro es de un día opcional? Lee la sección del embed del plan
// (plan_exercise / plan_block) o la del propio registro, y optional_days
// del embed `plan`. Sin esos datos → false (cuenta como siempre).
export function isOptionalLog(log) {
  if (!log) return false
  const section = log.plan_exercise?.section ?? log.plan_block?.section ?? log.section ?? null
  if (!section) return false
  const map = log.plan?.optional_days ?? log.optional_days ?? null
  return optionalDayIds(normalizeOptionalDays(map)).includes(section)
}
