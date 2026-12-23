/**
 * Tabla de check-ins de la semana (2026-12-23).
 *
 * Pedido de la coach: ver todos los check-ins juntos, sin entrar persona por
 * persona ni formulario por formulario. Acá vive la lógica pura: de los
 * envíos automáticos de una semana y sus respuestas arma columnas, filas,
 * orden y resumen. Los componentes solo dibujan.
 *
 * Las preguntas las escribe cada coach, así que las columnas no son fijas:
 * salen de las preguntas cerradas (escala, sí/no, opciones) de los envíos de
 * esa semana. Las de texto van al detalle de la fila.
 */

import { ALERT_THRESHOLDS } from '@/features/dashboard/alerts'
import { ANCHOR_QUESTION_ID, COMMENT_QUESTION_ID } from './checkin'

const CLOSED_TYPES = new Set(['scale', 'boolean', 'select', 'multiselect', 'radio'])
const OPEN_STATUSES = new Set(['pending', 'in_progress'])

// ── Semanas (lunes a domingo, como la base) ────────────────────────────────
function pad(n) {
  return String(n).padStart(2, '0')
}
export function toYMD(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export function fromYMD(ymd) {
  const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}
/** Lunes de la semana de una fecha, como 'YYYY-MM-DD'. */
export function weekStartOf(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return toYMD(d)
}
export function shiftWeek(ymd, weeks) {
  const d = fromYMD(ymd)
  d.setDate(d.getDate() + weeks * 7)
  return toYMD(d)
}
export function weekEndOf(ymd) {
  const d = fromYMD(ymd)
  d.setDate(d.getDate() + 6)
  return toYMD(d)
}

// ── Preguntas y valores ────────────────────────────────────────────────────
function questionsOf(snapshot) {
  return (snapshot?.modules || [])
    .filter((m) => m?.enabled !== false)
    .flatMap((m) => m?.questions || [])
}

function labelOf(q, lang) {
  return (lang && q?.i18n?.[lang]?.label) || q?.label || ''
}

export function isYes(value) {
  return value === true || value === 'true' || value === 'si' || value === 'sí' || value === 'yes'
}

function isEmpty(value) {
  return (
    value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)
  )
}

const normalize = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

/** ¿La pregunta habla de dolor o molestia? Mismas palabras que las alertas. */
export function isPainQuestion(q) {
  const text = normalize(`${q?.label || ''} ${q?.i18n?.en?.label || ''}`)
  return ALERT_THRESHOLDS.PAIN_KEYWORDS.some((k) => text.includes(normalize(k)))
}

// Las opciones las escribe la coach y no traen "bueno/malo". Se pinta solo
// lo que se reconoce por la palabra; lo demás queda neutro.
const TONE_WORDS = [
  ['bad', ['mala', 'malo', 'demasiado', 'muy dificil', 'poor', 'too demanding', 'very hard']],
  ['good', ['muy buena', 'buena', 'bueno', 'adecuada', 'very good', 'good', 'just right']],
  ['warn', ['regular', 'exigente', 'dificil', 'fair', 'challenging', 'hard']],
]
export function toneOfOption(text) {
  const n = normalize(text)
  for (const [tone, words] of TONE_WORDS) {
    if (words.some((w) => n.includes(w))) return tone
  }
  return 'neutral'
}

/** Color de una celda: 'good' | 'warn' | 'bad' | 'neutral'. */
export function toneOf(q, value) {
  if (isEmpty(value)) return 'neutral'
  if (q.type === 'scale') {
    const min = Number(q.min ?? 1)
    const max = Number(q.max ?? 5)
    const n = Number(value)
    if (!Number.isFinite(n) || max <= min) return 'neutral'
    const pos = (n - min) / (max - min)
    if (pos <= 0.25) return 'bad'
    if (pos < 0.75) return 'warn'
    return 'good'
  }
  if (q.type === 'boolean') {
    if (!isPainQuestion(q)) return 'neutral'
    return isYes(value) ? 'bad' : 'neutral'
  }
  // Con varias opciones marcadas manda la peor.
  const tones = (Array.isArray(value) ? value : [value]).map(toneOfOption)
  return ['bad', 'warn', 'good'].find((tone) => tones.includes(tone)) || 'neutral'
}

/**
 * Columnas de la tabla: las preguntas cerradas de los check-ins semanales de
 * esa semana, en el orden del envío. La pregunta fija va siempre primera.
 */
export function gridColumns(assignments, lang) {
  const byId = new Map()
  const weekly = (assignments || []).filter((a) => a.trigger_type === 'auto_weekly')
  for (const a of weekly.length ? weekly : assignments || []) {
    for (const q of questionsOf(a.form_snapshot)) {
      if (!q?.id || byId.has(q.id) || !CLOSED_TYPES.has(q.type)) continue
      if (a.trigger_type !== 'auto_weekly' && q.id !== ANCHOR_QUESTION_ID) continue
      byId.set(q.id, { id: q.id, type: q.type, label: labelOf(q, lang), question: q })
    }
  }
  const cols = [...byId.values()]
  cols.sort((x, y) => (y.id === ANCHOR_QUESTION_ID) - (x.id === ANCHOR_QUESTION_ID))
  return cols
}

/** Cuántas semanas seguidas, terminando en esta, lleva sin responder. */
export function unansweredStreak(history, studentId, week) {
  const mine = (history || [])
    .filter((a) => a.student_id === studentId && a.trigger_type === 'auto_weekly')
    .filter((a) => String(a.period_start) <= week)
    .sort((x, y) => String(y.period_start).localeCompare(String(x.period_start)))
  let streak = 0
  for (const a of mine) {
    if (a.status === 'completed') break
    streak += 1
  }
  return streak
}

/**
 * Filas de la semana, una por persona.
 * @param {object[]} history    envíos automáticos de la coach (varias semanas)
 * @param {object[]} submissions respuestas de los envíos de la semana elegida
 * @param {string}   week       lunes de la semana, 'YYYY-MM-DD'
 * @param {object[]} [notes]    notas privadas de la coach sobre esos envíos
 */
export function buildWeekRows(history, submissions, week, lang, notes = []) {
  const ofWeek = (history || []).filter((a) => String(a.period_start).slice(0, 10) === week)
  const columns = gridColumns(ofWeek, lang)
  const subByAssignment = new Map((submissions || []).map((s) => [s.assignment_id, s]))
  // v93: una nota privada por envío (si hubiera más, la más nueva).
  const noteByAssignment = new Map()
  for (const n of [...(notes || [])].sort((x, y) =>
    String(x.created_at).localeCompare(String(y.created_at))
  )) {
    if (n?.context_id && !n.deleted_at) noteByAssignment.set(n.context_id, n)
  }

  const rows = ofWeek.map((a) => {
    const sub = a.status === 'completed' ? subByAssignment.get(a.id) : null
    const responses = sub?.responses || {}
    const questions = questionsOf(a.form_snapshot)
    const qById = new Map(questions.map((q) => [q.id, q]))

    const cells = {}
    for (const c of columns) {
      const q = qById.get(c.id)
      const value = q ? responses[c.id] : undefined
      cells[c.id] = { value, tone: q ? toneOf(q, value) : 'neutral', asked: !!q }
    }

    const painParts = []
    let hasPain = false
    for (const q of questions) {
      if (q.type === 'boolean' && isPainQuestion(q) && isYes(responses[q.id])) hasPain = true
    }
    const texts = []
    for (const q of questions) {
      if (CLOSED_TYPES.has(q.type) && columns.some((c) => c.id === q.id)) continue
      const value = responses[q.id]
      if (isEmpty(value)) continue
      const text = Array.isArray(value) ? value.join(', ') : String(value)
      texts.push({
        id: q.id,
        label: labelOf(q, lang),
        text,
        isComment: q.id === COMMENT_QUESTION_ID,
      })
      const parent = q.conditional?.dependsOn && qById.get(q.conditional.dependsOn)
      if (parent && isPainQuestion(parent)) painParts.push(text)
    }

    const feeling = Number(responses[ANCHOR_QUESTION_ID])
    let state = 'pending'
    if (a.status === 'completed') state = 'answered'
    else if (!OPEN_STATUSES.has(a.status)) state = 'expired'

    return {
      assignmentId: a.id,
      studentId: a.student_id,
      name: a.student?.name || '',
      avatarUrl: a.student?.avatar_url || null,
      isPlanEnd: a.trigger_type === 'auto_plan_end',
      state,
      answeredAt: sub?.submitted_at || a.completed_at || null,
      cells,
      texts,
      hasPain,
      painDetail: painParts[0] || '',
      feeling: Number.isFinite(feeling) ? feeling : null,
      streak: state === 'answered' ? 0 : unansweredStreak(history, a.student_id, week),
      privateNote: noteByAssignment.get(a.id) || null,
    }
  })

  rows.sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name))
  return { columns, rows }
}

// Primero lo que necesita atención: molestia, se sintió mal, varias semanas
// sin responder; después el resto de las respuestas y al final lo pendiente.
function rank(r) {
  if (r.state === 'answered') {
    if (r.hasPain) return 0
    if (r.feeling != null && r.feeling <= 2) return 1
    return 3
  }
  if (r.streak >= 2) return 2
  return 4
}

export function summarizeWeek(rows) {
  const list = rows || []
  const answered = list.filter((r) => r.state === 'answered')
  return {
    total: list.length,
    answered: answered.length,
    unanswered: list.length - answered.length,
    pain: answered.filter((r) => r.hasPain),
    lowFeeling: answered.filter((r) => r.feeling != null && r.feeling <= 2),
    longUnanswered: list.filter((r) => r.state !== 'answered' && r.streak >= 2),
  }
}

/** La semana más reciente (hasta hoy) que tuvo envíos; si no hay, null. */
export function latestWeekWithData(history, today = new Date()) {
  const limit = weekStartOf(today)
  const weeks = (history || [])
    .map((a) => String(a.period_start).slice(0, 10))
    .filter((w) => w <= limit)
    .sort()
  return weeks.length ? weeks[weeks.length - 1] : null
}

// El envío general sale el sábado a las 17 h. Antes de eso, la semana en
// curso solo tiene a quienes ya completaron sus días.
const SEND_DAY = 6 // sábado
const SEND_HOUR = 17

/**
 * Semana con la que abre la tabla. De lunes a sábado a la tarde es la semana
 * anterior, que es la última con el envío completo; después, la que corre.
 * (2026-12-23: con datos reales abría en la semana en curso, que tenía una
 * sola fila porque una persona había cerrado sus días el lunes.)
 */
export function defaultWeek(history, now = new Date()) {
  const current = weekStartOf(now)
  const day = now.getDay()
  const sent = day === 0 || (day === SEND_DAY && now.getHours() >= SEND_HOUR)
  const limit = sent ? current : shiftWeek(current, -1)
  const weeks = [...new Set((history || []).map((a) => String(a.period_start).slice(0, 10)))].sort()
  const upTo = weeks.filter((w) => w <= limit)
  if (upTo.length) return upTo[upTo.length - 1]
  // Sin semanas anteriores (coach que recién empieza): la que haya.
  return latestWeekWithData(history, now)
}

export function filterRows(rows, filter) {
  if (filter === 'pain') return rows.filter((r) => r.hasPain)
  if (filter === 'unanswered') return rows.filter((r) => r.state !== 'answered')
  return rows
}
