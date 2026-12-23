/**
 * resolveNotificationText
 *
 * Resuelve el title/body de una notificación en el idioma activo del viewer
 * (i18n), a partir de `type` + `data` (payload). Los triggers SQL guardan
 * title/body hardcodeados en español; para las notificaciones dirigidas al
 * ALUMNO los re-generamos client-side desde los locales, así un alumno con
 * `profiles.language = 'en'` las ve en inglés — incluidas las históricas y
 * ante cambios de idioma (decisión con Franco 2026-07-06, opción "payload +
 * i18n en front").
 *
 * El texto guardado queda como FALLBACK: tipos dirigidos al coach, copias
 * del coach de tipos compartidos (weekly_summary / plan_expiring, que se
 * distinguen por `data.student_name`), tipos desconocidos o payloads
 * incompletos siguen mostrando el title/body de la tabla. El panel del coach
 * queda en español a propósito (doc 46).
 *
 * `plan_title` para plan_assigned / plan_expiring no viene en el payload del
 * trigger: lo inyecta `useNotifications` client-side (mismo patrón que
 * `plan_type`).
 *
 * NOTA (v82): el aviso al celular lo arma la edge function `send-push`. Para
 * los tipos que le suenan a quien entrena (coach_comment, plan_assigned,
 * checkin_ready) usa
 * una copia de estos textos (supabase/functions/send-push/push-texts.json);
 * pushTexts.parity.test.js falla si esa copia se desalinea de los locales.
 */

import { format, parseISO } from 'date-fns'
import { dateLocale } from '@/i18n/dateLocale'

// Tipos dirigidos al alumno que sabemos resolver desde el payload.
const STUDENT_TYPES = new Set([
  'coach_comment',
  'plan_assigned',
  'plan_updated',
  'plan_expiring',
  'weekly_summary',
  'checkin_ready',
])

function safeDate(value, pattern) {
  if (!value) return null
  try {
    return format(parseISO(String(value)), pattern, { locale: dateLocale() })
  } catch {
    return String(value)
  }
}

/**
 * @param {object} notification fila de `notifications` (type, title, body, data)
 * @param {function} t          función `t` de i18next del viewer
 * @returns {{ title: string, body: string|null }}
 */
export function resolveNotificationText(notification, t) {
  const fallback = { title: notification.title, body: notification.body }
  const type = notification.type

  // v59: dirigido a la COACH, pero nace bilingüe (el panel de la coach ya
  // tiene inglés): se resuelve por payload como los del alumno.
  if (type === 'exercise_unclear') return resolveExerciseUnclear(notification, t, fallback)

  // v65: vínculo persona ↔ coach, en el idioma de quien lo lee.
  if (
    type === 'coach_link_request' ||
    type === 'coach_link_accepted' ||
    type === 'coach_link_rejected'
  )
    return resolveCoachLink(notification, t)

  // v85: sugerencias de cambio sobre ejercicios (dueño ↔ quien sugiere)
  if (type === 'exercise_suggestion_received' || type === 'exercise_suggestion_decided')
    return resolveExerciseSuggestion(notification, t)

  if (!STUDENT_TYPES.has(type)) return fallback

  const data = notification.data || {}

  // weekly_summary y plan_expiring insertan también una copia para el coach
  // (con `student_name` en el payload) — esa copia no se resuelve.
  if (data.student_name) return fallback

  const k = (suffix) => `notifications.types.${type}.${suffix}`

  switch (type) {
    case 'coach_comment':
      // El body es el texto real del coach (excerpt) — no se traduce.
      return { title: t(k('title')), body: notification.body }

    case 'plan_assigned':
    case 'plan_updated': {
      const planTitle = data.plan_title
      return {
        title: t(k('title')),
        body: planTitle ? t(k('body'), { planTitle }) : t(k('bodyNoTitle')),
      }
    }

    case 'plan_expiring': {
      // v50: el payload trae expected_end_date (el vencimiento del PLAN).
      // `end_date` queda como fallback para las notificaciones viejas.
      const endDate = safeDate(data.expected_end_date || data.end_date, t('dates.shortDate'))
      if (!endDate) return fallback // payload viejo/incompleto
      const planTitle = data.plan_title
      return {
        title: t(k('title')),
        body: planTitle ? t(k('body'), { planTitle, endDate }) : t(k('bodyNoTitle'), { endDate }),
      }
    }

    case 'weekly_summary': {
      const weekStart = safeDate(data.week_start, t('dates.dayMonthShort'))
      const weekEnd = safeDate(data.week_end, t('dates.dayMonthShort'))
      if (data.sessions == null || !weekStart || !weekEnd) return fallback
      const sessions = t(k('sessions'), { count: Number(data.sessions) })
      const rpe = data.avg_rpe != null ? t(k('rpeAvg'), { rpe: data.avg_rpe }) : t(k('rpeNone'))
      return {
        title: t(k('title')),
        body: t(k('body'), { sessions, rpe, weekStart, weekEnd }),
      }
    }

    case 'checkin_ready':
      // v92: el check-in semanal o el formulario de fin de plan salieron.
      return data.trigger_type === 'auto_plan_end'
        ? { title: t(k('titlePlanEnd')), body: t(k('bodyPlanEnd')) }
        : { title: t(k('title')), body: t(k('body')) }

    default:
      return fallback
  }
}

// "Franco no supo cómo hacer un ejercicio" / "Sumo walk (28/9): «no había video»"
function resolveExerciseUnclear(notification, t, fallback) {
  const data = notification.data || {}
  const k = (suffix) => `notifications.types.exercise_unclear.${suffix}`
  const date = safeDate(data.date, t('dates.shortDate'))
  if (!date) return fallback
  const name = data.student_name || t(k('fallbackName'))
  const item = data.item_name || t(k('fallbackItem'))
  return {
    title: t(k('title'), { name }),
    body: data.skip_note
      ? t(k('bodyWithNote'), { item, date, note: data.skip_note })
      : t(k('body'), { item, date }),
  }
}

// "Ana quiere sumarse" (a la coach) / "Anto aceptó tu pedido" (a la persona)
function resolveCoachLink(notification, t) {
  const data = notification.data || {}
  const k = (suffix) => `notifications.types.${notification.type}.${suffix}`
  if (notification.type === 'coach_link_request') {
    return {
      title: t(k('title'), { name: data.student_name || t(k('fallbackName')) }),
      body: t(k('body')),
    }
  }
  return {
    title: t(k('title'), { coach: data.coach_name || t(k('fallbackCoach')) }),
    body: t(k('body')),
  }
}

function resolveExerciseSuggestion(notification, t) {
  const data = notification.data || {}
  const k = (suffix) => `notifications.types.${notification.type}.${suffix}`
  const exercise = data.exercise_name || t(k('fallbackExercise'))
  if (notification.type === 'exercise_suggestion_received') {
    return {
      title: t(k('title'), { name: data.author_name || t(k('fallbackName')), exercise }),
      body: t(k('body')),
    }
  }
  const result = ['approved', 'partially_approved', 'rejected'].includes(data.result)
    ? data.result
    : 'rejected'
  return {
    title: t(k(`title_${result}`), { owner: data.owner_name || t(k('fallbackOwner')), exercise }),
    // La nota de quien decidió va tal cual la escribió (no se traduce).
    body: notification.body || null,
  }
}
