// ============================================================
// Sugerencias de cambio sobre ejercicios ajenos (v85)
// ------------------------------------------------------------
// Quien usa un ejercicio de otra biblioteca le propone cambios a su dueño,
// si el dueño acepta sugerencias. El dueño aprueba todo, una parte o nada.
// Las claves y la normalización espejan las funciones SQL
// exercise_suggestion_key_ok / _value / _normalize: si cambia una, cambiar la otra.
// Diseño: doc del proyecto claude/plan-bibliotecas-compartidas.md.
// ============================================================
import { supabase } from '@/lib/supabase'

/** Campos que se ofrecen en el formulario, en orden. type: text | longtext | bool | mode */
export const SUGGEST_FIELDS = [
  { key: 'name', type: 'text', labelKey: 'coach.exercises.form.name' },
  { key: 'default_weight_mode', type: 'mode', labelKey: 'coach.exercises.form.weightMode' },
  { key: 'default_unilateral', type: 'bool', labelKey: 'coach.exercises.form.unilateral' },
  { key: 'video_url', type: 'text', labelKey: 'coach.exercises.form.videoUrl' },
  { key: 'description', type: 'longtext', labelKey: 'coach.exercises.form.description' },
  { key: 'technique_notes', type: 'longtext', labelKey: 'coach.exercises.form.techniqueNotes' },
  { key: 'i18n.en.name', type: 'text', labelKey: 'coach.exercises.form.enName' },
  { key: 'i18n.en.description', type: 'longtext', labelKey: 'coach.exercises.form.enDescription' },
  {
    key: 'i18n.en.technique_notes',
    type: 'longtext',
    labelKey: 'coach.exercises.form.enTechniqueNotes',
  },
]

const FIELD_BY_KEY = Object.fromEntries(SUGGEST_FIELDS.map((f) => [f.key, f]))
// Campos que la base acepta pero el formulario no ofrece (por si llegan de otro lado).
const EXTRA_LABELS = {
  muscle_group: 'coach.exercises.suggestions.fields.muscle_group',
  default_sets: 'coach.exercises.suggestions.fields.default_sets',
  default_reps: 'coach.exercises.suggestions.fields.default_reps',
  default_weight: 'coach.exercises.suggestions.fields.default_weight',
  'i18n.es.name': 'coach.exercises.suggestions.fields.es_name',
  'i18n.es.description': 'coach.exercises.suggestions.fields.es_description',
  'i18n.es.technique_notes': 'coach.exercises.suggestions.fields.es_technique_notes',
}

export function fieldLabelKey(key) {
  return FIELD_BY_KEY[key]?.labelKey || EXTRA_LABELS[key] || null
}

/** Valor actual de un campo (null si está vacío). */
export function currentValueOf(exercise, key) {
  if (!exercise) return null
  let v
  if (key.startsWith('i18n.')) {
    const [, lang, k] = key.split('.')
    v = exercise.i18n?.[lang]?.[k]
  } else {
    v = exercise[key]
  }
  return v === undefined || v === '' ? null : v
}

/** Normaliza lo escrito: textos recortados, '' = vacío. */
export function normalizeValue(key, value) {
  const type = FIELD_BY_KEY[key]?.type
  if (type === 'bool') return !!value
  if (value === null || value === undefined) return null
  const s = String(value).trim()
  return s === '' ? null : s
}

/** Valores iniciales del formulario a partir del ejercicio. */
export function initialSuggestForm(exercise) {
  const form = {}
  for (const f of SUGGEST_FIELDS) {
    const v = currentValueOf(exercise, f.key)
    if (f.type === 'bool') form[f.key] = !!v
    else if (f.type === 'mode') form[f.key] = v || 'with_weight'
    else form[f.key] = v ?? ''
  }
  return form
}

/** Solo lo que cambió respecto del ejercicio → { key: valor }. */
export function buildProposal(exercise, form) {
  const out = {}
  for (const f of SUGGEST_FIELDS) {
    if (!(f.key in form)) continue
    const next = normalizeValue(f.key, form[f.key])
    let cur = currentValueOf(exercise, f.key)
    if (f.type === 'bool') cur = !!cur
    if (f.type === 'mode') cur = cur || 'with_weight'
    if (next !== cur) out[f.key] = next
  }
  return out
}

/** Para mostrar un valor en la comparación. */
export function displayValue(key, value, t) {
  if (value === null || value === undefined || value === '')
    return t('coach.exercises.suggestions.empty')
  if (typeof value === 'boolean') return value ? t('common.yes') : t('common.no')
  if (key === 'default_weight_mode') return t(`coach.exercises.weightModes.${value}`)
  return String(value)
}

/**
 * Filas de comparación de una sugerencia.
 * row = { key, before, current, proposed, conflict }
 *  before   = cómo estaba cuando se sugirió
 *  current  = cómo está ahora
 *  conflict = el dueño lo cambió después de la sugerencia
 */
export function comparisonRows(suggestion) {
  const conflicts = new Set(suggestion?.conflicts || [])
  const keys = Object.keys(suggestion?.proposed || {})
  const order = (k) => {
    const i = SUGGEST_FIELDS.findIndex((f) => f.key === k)
    return i === -1 ? 999 : i
  }
  return keys
    .sort((a, b) => order(a) - order(b))
    .map((key) => ({
      key,
      before: suggestion.base_snapshot?.[key] ?? null,
      current: suggestion.current_values?.[key] ?? null,
      proposed: suggestion.proposed[key] ?? null,
      conflict: conflicts.has(key),
    }))
}

/** Preselección del dueño: todo lo que no tiene conflicto. */
export function defaultSelection(suggestion) {
  return comparisonRows(suggestion)
    .filter((r) => !r.conflict)
    .map((r) => r.key)
}

export const PENDING = 'pending'

// ── API ─────────────────────────────────────────────────────
export async function suggestExerciseChange(exerciseId, proposed, message) {
  const { data, error } = await supabase.rpc('suggest_exercise_change', {
    p_exercise: exerciseId,
    p_proposed: proposed,
    p_message: message,
  })
  if (error) throw error
  return data
}

export async function withdrawSuggestion(id) {
  const { error } = await supabase.rpc('withdraw_exercise_suggestion', { p_id: id })
  if (error) throw error
}

export async function decideSuggestion(id, fields, note) {
  const { data, error } = await supabase.rpc('decide_exercise_suggestion', {
    p_id: id,
    p_fields: fields,
    p_note: note || null,
  })
  if (error) throw error
  return data
}

/** as = 'owner' (las que me hicieron) | 'author' (las que hice) */
export async function fetchSuggestions(as) {
  const { data, error } = await supabase.rpc('my_exercise_suggestions', { p_as: as })
  if (error) throw error
  return data || []
}
