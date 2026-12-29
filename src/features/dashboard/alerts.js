// ============================================================
// coachAlerts.js
// ------------------------------------------------------------
// Lógica PURA y testeable de las alertas del dashboard del coach.
// Sin Supabase, sin React. Solo recibe datos crudos + "today" y
// devuelve listas tipadas listas para renderizar.
//
// Convenciones:
//   - Las funciones aceptan today como Date opcional para facilitar
//     tests deterministas.
//   - Todas las dates se manipulan a granularidad día (sin hora).
//   - Los items devueltos comparten la forma:
//       { studentId, name, ...meta }
//     para que la UI pueda renderizarlos uniformemente.
// ============================================================

// ── Umbrales (centralizados para tunearlos en un solo lugar) ──
export const ALERT_THRESHOLDS = {
  // Pago
  PAYMENT_DUE_SOON_DAYS: 7, // pago dentro de N días
  // Plan
  PLAN_EXPIRING_SOON_DAYS: 7, // plan vence dentro de N días
  // Inactividad — contada en DÍAS HÁBILES (lun-vie), no corridos.
  // Decisión Franco 16/06: 3 días hábiles sin entrenar; el finde no
  // cuenta, así que el umbral se "estira" naturalmente a ~4-5 corridos
  // cuando el hueco abarca sábado/domingo.
  INACTIVE_DAYS: 3, // sin loguear hace N+ días HÁBILES
  // Adherencia (G2 — decisión Anto 13a + refinamiento Franco 16/06).
  // Se mide sobre SEMANAS CERRADAS (lun-dom ya terminadas), nunca la
  // semana en curso. adherencia% = días entrenados esa semana /
  // sessions_per_week (cap 100%).
  // Alerta "baja adherencia": la última semana cerrada quedó por debajo
  //   de este umbral. <100 = cualquier falta (decisión Franco 16/06).
  ADHERENCE_LOW_PCT: 100, // dispara si pct última semana < N
  // Alerta "declive": N semanas cerradas consecutivas en baja estricta.
  ADHERENCE_DECLINE_WEEKS: 3, // 3 semanas → 2 caídas consecutivas
  // Esfuerzo por encima de lo indicado (rehecho 2026-11-25, decisión
  // Franco). Antes contaba cada EJERCICIO con PSE >= 8 y alcanzaba con 3:
  // como la coach suele indicar "Muy duro (7-9)", casi todas las personas
  // aparecían ("Esfuerzo alto 20 veces") y la alerta dejó de servir.
  // Ahora cuenta SESIONES en las que la persona reportó una PSE que
  // supera lo indicado:
  //   - con PSE indicada: N+ puntos por encima del tope del rango
  //     ("Duro (5-6)" → desde 8), o llegar a 10 sin que se pidiera
  //     esfuerzo máximo;
  //   - sin PSE indicada: llegar a 10.
  HIGH_RPE_OVER_PRESCRIBED: 2, // puntos por encima del tope indicado
  HIGH_RPE_MIN_SESSIONS: 2, // al menos N sesiones distintas
  HIGH_RPE_WINDOW_DAYS: 14, // dentro de los últimos N días

  // ── G2 (Fase C.5 doc 19) ──
  // Fatiga / recuperación mala: energy_level <= N o muscle_fatigue >= N
  // sostenidos en M+ días dentro de WELLBEING_WINDOW_DAYS.
  LOW_ENERGY_THRESHOLD: 5,
  HIGH_MUSCLE_FATIGUE_THRESHOLD: 7,
  FATIGUE_MIN_DAYS: 3,
  // Baja motivación: stress_level >= N en M+ días, o energy<=4 + stress>=6.
  HIGH_STRESS_THRESHOLD: 7,
  LOW_MOTIVATION_MIN_DAYS: 3,
  // Ventana para las alertas basadas en wellbeing.
  WELLBEING_WINDOW_DAYS: 14,
  // Dolor repetido: keyword search en wellbeing_logs.notes
  PAIN_KEYWORDS: [
    'dolor',
    'molestia',
    'duele',
    'me molesta',
    'sigue molestando',
    'lesion',
    'lesión',
    // Inglés (2026-09-26): la coach tiene personas que escriben en inglés.
    // Raíces para cubrir variantes (injury/injured, hurts, aching).
    // "sore" queda AFUERA a propósito: es normal después de entrenar y
    // daría falsas alarmas. Las notas que solo nombran la parte del
    // cuerpo ("Hamstrings") no se detectan: decisión de Franco, mejor
    // eso que alertar cada vez que alguien cuenta qué entrenó.
    'pain',
    'hurt',
    'injur',
    'ache',
  ],
  PAIN_MIN_MENTIONS: 1, // bajado de 2→1 (decisión Franco 23/05 noche)
  PAIN_WINDOW_DAYS: 21,
  // Formulario enviado y sin responder hace N+ días (2026-09-27).
  FORM_UNANSWERED_DAYS: 7,
  // Y deja de alertar a los N días, o cuando se manda uno nuevo de la
  // misma plantilla (2026-11-25): un formulario de hace dos meses ya no
  // es algo que la coach pueda resolver, y quedaba fijo en la lista.
  FORM_UNANSWERED_MAX_DAYS: 30,
  // Omitió algo por "me molestaba algo" (v54). Ventana en días.
  SKIP_DISCOMFORT_WINDOW_DAYS: 14,
  // Estancamiento: sin subir max(actual_weight) en N días.
  STAGNATION_WINDOW_DAYS: 21,
  STAGNATION_MIN_LOGS: 6, // legacy aggregate (kept para compat)
  // Por ejercicio: mínimo de logs para considerar la señal en un ejercicio.
  STAGNATION_PER_EXERCISE_MIN_LOGS: 3,
  // Dolor: muscle_fatigue alto sostenido como señal complementaria.
  MUSCLE_FATIGUE_PAIN_THRESHOLD: 8,
  MUSCLE_FATIGUE_PAIN_MIN_DAYS: 3,
}

// ── Date utils ────────────────────────────────────────────────
function startOfDay(date) {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return d
}

function addDays(date, n) {
  const d = startOfDay(date)
  d.setDate(d.getDate() + n)
  return d
}

function daysBetween(a, b) {
  const ms = startOfDay(a).getTime() - startOfDay(b).getTime()
  return Math.round(ms / 86400000)
}

// Cantidad de días HÁBILES (lun-vie) estrictamente posteriores a `from`
// y hasta `to` inclusive. Ej: si entrenó el viernes y hoy es lunes,
// el único día hábil del hueco es el lunes → 1. Si hoy es miércoles → 3
// (lun, mar, mié). Sáb y dom no suman. Usado por la alerta de
// inactividad para no penalizar el descanso de fin de semana.
function businessDaysBetween(from, to) {
  const start = startOfDay(from)
  const end = startOfDay(to)
  if (end <= start) return 0
  let count = 0
  const cursor = new Date(start)
  cursor.setDate(cursor.getDate() + 1) // estrictamente posterior a `from`
  while (cursor <= end) {
    const dow = cursor.getDay() // 0=dom, 6=sáb
    if (dow !== 0 && dow !== 6) count += 1
    cursor.setDate(cursor.getDate() + 1)
  }
  return count
}

// Lunes de la semana que contiene `date` (semana lun-dom).
function startOfWeekMonday(date) {
  const d = startOfDay(date)
  const dow = d.getDay() // 0=dom..6=sáb
  const diff = dow === 0 ? -6 : 1 - dow // retrocede al lunes
  return addDays(d, diff)
}

function parseYMD(s) {
  if (!s) return null
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d)
}

// ============================================================
// Helpers de "asignación activa de TRAINING"
// ------------------------------------------------------------
// Compatibilidad con la estructura del dashboard actual: cada
// student trae embedded plan_assignments. Reutilizamos los mismos
// criterios usados en CoachDashboard.fetchDashboardData previamente:
//   - status === 'active' (si existe), si no fallback a active boolean
//   - plan_type 'training' (denormalizado o vía plan.plan_type)
// ============================================================
function getActiveTrainingAssignment(student) {
  const list = student?.plan_assignments || []
  return (
    list.find((a) => {
      const planType = a.plan_type || a.plan?.plan_type || 'training'
      if (planType !== 'training') return false
      if (a.status) return a.status === 'active'
      return !!a.active
    }) || null
  )
}

// ============================================================
// 1. Pagos vencidos / vencen pronto
// ------------------------------------------------------------
// Inputs: students [{id, name, next_payment_due}]
// ============================================================
export function computePaymentAlerts(students, today = new Date()) {
  const todayD = startOfDay(today)
  const soonLimit = addDays(todayD, ALERT_THRESHOLDS.PAYMENT_DUE_SOON_DAYS)
  const overdue = []
  const dueSoon = []

  for (const s of students || []) {
    const due = parseYMD(s.next_payment_due)
    if (!due) continue
    if (due < todayD) {
      overdue.push({
        studentId: s.id,
        name: s.name,
        dueDate: s.next_payment_due,
        daysOverdue: daysBetween(todayD, due),
      })
    } else if (due >= todayD && due <= soonLimit) {
      dueSoon.push({
        studentId: s.id,
        name: s.name,
        dueDate: s.next_payment_due,
        daysUntilDue: daysBetween(due, todayD),
      })
    }
  }

  // Más urgentes primero
  overdue.sort((a, b) => b.daysOverdue - a.daysOverdue)
  dueSoon.sort((a, b) => a.daysUntilDue - b.daysUntilDue)
  return { overdue, dueSoon }
}

// ============================================================
// 2. Sin plan de TRAINING activo
// ------------------------------------------------------------
// Inputs: students con plan_assignments embedded (igual al dashboard)
// ============================================================
export function computeNoActivePlan(students) {
  const out = []
  for (const s of students || []) {
    const a = getActiveTrainingAssignment(s)
    if (!a) {
      out.push({ studentId: s.id, name: s.name })
    }
  }
  return out
}

// ============================================================
// 3. Planes que vencen dentro de N días
// ------------------------------------------------------------
// Considera la asignación de TRAINING activa de cada alumno y mira su
// expected_end_date (v48): el vencimiento derivado de duration_weeks.
// Si es NULL → plan abierto, no aplica.
//
// ⚠️ Hasta la v48 esto miraba `end_date`, que es la fecha de CIERRE y en
// una asignación viva siempre es NULL: por eso esta alerta nunca disparó.
// ============================================================
export function computePlanExpiringSoon(students, today = new Date()) {
  const todayD = startOfDay(today)
  const soonLimit = addDays(todayD, ALERT_THRESHOLDS.PLAN_EXPIRING_SOON_DAYS)
  const out = []
  for (const s of students || []) {
    const a = getActiveTrainingAssignment(s)
    if (!a) continue
    const ed = parseYMD(a.expected_end_date)
    if (!ed) continue
    if (ed >= todayD && ed <= soonLimit) {
      out.push({
        studentId: s.id,
        name: s.name,
        planTitle: a.plan?.title || 'Plan activo',
        endDate: a.expected_end_date,
        isEstimated: a.expected_end_source === 'backfill',
        daysUntilEnd: daysBetween(ed, todayD),
      })
    }
  }
  out.sort((a, b) => a.daysUntilEnd - b.daysUntilEnd)
  return out
}

// ============================================================
// 3b. Plan vencido que sigue activo (2026-09-26)
// ------------------------------------------------------------
// expected_end_date ya pasó y la asignación de training sigue activa:
// o la persona sigue entrenando con un plan vencido (hay que renovarlo
// o extenderlo), o dejó de entrenar (y además salta "no entrena").
// ============================================================
export function computePlanExpired(students, today = new Date()) {
  const todayD = startOfDay(today)
  const out = []
  for (const s of students || []) {
    const a = getActiveTrainingAssignment(s)
    if (!a) continue
    const ed = parseYMD(a.expected_end_date)
    if (!ed || ed >= todayD) continue
    out.push({
      studentId: s.id,
      name: s.name,
      planTitle: a.plan?.title || 'Plan activo',
      endDate: a.expected_end_date,
      daysExpired: daysBetween(todayD, ed),
    })
  }
  out.sort((a, b) => b.daysExpired - a.daysExpired)
  return out
}

// ============================================================
// 3b-bis. Formulario sin responder (2026-09-27)
// ------------------------------------------------------------
// forms: intake_form_assignments { student_id, status, sent_at,
//   scheduled_for, completed_at, template?: { name } }.
// Cuenta desde el día en que le llegó (programado o envío manual).
// Uno por persona: el más viejo, con cuántos otros tiene pendientes.
// 2026-11-25: no alerta si pasaron más de FORM_UNANSWERED_MAX_DAYS, ni
// si después le llegó otro de la misma plantilla (respondido o no). Por
// eso `forms` trae también los completados: sirven para saber si hubo
// uno más nuevo.
// ============================================================
function formArrival(f) {
  const raw = f.scheduled_for || f.sent_at
  if (!raw) return null
  const d = startOfDay(new Date(raw))
  return Number.isNaN(d.getTime()) ? null : d
}

export function computeFormsUnanswered(students, forms, today = new Date()) {
  const todayD = startOfDay(today)
  // Último formulario que ya le llegó, por persona y plantilla.
  const latestArrival = new Map()
  for (const f of forms || []) {
    const d = formArrival(f)
    if (!d || d > todayD) continue
    const key = `${f.student_id}__${f.template_id ?? ''}`
    const prev = latestArrival.get(key)
    if (!prev || d > prev) latestArrival.set(key, d)
  }
  const byStudent = new Map()
  for (const f of forms || []) {
    if (f.status === 'completed' || f.completed_at) continue
    // v83: un check-in que venció ya no se puede responder, y el check-in
    // semanal sin responder no es esta alerta (sale uno cada semana).
    if (f.status === 'expired' || f.trigger_type === 'auto_weekly') continue
    const d = formArrival(f)
    if (!d || d > todayD) continue
    const days = daysBetween(todayD, d)
    if (days < ALERT_THRESHOLDS.FORM_UNANSWERED_DAYS) continue
    if (days > ALERT_THRESHOLDS.FORM_UNANSWERED_MAX_DAYS) continue
    const newer = latestArrival.get(`${f.student_id}__${f.template_id ?? ''}`)
    if (newer && newer > d) continue
    const acc = byStudent.get(f.student_id)
    const title = f.template?.name || null
    if (!acc) byStudent.set(f.student_id, { daysWaiting: days, count: 1, formTitle: title })
    else {
      acc.count += 1
      if (days > acc.daysWaiting) {
        acc.daysWaiting = days
        acc.formTitle = title
      }
    }
  }
  const out = []
  for (const s of students || []) {
    const acc = byStudent.get(s.id)
    if (!acc) continue
    out.push({ studentId: s.id, name: s.name, ...acc })
  }
  out.sort((a, b) => b.daysWaiting - a.daysWaiting)
  return out
}

// ============================================================
// 3c. Omitió por molestia (etapa 5 del registro por confirmación)
// ------------------------------------------------------------
// skippedLogs: registros omitidos (de ejercicio o de bloque) con
//   { student_id, logged_date, skip_reason, name }  (name = ejercicio o
//   bloque, ya resuelto por el hook).
// Es la misma señal de riesgo que "Contó dolor", pero declarada por la
// persona al omitir: más confiable que buscar palabras en las notas.
// ============================================================
export function computeSkipDiscomfort(students, skippedLogs, today = new Date()) {
  return computeSkipByReason(students, skippedLogs, 'discomfort', today)
}

// ============================================================
// 3d. No supo cómo hacer un ejercicio (v59, 2026-09-28)
// ------------------------------------------------------------
// Falla del PLAN, no de la persona (sin video, consigna poco clara): la
// coach tiene que verlo sí o sí (Franco). Además de esta alerta, un
// trigger le manda una notificación 'exercise_unclear'.
// ============================================================
export function computeSkipUnclear(students, skippedLogs, today = new Date()) {
  return computeSkipByReason(students, skippedLogs, 'unclear', today)
}

function computeSkipByReason(students, skippedLogs, reason, today) {
  const todayD = startOfDay(today)
  const since = addDays(todayD, -ALERT_THRESHOLDS.SKIP_DISCOMFORT_WINDOW_DAYS)
  const byStudent = new Map()
  for (const l of skippedLogs || []) {
    if (l.skip_reason !== reason) continue
    const d = parseYMD(l.logged_date)
    if (!d || d < since || d > todayD) continue
    if (!byStudent.has(l.student_id)) byStudent.set(l.student_id, { names: [], lastDate: null })
    const acc = byStudent.get(l.student_id)
    const name = l.name || null
    if (name && !acc.names.includes(name)) acc.names.push(name)
    if (!acc.lastDate || l.logged_date > acc.lastDate) acc.lastDate = l.logged_date
  }
  const out = []
  for (const s of students || []) {
    const acc = byStudent.get(s.id)
    if (!acc) continue
    out.push({ studentId: s.id, name: s.name, exerciseNames: acc.names, lastDate: acc.lastDate })
  }
  out.sort((a, b) => String(b.lastDate).localeCompare(String(a.lastDate)))
  return out
}

// ============================================================
// 4. Alumnos sin loguear hace N+ días
// ------------------------------------------------------------
// Solo consideramos alumnos con plan de TRAINING activo. Tiene poco
// sentido decir "X no entrenó" si X no tiene plan asignado.
//
// Inputs:
//   students                       activos
//   lastLogDateByStudent           Map<studentId, YMD>  o null si nunca
//                                    (lo arma el hook a partir de
//                                      workout_logs / workout_sessions).
// ============================================================
export function computeInactiveStudents(students, lastLogDateByStudent, today = new Date()) {
  const todayD = startOfDay(today)
  const out = []

  for (const s of students || []) {
    if (!getActiveTrainingAssignment(s)) continue

    const lastYmd = lastLogDateByStudent?.get(s.id) || null
    const lastDate = parseYMD(lastYmd)
    // daysSince = corridos (para mostrar "hace N días" al coach).
    // businessDaysSince = hábiles (para el umbral — no penaliza el finde).
    const daysSince = lastDate ? daysBetween(todayD, lastDate) : null
    const businessDaysSince = lastDate ? businessDaysBetween(lastDate, todayD) : null

    // Sin logs en absoluto en la ventana → tratamos como "muchos días"
    if (daysSince === null) {
      out.push({
        studentId: s.id,
        name: s.name,
        daysSinceLastLog: Infinity,
        businessDaysSinceLastLog: Infinity,
        lastLogDate: null,
      })
      continue
    }

    if (businessDaysSince >= ALERT_THRESHOLDS.INACTIVE_DAYS) {
      out.push({
        studentId: s.id,
        name: s.name,
        daysSinceLastLog: daysSince,
        businessDaysSinceLastLog: businessDaysSince,
        lastLogDate: lastYmd,
      })
    }
  }

  // Más inactivos primero. Infinity (nunca) primero de todos.
  out.sort((a, b) => b.daysSinceLastLog - a.daysSinceLastLog)
  return out
}

// ============================================================
// 4.b Adherencia por SEMANAS CERRADAS (G2 — Anto 13a + Franco 16/06)
// ------------------------------------------------------------
// La adherencia se mide sobre semanas lun-dom YA TERMINADAS, nunca la
// semana en curso (evita el falso positivo de principio de semana).
//
// La forma de los datos la arma el hook (separación pura/efectos):
//   weeklyByStudent: Map<studentId, Array<{ weekStart, completed, target, pct }>>
//     - una entrada por semana cerrada bajo el plan activo
//     - ORDEN ASCENDENTE por weekStart (la última = más reciente)
//     - pct = round(min(completed,target)/target*100), cap 100
//
// Dos alertas derivadas:
//   (1) computeLowAdherence       → última semana cerrada < umbral
//   (2) computeAdherenceDecline   → N semanas consecutivas en baja
// ============================================================

// (1) Baja adherencia: la última semana cerrada quedó por debajo del
// umbral (ADHERENCE_LOW_PCT; <100 = cualquier falta).
export function computeLowAdherence(students, weeklyByStudent) {
  const out = []
  for (const s of students || []) {
    const weeks = weeklyByStudent?.get(s.id)
    if (!weeks || weeks.length === 0) continue
    const last = weeks[weeks.length - 1]
    if (last.pct < ALERT_THRESHOLDS.ADHERENCE_LOW_PCT) {
      out.push({
        studentId: s.id,
        name: s.name,
        completed: last.completed,
        target: last.target,
        pct: last.pct,
        weekStart: last.weekStart,
      })
    }
  }
  out.sort((a, b) => a.pct - b.pct) // peor primero
  return out
}

// (2) Declive sostenido: las últimas ADHERENCE_DECLINE_WEEKS semanas
// cerradas vienen en baja ESTRICTA consecutiva (ej. 100 → 67 → 33).
// Con 3 semanas = 2 caídas seguidas. Detecta al que se despega aunque
// su nivel todavía no sea "bajo".
export function computeAdherenceDecline(students, weeklyByStudent) {
  const n = ALERT_THRESHOLDS.ADHERENCE_DECLINE_WEEKS
  const out = []
  for (const s of students || []) {
    const weeks = weeklyByStudent?.get(s.id)
    if (!weeks || weeks.length < n) continue
    const tail = weeks.slice(-n) // últimas n, ascendente
    let declining = true
    for (let i = 1; i < tail.length; i++) {
      if (tail[i].pct >= tail[i - 1].pct) {
        declining = false
        break
      }
    }
    if (!declining) continue
    out.push({
      studentId: s.id,
      name: s.name,
      trend: tail.map((w) => w.pct), // ej. [100, 67, 33]
      lastPct: tail[tail.length - 1].pct,
    })
  }
  // Mayor caída total primero.
  out.sort((a, b) => b.trend[0] - b.lastPct - (a.trend[0] - a.lastPct))
  return out
}

// ============================================================
// 5. Esfuerzo por encima de lo indicado (rehecho 2026-11-25)
// ------------------------------------------------------------
// Personas con HIGH_RPE_MIN_SESSIONS o más sesiones, en los últimos
// HIGH_RPE_WINDOW_DAYS días, en las que algún ejercicio quedó con una
// PSE por encima de lo que indicó la coach (ver ALERT_THRESHOLDS).
// Señal de que la carga quedó pesada para esa persona.
//
// Inputs:
//   students    activos
//   recentLogs  [{ student_id, logged_date, perceived_difficulty,
//                  plan_exercise: { suggested_pse } }]
// ============================================================

// Tope de la PSE indicada: rango (plans/helpers PSE_OPTIONS) o número puntual.
// Texto libre o vacío → null (sin indicación).
export function prescribedPseCeiling(suggested) {
  const text = String(suggested || '').trim()
  if (/^([1-9]|10)$/.test(text)) return Number(text)
  const m = /\((\d+)(?:-(\d+))?\)\s*$/.exec(text)
  if (!m) return null
  return Number(m[2] ?? m[1])
}

export function isEffortAbovePrescribed(pse, suggested) {
  const pd = Number(pse)
  if (!Number.isFinite(pd)) return false
  const ceiling = prescribedPseCeiling(suggested)
  if (ceiling == null) return pd >= 10
  if (pd >= 10 && ceiling < 10) return true
  return pd >= ceiling + ALERT_THRESHOLDS.HIGH_RPE_OVER_PRESCRIBED
}

export function computeHighRpeStudents(students, recentLogs, today = new Date()) {
  const todayD = startOfDay(today)
  const windowStart = addDays(todayD, -ALERT_THRESHOLDS.HIGH_RPE_WINDOW_DAYS)

  const byStudent = new Map() // studentId → { days: Set, peak, lastDate }
  for (const log of recentLogs || []) {
    if (!isEffortAbovePrescribed(log.perceived_difficulty, log.plan_exercise?.suggested_pse)) {
      continue
    }
    const d = parseYMD(log.logged_date)
    if (!d || d < windowStart || d > todayD) continue
    const sid = log.student_id
    const prev = byStudent.get(sid) || { days: new Set(), peak: 0, lastDate: null }
    prev.days.add(String(log.logged_date).slice(0, 10))
    const pd = Number(log.perceived_difficulty)
    if (pd > prev.peak) prev.peak = pd
    if (!prev.lastDate || d > parseYMD(prev.lastDate)) prev.lastDate = log.logged_date
    byStudent.set(sid, prev)
  }

  const out = []
  for (const s of students || []) {
    const stats = byStudent.get(s.id)
    if (!stats || stats.days.size < ALERT_THRESHOLDS.HIGH_RPE_MIN_SESSIONS) continue
    out.push({
      studentId: s.id,
      name: s.name,
      highRpeCount: stats.days.size, // sesiones, no ejercicios
      peakRpe: stats.peak,
      lastDate: stats.lastDate,
    })
  }
  out.sort((a, b) => b.highRpeCount - a.highRpeCount || b.peakRpe - a.peakRpe)
  return out
}

// ============================================================
// 6. Fatiga / recuperación mala (G2 doc 19 Fase C.5)
// ------------------------------------------------------------
// Alumnos con wellbeing_logs sostenidamente "malos" en la ventana:
//   - energy_level <= LOW_ENERGY_THRESHOLD en FATIGUE_MIN_DAYS+ días, O
//   - muscle_fatigue >= HIGH_MUSCLE_FATIGUE_THRESHOLD en FATIGUE_MIN_DAYS+ días
//
// Inputs:
//   students         activos
//   wellbeingLogs   [{ user_id, date, energy_level, muscle_fatigue, ... }]
// ============================================================
export function computeFatigueStudents(students, wellbeingLogs, today = new Date()) {
  const todayD = startOfDay(today)
  const windowStart = addDays(todayD, -ALERT_THRESHOLDS.WELLBEING_WINDOW_DAYS)

  // counts[userId] = { lowEnergy, highFatigue, peak: { lowEnergy, highFatigue } }
  const counts = new Map()
  for (const w of wellbeingLogs || []) {
    const d = parseYMD(w.date)
    if (!d || d < windowStart || d > todayD) continue
    const sid = w.user_id
    const prev = counts.get(sid) || {
      lowEnergyDays: 0,
      highFatigueDays: 0,
      minEnergy: 10,
      maxFatigue: 0,
    }
    if (
      Number(w.energy_level) > 0 &&
      Number(w.energy_level) <= ALERT_THRESHOLDS.LOW_ENERGY_THRESHOLD
    ) {
      prev.lowEnergyDays += 1
      if (Number(w.energy_level) < prev.minEnergy) prev.minEnergy = Number(w.energy_level)
    }
    if (Number(w.muscle_fatigue) >= ALERT_THRESHOLDS.HIGH_MUSCLE_FATIGUE_THRESHOLD) {
      prev.highFatigueDays += 1
      if (Number(w.muscle_fatigue) > prev.maxFatigue) prev.maxFatigue = Number(w.muscle_fatigue)
    }
    counts.set(sid, prev)
  }

  const out = []
  for (const s of students || []) {
    const stats = counts.get(s.id)
    if (!stats) continue
    const triggers = []
    if (stats.lowEnergyDays >= ALERT_THRESHOLDS.FATIGUE_MIN_DAYS) {
      triggers.push(
        `energía ≤${ALERT_THRESHOLDS.LOW_ENERGY_THRESHOLD} en ${stats.lowEnergyDays} días`
      )
    }
    if (stats.highFatigueDays >= ALERT_THRESHOLDS.FATIGUE_MIN_DAYS) {
      triggers.push(
        `fatiga muscular ≥${ALERT_THRESHOLDS.HIGH_MUSCLE_FATIGUE_THRESHOLD} en ${stats.highFatigueDays} días`
      )
    }
    if (triggers.length === 0) continue
    out.push({
      studentId: s.id,
      name: s.name,
      triggers,
      lowEnergyDays: stats.lowEnergyDays,
      highFatigueDays: stats.highFatigueDays,
      minEnergy: stats.minEnergy === 10 ? null : stats.minEnergy,
      maxFatigue: stats.maxFatigue || null,
    })
  }
  out.sort((a, b) => b.lowEnergyDays + b.highFatigueDays - (a.lowEnergyDays + a.highFatigueDays))
  return out
}

// ============================================================
// 7. Baja motivación (G2 doc 19 Fase C.5)
// ------------------------------------------------------------
// Stress sostenido alto, o combinación de stress alto + energía baja.
// Notas: no se hace NLP de las notes (Anto pidió, pero requiere
// keywords validadas y modelo de lenguaje). Versión v1 con señales
// numéricas + flag de keywords desmotivacionales si están presentes.
// ============================================================
const LOW_MOTIVATION_KEYWORDS = [
  'sin ganas',
  'desmotivad',
  'no tengo ganas',
  'cansad',
  'aburrid',
  'no aguanto',
]

export function computeLowMotivationStudents(students, wellbeingLogs, today = new Date()) {
  const todayD = startOfDay(today)
  const windowStart = addDays(todayD, -ALERT_THRESHOLDS.WELLBEING_WINDOW_DAYS)

  const counts = new Map()
  for (const w of wellbeingLogs || []) {
    const d = parseYMD(w.date)
    if (!d || d < windowStart || d > todayD) continue
    const sid = w.user_id
    const prev = counts.get(sid) || { stressDays: 0, comboDays: 0, keywordHits: 0 }
    const stress = Number(w.stress_level)
    const energy = Number(w.energy_level)
    if (stress >= ALERT_THRESHOLDS.HIGH_STRESS_THRESHOLD) prev.stressDays += 1
    if (stress >= 6 && energy > 0 && energy <= 4) prev.comboDays += 1
    if (w.notes && typeof w.notes === 'string') {
      const lower = w.notes.toLowerCase()
      if (LOW_MOTIVATION_KEYWORDS.some((k) => lower.includes(k))) prev.keywordHits += 1
    }
    counts.set(sid, prev)
  }

  const out = []
  for (const s of students || []) {
    const stats = counts.get(s.id)
    if (!stats) continue
    const triggers = []
    if (stats.stressDays >= ALERT_THRESHOLDS.LOW_MOTIVATION_MIN_DAYS) {
      triggers.push(`estrés ≥${ALERT_THRESHOLDS.HIGH_STRESS_THRESHOLD} en ${stats.stressDays} días`)
    }
    if (stats.comboDays >= ALERT_THRESHOLDS.LOW_MOTIVATION_MIN_DAYS) {
      triggers.push(`estrés alto + energía baja en ${stats.comboDays} días`)
    }
    if (stats.keywordHits > 0) {
      triggers.push(
        `${stats.keywordHits} mención${stats.keywordHits === 1 ? '' : 'es'} desmotivacional${stats.keywordHits === 1 ? '' : 'es'} en notas`
      )
    }
    if (triggers.length === 0) continue
    out.push({
      studentId: s.id,
      name: s.name,
      triggers,
      stressDays: stats.stressDays,
      comboDays: stats.comboDays,
      keywordHits: stats.keywordHits,
    })
  }
  out.sort((a, b) => b.stressDays + b.comboDays - (a.stressDays + a.comboDays))
  return out
}

// ============================================================
// 8. Dolor repetido (G2 doc 19 Fase C.5)
// ------------------------------------------------------------
// Búsqueda de keywords de dolor en wellbeing_logs.notes en la
// ventana PAIN_WINDOW_DAYS. Si aparecen >= PAIN_MIN_MENTIONS, alerta.
//
// LIMITACIÓN: sin tabla específica de dolor por zona corporal, esto
// es approximation por keyword. Documentado en doc 19. Cuando exista
// pain_logs o un campo estructurado, reemplazar esta función.
// ============================================================
export function computePainStudents(students, wellbeingLogs, today = new Date()) {
  const todayD = startOfDay(today)
  const windowStart = addDays(todayD, -ALERT_THRESHOLDS.PAIN_WINDOW_DAYS)
  const fatigueWindowStart = addDays(todayD, -ALERT_THRESHOLDS.WELLBEING_WINDOW_DAYS)
  const keywords = ALERT_THRESHOLDS.PAIN_KEYWORDS

  // hits[userId] = { kwCount, kwLastDate, kwLastSnippet, fatigueDays, fatigueMax }
  const hits = new Map()

  for (const w of wellbeingLogs || []) {
    const d = parseYMD(w.date)
    if (!d) continue

    const sid = w.user_id
    const prev = hits.get(sid) || {
      kwCount: 0,
      kwLastDate: null,
      kwLastSnippet: '',
      fatigueDays: 0,
      fatigueMax: 0,
    }

    // Keyword search en notas (ventana PAIN_WINDOW_DAYS).
    if (d >= windowStart && d <= todayD && typeof w.notes === 'string' && w.notes.length > 0) {
      const lower = w.notes.toLowerCase()
      if (keywords.some((k) => lower.includes(k))) {
        prev.kwCount += 1
        if (!prev.kwLastDate || d > parseYMD(prev.kwLastDate)) {
          prev.kwLastDate = w.date
          prev.kwLastSnippet = w.notes.slice(0, 80)
        }
      }
    }

    // Muscle fatigue alto sostenido (ventana WELLBEING_WINDOW_DAYS).
    if (d >= fatigueWindowStart && d <= todayD) {
      const mf = Number(w.muscle_fatigue)
      if (Number.isFinite(mf) && mf >= ALERT_THRESHOLDS.MUSCLE_FATIGUE_PAIN_THRESHOLD) {
        prev.fatigueDays += 1
        if (mf > prev.fatigueMax) prev.fatigueMax = mf
      }
    }

    hits.set(sid, prev)
  }

  const out = []
  for (const s of students || []) {
    const stats = hits.get(s.id)
    if (!stats) continue
    const triggers = []
    if (stats.kwCount >= ALERT_THRESHOLDS.PAIN_MIN_MENTIONS) {
      triggers.push(`${stats.kwCount} mención${stats.kwCount === 1 ? '' : 'es'} en notas`)
    }
    if (stats.fatigueDays >= ALERT_THRESHOLDS.MUSCLE_FATIGUE_PAIN_MIN_DAYS) {
      triggers.push(
        `fatiga muscular ≥${ALERT_THRESHOLDS.MUSCLE_FATIGUE_PAIN_THRESHOLD} en ${stats.fatigueDays} días`
      )
    }
    if (triggers.length === 0) continue
    out.push({
      studentId: s.id,
      name: s.name,
      mentions: stats.kwCount,
      lastDate: stats.kwLastDate,
      lastNoteSnippet: stats.kwLastSnippet,
      fatigueDays: stats.fatigueDays,
      fatigueMax: stats.fatigueMax || null,
      triggers,
    })
  }
  out.sort(
    (a, b) => b.mentions + b.fatigueDays - (a.mentions + a.fatigueDays) || b.mentions - a.mentions
  )
  return out
}

// ============================================================
// 9. Estancamiento POR EJERCICIO (G2 doc 19 Fase C.5 — refactor 2026-05-23)
// ------------------------------------------------------------
// Versión por ejercicio: en lugar de aggregate por alumno, mira
// cada (student, exercise) y compara max(actual_weight) de la primera
// mitad vs segunda mitad de la ventana STAGNATION_WINDOW_DAYS.
//
// Un ejercicio queda flaggeado como estancado si:
//   - tiene al menos STAGNATION_PER_EXERCISE_MIN_LOGS logs en la ventana
//   - max(actual_weight) primera mitad > 0
//   - max(actual_weight) segunda mitad > 0
//   - segunda <= primera (no subió)
//
// Un alumno aparece en la alerta si tiene >= 1 ejercicio estancado.
// El subtítulo lista los ejercicios concretos (matchea mockup G2:
// "Sentadilla sin mejoras hace 3 semanas").
//
// Inputs:
//   students    activos
//   recentLogs  [{ student_id, logged_date, actual_weight, plan_exercise_id,
//                  plan_exercise: { exercise: { id, name } } }]
// ============================================================
export function computeStagnationByExercise(students, recentLogs, today = new Date()) {
  const todayD = startOfDay(today)
  const windowStart = addDays(todayD, -ALERT_THRESHOLDS.STAGNATION_WINDOW_DAYS)
  const halfMs = (todayD.getTime() - windowStart.getTime()) / 2
  const midpoint = new Date(windowStart.getTime() + halfMs)

  // (student, exercise) → { firstMax, secondMax, count, exerciseName }
  const buckets = new Map()
  for (const log of recentLogs || []) {
    const d = parseYMD(log.logged_date)
    if (!d || d < windowStart || d > todayD) continue
    const w = Number(log.actual_weight)
    if (!Number.isFinite(w) || w <= 0) continue
    const exId = log.plan_exercise?.exercise?.id
    const exName = log.plan_exercise?.exercise?.name
    if (!exId) continue

    const key = `${log.student_id}__${exId}`
    const prev = buckets.get(key) || {
      firstMax: 0,
      secondMax: 0,
      count: 0,
      exerciseName: exName || null, // sin nombre → la UI dice "Sin progreso" a secas
      studentId: log.student_id,
      exerciseId: exId,
    }
    prev.count += 1
    if (d < midpoint) {
      if (w > prev.firstMax) prev.firstMax = w
    } else {
      if (w > prev.secondMax) prev.secondMax = w
    }
    buckets.set(key, prev)
  }

  // Acumular ejercicios estancados por alumno.
  const studentStagnant = new Map() // studentId → stagnant exercises[]
  for (const [, stats] of buckets) {
    if (stats.count < ALERT_THRESHOLDS.STAGNATION_PER_EXERCISE_MIN_LOGS) continue
    if (stats.firstMax === 0 || stats.secondMax === 0) continue
    if (stats.secondMax > stats.firstMax) continue
    const list = studentStagnant.get(stats.studentId) || []
    list.push({
      exerciseId: stats.exerciseId,
      exerciseName: stats.exerciseName,
      firstMax: stats.firstMax,
      secondMax: stats.secondMax,
      logsCount: stats.count,
    })
    studentStagnant.set(stats.studentId, list)
  }

  const out = []
  for (const s of students || []) {
    const stagnant = studentStagnant.get(s.id)
    if (!stagnant || stagnant.length === 0) continue
    // Orden interno: más logs (más señal) primero.
    stagnant.sort((a, b) => b.logsCount - a.logsCount)
    out.push({
      studentId: s.id,
      name: s.name,
      stagnantExercises: stagnant,
      count: stagnant.length,
    })
  }
  out.sort((a, b) => b.count - a.count)
  return out
}

// ============================================================
// computeAllAlerts — orquestador
// ============================================================
export function computeAllAlerts({
  students,
  lastLogDateByStudent,
  weeklyByStudent,
  recentLogs,
  wellbeingLogs = [],
  skippedLogs = [],
  forms = [],
  today = new Date(),
}) {
  const { overdue, dueSoon } = computePaymentAlerts(students, today)
  return {
    overdue,
    dueSoon,
    adherenceDecline: computeAdherenceDecline(students, weeklyByStudent),
    lowAdherence: computeLowAdherence(students, weeklyByStudent),
    noActivePlan: computeNoActivePlan(students),
    planExpiringSoon: computePlanExpiringSoon(students, today),
    planExpired: computePlanExpired(students, today),
    inactiveStudents: computeInactiveStudents(students, lastLogDateByStudent, today),
    highRpeStudents: computeHighRpeStudents(students, recentLogs, today),
    fatigueStudents: computeFatigueStudents(students, wellbeingLogs, today),
    lowMotivationStudents: computeLowMotivationStudents(students, wellbeingLogs, today),
    painStudents: computePainStudents(students, wellbeingLogs, today),
    skipDiscomfort: computeSkipDiscomfort(students, skippedLogs, today),
    skipUnclear: computeSkipUnclear(students, skippedLogs, today),
    formUnanswered: computeFormsUnanswered(students, forms, today),
    stagnationStudents: computeStagnationByExercise(students, recentLogs, today),
  }
}

// ============================================================
// Tokens visuales por tipo de alerta — los consume la UI para evitar
// repetir paletas en cada render.
// `label` es el nombre interno (español); en pantalla se usa
// coach.dashboard.alertKinds.<key> (i18n del panel de la coach).
// ============================================================
export const ALERT_KIND = {
  overdue: {
    key: 'overdue',
    label: 'Pagos vencidos',
    icon: '🔴',
    borderClass: 'border-l-red-400',
    accentClass: 'text-red-600',
  },
  planExpiringSoon: {
    key: 'planExpiringSoon',
    label: 'Planes que vencen pronto',
    icon: '🟠',
    borderClass: 'border-l-orange-400',
    accentClass: 'text-orange-600',
  },
  planExpired: {
    key: 'planExpired',
    label: 'Plan vencido',
    icon: '🟠',
    borderClass: 'border-l-orange-400',
    accentClass: 'text-orange-600',
  },
  dueSoon: {
    key: 'dueSoon',
    label: 'Pagos por vencer',
    icon: '🟡',
    borderClass: 'border-l-yellow-400',
    accentClass: 'text-yellow-600',
  },
  adherenceDecline: {
    key: 'adherenceDecline',
    label: 'Adherencia en declive',
    icon: '⬇️',
    borderClass: 'border-l-red-400',
    accentClass: 'text-red-600',
  },
  lowAdherence: {
    key: 'lowAdherence',
    label: 'Baja adherencia (semana pasada)',
    icon: '📉',
    borderClass: 'border-l-rose-400',
    accentClass: 'text-rose-600',
  },
  inactiveStudents: {
    key: 'inactiveStudents',
    label: 'Sin entrenar hace varios días',
    icon: '😴',
    borderClass: 'border-l-blue-400',
    accentClass: 'text-blue-600',
  },
  highRpeStudents: {
    key: 'highRpeStudents',
    label: 'Esfuerzo alto sostenido',
    icon: '🔥',
    borderClass: 'border-l-purple-400',
    accentClass: 'text-purple-600',
  },
  noActivePlan: {
    key: 'noActivePlan',
    label: 'Sin plan activo',
    icon: '⚪',
    borderClass: 'border-l-gray-300',
    accentClass: 'text-gray-500',
  },
  fatigueStudents: {
    key: 'fatigueStudents',
    label: 'Fatiga / recuperación mala',
    icon: '😪',
    borderClass: 'border-l-indigo-400',
    accentClass: 'text-indigo-600',
  },
  lowMotivationStudents: {
    key: 'lowMotivationStudents',
    label: 'Baja motivación',
    icon: '😞',
    borderClass: 'border-l-pink-400',
    accentClass: 'text-pink-600',
  },
  skipUnclear: {
    key: 'skipUnclear',
    label: 'No supo cómo hacerlo',
    icon: '❓',
    borderClass: 'border-l-red-400',
    accentClass: 'text-red-600',
  },
  skipDiscomfort: {
    key: 'skipDiscomfort',
    label: 'Omitió por molestia',
    icon: '🤕',
    borderClass: 'border-l-amber-400',
    accentClass: 'text-amber-600',
  },
  painStudents: {
    key: 'painStudents',
    label: 'Dolor repetido',
    icon: '🤕',
    borderClass: 'border-l-amber-400',
    accentClass: 'text-amber-600',
  },
  formUnanswered: {
    key: 'formUnanswered',
    label: 'Formulario sin responder',
    icon: '📝',
    borderClass: 'border-l-amber-400',
    accentClass: 'text-amber-600',
  },
  stagnationStudents: {
    key: 'stagnationStudents',
    label: 'Estancamiento',
    icon: '📉',
    borderClass: 'border-l-slate-400',
    accentClass: 'text-slate-600',
  },
}

// Orden recomendado en la UI (de más urgente a menos).
export const ALERT_RENDER_ORDER = [
  'overdue',
  'skipUnclear', // no supo cómo hacer un ejercicio — el plan necesita explicación
  'adherenceDecline', // tendencia a la baja — la señal más accionable
  'lowAdherence', // semana cerrada por debajo del umbral
  'painStudents', // dolor — atender rápido por riesgo de lesión
  'skipDiscomfort', // omitió por molestia — misma señal de riesgo
  'fatigueStudents', // fatiga — ajustar carga
  'planExpired',
  'formUnanswered',
  'planExpiringSoon',
  'dueSoon',
  'inactiveStudents',
  'lowMotivationStudents',
  'stagnationStudents',
  'highRpeStudents',
  'noActivePlan',
]

// ============================================================
// Alertas agrupadas por persona (rediseño del dashboard 2026-09-26)
// ------------------------------------------------------------
// Antes: una tarjeta por TIPO de alerta (12 tipos) y la misma persona
// repetida en varias. Ahora: una fila por PERSONA con todos sus
// motivos, lo más grave primero.
//
// Qué NO entra en las filas:
//   - dueSoon y planExpiringSoon: ya están en la agenda de los
//     próximos 7 días (mismo umbral de 7 días), no se repiten.
//   - lowAdherence: con el umbral en 100 % (decisión Franco 16/06)
//     salta ante cualquier falta; va a una línea discreta aparte
//     (`quiet`) para no llenar la lista.
//
// Cada motivo: { kind, tone: 'bad' | 'warn' | 'neutral', text }
// Orden de filas: más motivos 'bad', después más 'warn', después
// según ALERT_RENDER_ORDER del motivo más urgente.
// ============================================================
const PERSON_ALERT_ORDER = [
  'overdue',
  'skipUnclear',
  'inactiveStudents',
  'painStudents',
  'skipDiscomfort',
  'planExpired',
  'formUnanswered',
  'adherenceDecline',
  'fatigueStudents',
  'lowMotivationStudents',
  'highRpeStudents',
  'stagnationStudents',
  'noActivePlan',
]

// Texto de cada motivo: claves coach.dashboard.alerts.* (`t` = función de i18next).
export function describeAlertItem(kind, it, t) {
  const A = 'coach.dashboard.alerts.'
  switch (kind) {
    case 'overdue':
      return {
        tone: 'bad',
        text:
          it.daysOverdue > 0 ? t(A + 'overdueDays', { count: it.daysOverdue }) : t(A + 'overdue'),
      }
    case 'inactiveStudents':
      return {
        tone: 'bad',
        text:
          it.daysSinceLastLog === Infinity || it.daysSinceLastLog == null
            ? t(A + 'noLogs')
            : t(A + 'inactiveDays', { count: it.daysSinceLastLog }),
      }
    case 'painStudents':
      // 'bad' (2026-11-25): el dolor va arriba junto al pago vencido y la
      // inactividad; antes quedaba debajo de señales menores.
      return {
        tone: 'bad',
        text: it.lastNoteSnippet
          ? t(A + 'painQuote', { snippet: it.lastNoteSnippet })
          : t(A + 'pain'),
      }
    case 'skipUnclear': {
      const names = it.exerciseNames || []
      return {
        tone: 'bad',
        text:
          names.length === 0
            ? t(A + 'skipUnclear')
            : names.length === 1
              ? t(A + 'skipUnclearOne', { name: names[0] })
              : names.length > 2
                ? t(A + 'skipUnclearManyMore', {
                    names: names.slice(0, 2).join(', '),
                    count: names.length - 2,
                  })
                : t(A + 'skipUnclearMany', { names: names.join(', ') }),
      }
    }
    case 'skipDiscomfort': {
      const names = it.exerciseNames || []
      return {
        tone: 'warn',
        text:
          names.length === 0
            ? t(A + 'skipDiscomfort')
            : names.length === 1
              ? t(A + 'skipDiscomfortOne', { name: names[0] })
              : names.length > 2
                ? t(A + 'skipDiscomfortManyMore', {
                    names: names.slice(0, 2).join(', '),
                    count: names.length - 2,
                  })
                : t(A + 'skipDiscomfortMany', { names: names.join(', ') }),
      }
    }
    case 'planExpired':
      return {
        tone: 'warn',
        text:
          it.daysExpired > 0
            ? t(A + 'planExpiredDays', { count: it.daysExpired })
            : t(A + 'planExpired'),
      }
    case 'formUnanswered': {
      const more = it.count > 1 ? t(A + 'formUnansweredMore', { count: it.count - 1 }) : ''
      return {
        tone: 'warn',
        text: t(A + 'formUnanswered', { count: it.daysWaiting }) + more,
      }
    }
    case 'adherenceDecline':
      return {
        tone: 'warn',
        text: t(A + 'adherenceDecline', { trend: (it.trend || []).join(' → ') }),
      }
    case 'fatigueStudents':
      return { tone: 'warn', text: t(A + 'fatigue') }
    case 'lowMotivationStudents':
      return { tone: 'warn', text: t(A + 'lowMotivation') }
    case 'highRpeStudents':
      return {
        tone: 'warn',
        text: t(A + 'highRpe', { count: it.highRpeCount || 0 }),
      }
    case 'stagnationStudents': {
      const names = (it.stagnantExercises || []).map((e) => e.exerciseName).filter(Boolean)
      return {
        tone: 'neutral',
        text:
          names.length > 0
            ? t(A + 'stagnationIn', { names: names.slice(0, 2).join(', ') })
            : t(A + 'stagnation'),
      }
    }
    case 'noActivePlan':
      return { tone: 'neutral', text: t(A + 'noActivePlan') }
    default:
      return {
        tone: 'neutral',
        text: ALERT_KIND[kind] ? t(`coach.dashboard.alertKinds.${kind}`) : kind,
      }
  }
}

export function groupAlertsByStudent(alerts, t) {
  const byId = new Map()
  for (const kind of PERSON_ALERT_ORDER) {
    for (const it of alerts?.[kind] || []) {
      if (!byId.has(it.studentId)) {
        byId.set(it.studentId, { studentId: it.studentId, name: it.name, items: [] })
      }
      byId.get(it.studentId).items.push({ kind, ...describeAlertItem(kind, it, t) })
    }
  }
  const count = (row, tone) => row.items.filter((i) => i.tone === tone).length
  const firstIdx = (row) => PERSON_ALERT_ORDER.indexOf(row.items[0]?.kind)
  // 2026-11-25: quien solo tiene motivos 'neutral' (sin progreso, sin plan)
  // no "necesita atención": va a una línea discreta al pie (`later`) y no
  // suma en el contador del encabezado.
  const all = [...byId.values()]
  const later = all
    .filter((r) => count(r, 'bad') + count(r, 'warn') === 0)
    .map((r) => ({ studentId: r.studentId, name: r.name }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
  const rows = all
    .filter((r) => count(r, 'bad') + count(r, 'warn') > 0)
    .sort(
      (a, b) =>
        count(b, 'bad') - count(a, 'bad') ||
        count(b, 'warn') - count(a, 'warn') ||
        firstIdx(a) - firstIdx(b) ||
        String(a.name).localeCompare(String(b.name))
    )
  const quiet = (alerts?.lowAdherence || []).map((it) => ({
    studentId: it.studentId,
    name: it.name,
  }))
  return { rows, quiet, later }
}

// ============================================================
// Cumplimiento de la última semana cerrada, de todas las personas
// ------------------------------------------------------------
// weeklyByStudent: Map<studentId, [{ weekStart, completed, target }]>
// lastWeekStart:   YMD del lunes de la semana pasada
// Suma días hechos (con tope en el objetivo de cada persona) sobre la
// suma de objetivos. null si nadie tenía objetivo esa semana.
// ============================================================
export function computeLastWeekCompliance(weeklyByStudent, lastWeekStart) {
  let done = 0
  let target = 0
  for (const weeks of weeklyByStudent?.values?.() || []) {
    const w = (weeks || []).find((x) => x.weekStart === lastWeekStart)
    if (!w || !(w.target > 0)) continue
    done += Math.min(w.completed, w.target)
    target += w.target
  }
  return target > 0 ? Math.round((done / target) * 100) : null
}
