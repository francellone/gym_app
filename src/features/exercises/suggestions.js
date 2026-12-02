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
import { EXERCISE_IMAGE_BUCKET } from './images/exerciseImageUrls'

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
// image_path (v86) va aparte: el formulario maneja un blob, no un texto.
export const IMAGE_KEY = 'image_path'
const EXTRA_LABELS = {
  image_path: 'exerciseImage.label',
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

/**
 * Cambio de imagen del formulario de sugerencia (mismo formato que ExerciseImageField):
 * null = sin cambios · { blob } = imagen nueva · 'remove' = quitarla.
 * Devuelve 'upload' | 'remove' | null según corresponda contra el ejercicio.
 */
export function imageChangeKind(exercise, imageValue) {
  if (imageValue && typeof imageValue === 'object' && imageValue.blob) return 'upload'
  if (imageValue === 'remove' && exercise?.image_path) return 'remove'
  return null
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
  // La imagen va primera: es lo que más se ve.
  const rank = (k) => (k === IMAGE_KEY ? -1 : order(k))
  return keys
    .sort((a, b) => rank(a) - rank(b))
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

// ── Imagen sugerida (v86) ───────────────────────────────────
// La sugerida vive en suggestions/<autor>/<ejercicio>/; al aprobarla, el dueño
// la copia a la carpeta del ejercicio (la que ven las personas).
export function buildSuggestedImagePath(authorId, exerciseId, blob, now = Date.now()) {
  const ext = blob?.type === 'image/jpeg' ? 'jpg' : blob?.type === 'image/png' ? 'png' : 'webp'
  return `suggestions/${authorId}/${exerciseId}/${now}.${ext}`
}

export async function uploadSuggestedImage(authorId, exerciseId, blob) {
  const path = buildSuggestedImagePath(authorId, exerciseId, blob)
  const { error } = await supabase.storage
    .from(EXERCISE_IMAGE_BUCKET)
    .upload(path, blob, { contentType: blob.type || 'image/webp', upsert: false })
  if (error) throw error
  return path
}

/** Copia la imagen sugerida a la carpeta del ejercicio. Devuelve la ruta nueva. */
export async function copySuggestedImage(fromPath, exerciseId, now = Date.now()) {
  const ext = (fromPath.split('.').pop() || 'webp').toLowerCase()
  const to = `${exerciseId}/${now}.${ext}`
  const { error } = await supabase.storage.from(EXERCISE_IMAGE_BUCKET).copy(fromPath, to)
  if (error) throw error
  return to
}

/** Borra un archivo de imagen sin frenar nada si falla (limpieza). */
export async function removeImageQuietly(path) {
  if (!path) return
  try {
    await supabase.storage.from(EXERCISE_IMAGE_BUCKET).remove([path])
  } catch (err) {
    console.warn('No se pudo borrar la imagen:', err)
  }
}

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

export async function decideSuggestion(id, fields, note, imagePath = null) {
  const { data, error } = await supabase.rpc('decide_exercise_suggestion', {
    p_id: id,
    p_fields: fields,
    p_note: note || null,
    p_image_path: imagePath,
  })
  if (error) throw error
  return data
}

/**
 * v87: alcance real del ejercicio (solo para su dueño): planes guardados que lo usan,
 * personas que lo tienen en su plan vigente y otros coaches que lo usan.
 * → { plans, people, other_coaches } | null
 */
export async function fetchExerciseReach(exerciseId) {
  const { data, error } = await supabase.rpc('exercise_reach', { p_exercise: exerciseId })
  if (error) throw error
  return (Array.isArray(data) ? data[0] : data) || null
}

/** as = 'owner' (las que me hicieron) | 'author' (las que hice) */
export async function fetchSuggestions(as) {
  const { data, error } = await supabase.rpc('my_exercise_suggestions', { p_as: as })
  if (error) throw error
  return data || []
}
