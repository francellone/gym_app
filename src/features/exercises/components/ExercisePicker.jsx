import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Library, Lightbulb, Plus, Tag } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthContext'
import { useExerciseCatalog } from '../ExerciseCatalogContext'
import {
  ORIGIN_ALL,
  coachLibraryIndex,
  groupByOrigin,
  hasForeign,
  matchesOrigin,
} from '../libraries'
import ExerciseFormModal from './ExerciseFormModal'
import SuggestChangeModal from './SuggestChangeModal'
import ExerciseThumb from '../images/ExerciseThumb'

// ============================================================
// ExercisePicker — selector de ejercicio + "Nuevo" inline
// ------------------------------------------------------------
// Único componente para elegir un ejercicio del catálogo desde cualquier
// parte del armador de planes (fuerza / aeróbico / circuito / evaluaciones).
// Incluye el filtro por etiqueta y el botón que abre el MISMO modal que la
// biblioteca de ejercicios, para no tener que salir del plan.
//
// Props:
//   value                exercise_id seleccionado
//   onChange(id, ex)     ex = fila completa del catálogo (o null si se limpia)
//   label                texto del label ('' o null para no mostrarlo)
//   required             agrega el asterisco
//   placeholder          texto de la opción vacía
//   options              lista a mostrar (si la maneja el padre); si se pasa,
//                        el filtro interno por etiqueta queda desactivado
//   defaultTagName       preselecciona la etiqueta con ese nombre (ej: EVALUACIONES)
//   createTagIds         etiquetas a preseleccionar en el modal de alta rápida
//                        (por defecto, la del filtro activo)
//   size                 'sm' | 'xs' — densidad del control
//
// v84: si hay ejercicios de otras bibliotecas, aparece el filtro "de quién" y la
// lista se agrupa (propios primero, cada coach, comunidad al final).
// ============================================================
export default function ExercisePicker({
  value,
  onChange,
  label,
  required = false,
  placeholder,
  options = null,
  defaultTagName = null,
  createTagIds = null,
  size = 'sm',
  children,
}) {
  const { t } = useTranslation()
  // label/placeholder sin pasar → texto por defecto traducido; label null o '' → sin label.
  const labelText = label === undefined ? t('coach.exercises.picker.label') : label
  const placeholderText = placeholder ?? t('coach.exercises.picker.placeholder')
  const { exercises, exerciseTags, tagAssignments, libraries, upsertExercise } =
    useExerciseCatalog()
  const { profile } = useAuth()
  const myId = profile?.id
  const [showModal, setShowModal] = useState(false)
  const coachIndex = useMemo(() => coachLibraryIndex(libraries), [libraries])
  const [originFilter, setOriginFilter] = useState(ORIGIN_ALL)
  // v85: sugerir un cambio sobre el ejercicio elegido, si es ajeno y su dueño acepta
  const [showSuggest, setShowSuggest] = useState(false)
  const [suggestSent, setSuggestSent] = useState(false)

  // El filtro por etiqueta es interno salvo que el padre pase `options`.
  const ownsFilter = options === null
  const defaultTagId =
    (defaultTagName &&
      exerciseTags.find(
        (tag) => (tag.name || '').trim().toUpperCase() === defaultTagName.trim().toUpperCase()
      )?.id) ||
    ''
  // null = "todavía sin tocar" → vale el default
  const [tagFilterOverride, setTagFilterOverride] = useState(null)
  const tagFilter = tagFilterOverride === null ? defaultTagId : tagFilterOverride

  const unfiltered =
    ownsFilter && tagFilter
      ? exercises.filter((e) =>
          tagAssignments.some((ta) => ta.exercise_id === e.id && ta.tag_id === tagFilter)
        )
      : ownsFilter
        ? exercises
        : options
  // v46: los archivados no se ofrecen para planes nuevos. Si el casillero ya
  // tenía uno elegido, `selectedOutsideFilter` lo sigue mostrando.
  const active = (unfiltered || []).filter((e) => !e.archived_at)
  // v84: filtro y grupos por biblioteca, solo si hay algo ajeno a la vista.
  const showOrigin = ownsFilter && hasForeign(active, myId)
  const originGroups = showOrigin ? groupByOrigin(active, myId, coachIndex) : []
  const filtered = showOrigin
    ? active.filter((e) => matchesOrigin(e, originFilter, myId, coachIndex))
    : active
  const groupLabel = (g) =>
    g.kind === 'mine'
      ? t('coach.exercises.origin.mine')
      : g.kind === 'community'
        ? t('coach.exercises.origin.community')
        : g.name
  const optionGroups =
    showOrigin && originGroups.length > 1 && originFilter === ORIGIN_ALL
      ? groupByOrigin(filtered, myId, coachIndex)
      : null

  const selected = value ? exercises.find((e) => e.id === value) : null
  // Un ejercicio recién creado (o el ya elegido) puede quedar fuera del filtro
  // activo. Sin esta opción extra el <select> se ve vacío aunque haya valor.
  const selectedOutsideFilter = selected && !filtered.some((e) => e.id === selected.id)

  const inputSize = size === 'xs' ? 'text-xs py-1' : 'text-sm'

  function handleCreated(exercise) {
    upsertExercise(exercise)
    setShowModal(false)
    if (exercise?.id) onChange(exercise.id, exercise)
  }

  return (
    <div className="space-y-2">
      {/* Filtro por etiqueta */}
      {ownsFilter && exerciseTags.length > 0 && (
        <div className="flex items-center gap-2">
          <Tag size={13} className="text-gray-400 flex-shrink-0" />
          <select
            className={`input ${size === 'xs' ? 'text-[11px] py-1' : 'text-xs py-1.5'}`}
            value={tagFilter}
            onChange={(e) => setTagFilterOverride(e.target.value)}
          >
            <option value="">{t('coach.exercises.picker.allExercises')}</option>
            {exerciseTags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
          {tagFilter && (
            <span className="text-xs text-gray-400">
              {t('coach.exercises.picker.countShort', { count: filtered.length })}
            </span>
          )}
        </div>
      )}

      {/* v84: de qué biblioteca */}
      {showOrigin && originGroups.length > 1 && (
        <div className="flex items-center gap-2">
          <Library size={13} className="text-gray-400 flex-shrink-0" aria-hidden="true" />
          <select
            className={`input ${size === 'xs' ? 'text-[11px] py-1' : 'text-xs py-1.5'}`}
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value)}
            aria-label={t('coach.exercises.origin.label')}
          >
            <option value={ORIGIN_ALL}>{t('coach.exercises.origin.all')}</option>
            {originGroups.map((g) => (
              <option key={g.key} value={g.key}>
                {groupLabel(g)}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        {labelText ? (
          <label className="text-xs text-gray-500 mb-1 block">
            {labelText} {required && '*'}
          </label>
        ) : null}
        <div className="flex gap-2 items-center">
          {/* v74: miniatura del elegido (no ocupa lugar si no tiene imagen) */}
          {selected?.image_path && (
            <ExerciseThumb
              path={selected.image_path}
              name={selected.name}
              size={size === 'xs' ? 32 : 40}
            />
          )}
          <select
            className={`input flex-1 ${inputSize}`}
            value={value || ''}
            onChange={(e) => {
              const id = e.target.value
              onChange(id, id ? exercises.find((x) => x.id === id) || null : null)
            }}
          >
            <option value="">{placeholderText}</option>
            {selectedOutsideFilter && <option value={selected.id}>{selected.name}</option>}
            {optionGroups
              ? optionGroups.map((g) => (
                  <optgroup key={g.key} label={groupLabel(g)}>
                    {g.items.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </optgroup>
                ))
              : filtered.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
          </select>
          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="btn-secondary px-2.5 flex items-center gap-1 flex-shrink-0"
            title={t('coach.exercises.picker.createTitle')}
          >
            <Plus size={15} />
            <span className="hidden sm:inline text-xs font-medium">
              {t('coach.exercises.picker.new')}
            </span>
          </button>
        </div>
        {selected &&
          !selected.archived_at &&
          selected.created_by !== myId &&
          coachIndex.get(selected.created_by)?.acceptsSuggestions && (
            <div className="mt-1 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSuggestSent(false)
                  setShowSuggest(true)
                }}
                className="text-[11px] text-primary-700 font-medium inline-flex items-center gap-1 hover:underline"
              >
                <Lightbulb size={12} aria-hidden="true" />
                {t('coach.exercises.suggestions.suggestTitle')}
              </button>
              {suggestSent && (
                <span role="status" className="text-[11px] text-green-700">
                  {t('coach.exercises.suggestions.sentShort')}
                </span>
              )}
            </div>
          )}
        {children}
      </div>

      {showSuggest && selected && (
        <SuggestChangeModal
          exercise={selected}
          ownerName={coachIndex.get(selected.created_by)?.name || ''}
          onClose={() => setShowSuggest(false)}
          onSent={() => {
            setShowSuggest(false)
            setSuggestSent(true)
          }}
        />
      )}

      {showModal && (
        <ExerciseFormModal
          exercise={null}
          tags={exerciseTags}
          existingExercises={exercises}
          defaultTagIds={createTagIds || (tagFilter ? [tagFilter] : [])}
          onSave={handleCreated}
          onClose={() => setShowModal(false)}
        />
      )}
    </div>
  )
}
