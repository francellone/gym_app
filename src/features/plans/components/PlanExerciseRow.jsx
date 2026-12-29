import { cascadeSetValue } from '../seriesCascade'
import { useState } from 'react'
import { format } from 'date-fns'
import { ChevronDown, ChevronUp, Info, Trash2 } from 'lucide-react'
import { Trans, useTranslation } from 'react-i18next'
import ExercisePicker from '@/features/exercises/components/ExercisePicker'
import ExerciseThumb from '@/features/exercises/images/ExerciseThumb'
import { resolvePrescribedWeight } from '@/features/evaluations/oneRm'
import { formatShortDate } from '@/i18n/dateLocale'
import { usePlanTargetPerson } from '../PlanTargetPersonContext'
import StudentExerciseHistoryLine from './StudentExerciseHistoryLine'
import { useExerciseCatalog } from '@/features/exercises/ExerciseCatalogContext'
import {
  BLOCK_LETTERS,
  BLOCK_NUMBERS,
  PSE_OPTIONS,
  PSE_POINTS,
  pseShort,
  suggestedPseLabel,
  WEIGHT_MODES,
  WEIGHT_MODES_LOGGABLE,
  WEIGHT_MODE_BY_KEY,
  getEffectiveWeightMode,
  getEffectiveUnilateral,
  getEffectivePct1rm,
} from '../helpers'

// Columnas en compu: ejercicio, series, reps, carga, descanso, PSE y acciones.
const ROW_GRID = 'md:grid-cols-[minmax(0,1fr)_3rem_4.25rem_4.25rem_4.25rem_3.25rem_3.75rem]'

// Devuelve true si el array tiene más de un valor único no vacío
// → indica que el ejercicio fue cargado en modo "diferencial por serie".
function hasVariation(arr) {
  if (!arr || arr.length <= 1) return false
  const unique = new Set(arr.filter((v) => v !== '' && v !== null && v !== undefined))
  return unique.size > 1
}

/**
 * Ejercicio de fuerza dentro del editor de plan: un renglón con lo que se
 * carga siempre y un detalle plegado con el resto (ejercicio, letra, modo de
 * peso, valores por serie y notas).
 * Props:
 *  - ex: datos del ejercicio en el plan (UI format)
 *  - index: índice en el array de sección
 *  - onUpdate(index, field, value)
 *  - onRemove(index)
 *
 * El catálogo (ejercicios + etiquetas + asignaciones) sale del
 * ExerciseCatalogContext, no de props.
 */
export default function PlanExerciseRow({
  ex,
  index,
  onUpdate,
  onUpdateMulti,
  onLetterChange,
  onRemove,
}) {
  const { t } = useTranslation()
  const { exercises, exerciseTags, tagAssignments } = useExerciseCatalog()
  const target = usePlanTargetPerson()
  const [expanded, setExpanded] = useState(false)
  const setsCount = parseInt(ex.suggested_sets) || 0

  // Ejercicio del catálogo seleccionado (para conocer sus defaults)
  const selectedExercise = ex.exercise_id ? exercises.find((e) => e.id === ex.exercise_id) : null
  const effectiveWeightMode = getEffectiveWeightMode({
    planExercise: ex,
    exercise: selectedExercise,
  })
  const effectiveUnilateral = getEffectiveUnilateral({
    planExercise: ex,
    exercise: selectedExercise,
  })
  // '%RM' y 'sin peso' no llevan columna de kilos: el %RM prescribe un
  // porcentaje y los kilos se derivan del 1RM de cada alumna.
  const isPct1rm = effectiveWeightMode === 'pct_1rm'
  const showWeightInputs = WEIGHT_MODE_BY_KEY[effectiveWeightMode]?.showsWeightInputs ?? true
  const pct1rmValue = getEffectivePct1rm({ planExercise: ex })
  const rmReferenceExercise = ex.rm_reference_exercise_id
    ? exercises.find((e) => e.id === ex.rm_reference_exercise_id)
    : null
  // Vista previa "como [persona]": resuelve los kilos que le tocarían a ella.
  const previewWeight =
    isPct1rm && target.studentId
      ? resolvePrescribedWeight({
          planExercise: ex,
          weightMode: 'pct_1rm',
          oneRmMap: target.oneRmMap,
          today: format(new Date(), 'yyyy-MM-dd'),
        })
      : null
  const repsLabel = effectiveUnilateral
    ? t('coach.planEditor.exerciseRow.repsPerSide2')
    : t('coach.planEditor.exerciseRow.reps')
  const bold = {
    b: <strong className="font-semibold" />,
    strong: <strong className="font-medium" />,
  }

  // Modo "diferencial por serie": cada serie puede tener reps/peso distintos.
  // Por defecto OFF (simple: 1 valor para todas las series).
  // Si al cargar el ejercicio hay variación entre series, lo activamos.
  const [differential, setDifferential] = useState(
    () => hasVariation(ex.suggested_reps_array) || hasVariation(ex.suggested_weights_array)
  )

  function handleSetsChange(val) {
    const n = parseInt(val) || 0

    // Redimensionar reps
    const currentReps = ex.suggested_reps_array || []
    let newReps
    if (n === 0) {
      newReps = ['']
    } else if (n > currentReps.length) {
      const lastRep = currentReps[currentReps.length - 1] || ''
      newReps = [...currentReps, ...Array(n - currentReps.length).fill(lastRep)]
    } else {
      newReps = currentReps.slice(0, n)
    }

    // Redimensionar pesos por serie
    const currentWeights = ex.suggested_weights_array || []
    let newWeights
    if (n === 0) {
      newWeights = ['']
    } else if (n > currentWeights.length) {
      const lastWeight = currentWeights[currentWeights.length - 1] || ''
      newWeights = [...currentWeights, ...Array(n - currentWeights.length).fill(lastWeight)]
    } else {
      newWeights = currentWeights.slice(0, n)
    }

    // Si el padre soporta actualización multi-campo, lo usamos en una sola
    // llamada para evitar que React descarte las actualizaciones anteriores
    // por stale closure (el bug clásico de "Series no guarda el valor").
    if (onUpdateMulti) {
      onUpdateMulti(index, {
        suggested_sets: val,
        suggested_reps_array: newReps,
        suggested_weights_array: newWeights,
      })
    } else {
      // Fallback: el padre usa setEstado(prev => ...) que sí es correcto
      onUpdate(index, 'suggested_sets', val)
      onUpdate(index, 'suggested_reps_array', newReps)
      onUpdate(index, 'suggested_weights_array', newWeights)
    }
  }

  // Modo diferencial: el coach edita una serie específica.
  // Caso especial: al editar la serie 1, autocompletamos las series posteriores
  // que estén "sincronizadas" con ella — es decir, vacías o con el valor previo
  // de la serie 1. Series ya modificadas a mano no se pisan.
  // (Esto soporta el tipeo carácter por carácter: '1' → '10' → '100'.)
  // v54: la regla vive en seriesCascade.js y la comparte el registro de la
  // persona (ExerciseCard, modo ajustar). Mismo comportamiento que antes.
  function handleRepChange(serieIdx, val) {
    onUpdate(index, 'suggested_reps_array', cascadeSetValue(ex.suggested_reps_array, serieIdx, val))
  }

  function handleWeightChange(serieIdx, val) {
    onUpdate(
      index,
      'suggested_weights_array',
      cascadeSetValue(ex.suggested_weights_array, serieIdx, val)
    )
  }

  // Modo simple: un solo valor de reps que se replica a todas las series.
  function handleSimpleRepChange(val) {
    const len = Math.max(1, setsCount)
    const newReps = Array(len).fill(val)
    onUpdate(index, 'suggested_reps_array', newReps)
  }

  function handleSimpleWeightChange(val) {
    const len = Math.max(1, setsCount)
    const newWeights = Array(len).fill(val)
    onUpdate(index, 'suggested_weights_array', newWeights)
  }

  // Toggle del modo diferencial.
  // - Activar: dejamos los arrays como están (si venían iguales, las series
  //   muestran ese mismo valor; si estaban vacías, quedan vacías y se autocompletan
  //   cuando el coach edite la serie 1).
  // - Desactivar: pisamos todas las series con el valor de la serie 1.
  function handleToggleDifferential(checked) {
    setDifferential(checked)
    if (!checked) {
      const len = Math.max(1, setsCount)
      const firstRep = (ex.suggested_reps_array || [])[0] || ''
      const firstWeight = (ex.suggested_weights_array || [])[0] || ''
      const patches = {
        suggested_reps_array: Array(len).fill(firstRep),
        suggested_weights_array: Array(len).fill(firstWeight),
      }
      if (onUpdateMulti) {
        onUpdateMulti(index, patches)
      } else {
        onUpdate(index, 'suggested_reps_array', patches.suggested_reps_array)
        onUpdate(index, 'suggested_weights_array', patches.suggested_weights_array)
      }
    }
  }

  // Tag del ejercicio seleccionado (para mostrarlo)
  const selectedExTags = ex.exercise_id
    ? tagAssignments
        .filter((ta) => ta.exercise_id === ex.exercise_id)
        .map((ta) => exerciseTags.find((tag) => tag.id === ta.tag_id))
        .filter(Boolean)
    : []

  const actions = (
    <div className="flex items-center justify-end">
      <button
        type="button"
        onClick={() => setExpanded((o) => !o)}
        aria-expanded={expanded || !ex.exercise_id}
        aria-label={t('coach.planEditor.exerciseRow.moreOptions')}
        title={t('coach.planEditor.exerciseRow.moreOptions')}
        className="p-1.5 text-gray-500 hover:bg-gray-100 rounded-lg"
      >
        {expanded || !ex.exercise_id ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      <button
        type="button"
        onClick={() => onRemove(index)}
        aria-label={t('coach.planEditor.exerciseRow.remove')}
        title={t('coach.planEditor.exerciseRow.remove')}
        className="p-1.5 text-red-400 hover:bg-red-50 rounded-lg"
      >
        <Trash2 size={16} />
      </button>
    </div>
  )

  const name = selectedExercise?.name || t('coach.planEditor.exerciseRow.chooseExercise')
  // Sin ejercicio elegido el detalle queda abierto: ahí está el selector. Al
  // elegirlo se pliega solo y queda el renglón.
  const detailOpen = expanded || !ex.exercise_id
  const cell =
    'input text-sm text-center px-1 py-1.5 md:py-1 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none'
  const perSetSummary = (arr) =>
    Array.from({ length: setsCount }, (_, i) => (arr || [])[i] || '–').join('/')

  return (
    <div className="py-1.5 md:py-0.5 border-b border-linea">
      {/* Renglón: lo que se toca siempre */}
      <div
        className={`grid grid-cols-[2.5rem_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.1fr)_3.25rem] gap-x-1.5 gap-y-1.5 items-center ${ROW_GRID}`}
      >
        <div className="col-span-5 md:col-span-1 flex items-center gap-2 min-w-0">
          {ex.block_letter && (
            <span className="flex-shrink-0 w-7 text-center text-xs font-bold text-primary-700">
              {ex.block_letter}
              {ex.block_number}
            </span>
          )}
          {selectedExercise?.image_path && (
            <ExerciseThumb
              path={selectedExercise.image_path}
              name={selectedExercise.name}
              size={32}
            />
          )}
          <button
            type="button"
            onClick={() => setExpanded((o) => !o)}
            aria-expanded={detailOpen}
            className="flex-1 min-w-0 text-left"
          >
            <span
              className={`text-sm font-medium leading-snug line-clamp-2 ${selectedExercise ? 'text-gray-900' : 'text-gray-500'}`}
            >
              {name}
            </span>
            {effectiveUnilateral && (
              <span className="block text-[11px] text-violet-600">
                {t('coach.planEditor.exerciseRow.repsPerSide')}
              </span>
            )}
            {ex.extra_notes && !detailOpen && (
              <span className="block text-[11px] text-gray-500 truncate">{ex.extra_notes}</span>
            )}
          </button>
          <div className="md:hidden">{actions}</div>
        </div>

        <RowCell label={t('coach.planEditor.exerciseRow.sets')}>
          <input
            type="number"
            min="0"
            max="20"
            className={cell}
            placeholder="3"
            aria-label={`${t('coach.planEditor.exerciseRow.sets')} · ${name}`}
            value={ex.suggested_sets}
            onChange={(e) => handleSetsChange(e.target.value)}
          />
        </RowCell>
        <RowCell label={t('coach.planEditor.exerciseRow.reps')}>
          {differential && setsCount > 0 ? (
            <PerSetButton
              label={t('coach.planEditor.exerciseRow.editPerSet')}
              onClick={() => setExpanded(true)}
            >
              {perSetSummary(ex.suggested_reps_array)}
            </PerSetButton>
          ) : (
            <input
              className={cell}
              placeholder="10"
              aria-label={`${repsLabel} · ${name}`}
              value={(ex.suggested_reps_array || [])[0] || ''}
              onChange={(e) => handleSimpleRepChange(e.target.value)}
            />
          )}
        </RowCell>
        <RowCell label={t('coach.planEditor.exerciseRow.load')}>
          {isPct1rm ? (
            <div className="relative">
              <input
                type="number"
                min="1"
                max="200"
                step="1"
                className={`${cell} pr-4`}
                placeholder="70"
                aria-label={`${t('coach.planEditor.exerciseRow.pctOfMax')} · ${name}`}
                value={ex.pct_1rm ?? ''}
                onChange={(e) => onUpdate(index, 'pct_1rm', e.target.value)}
              />
              <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-xs text-gray-500 pointer-events-none">
                %
              </span>
            </div>
          ) : !showWeightInputs ? (
            <span
              className="block text-center text-sm text-gray-500"
              title={t('coach.planEditor.exerciseRow.bodyweightNote')}
            >
              —
            </span>
          ) : differential && setsCount > 0 ? (
            <PerSetButton
              label={t('coach.planEditor.exerciseRow.editPerSet')}
              onClick={() => setExpanded(true)}
            >
              {perSetSummary(ex.suggested_weights_array)}
            </PerSetButton>
          ) : (
            <input
              type="number"
              step="0.5"
              min="0"
              className={cell}
              placeholder="kg"
              aria-label={`${t('coach.planEditor.exerciseRow.weightKg')} · ${name}`}
              value={(ex.suggested_weights_array || [])[0] || ''}
              onChange={(e) => handleSimpleWeightChange(e.target.value)}
            />
          )}
        </RowCell>
        <RowCell label={t('coach.planEditor.exerciseRow.rest')}>
          <input
            className={cell}
            placeholder="1m 30s"
            aria-label={`${t('coach.planEditor.exerciseRow.rest')} · ${name}`}
            value={ex.rest_time}
            onChange={(e) => onUpdate(index, 'rest_time', e.target.value)}
          />
        </RowCell>
        <RowCell label={t('coach.planEditor.exerciseRow.pse')}>
          <PseSelect
            value={ex.suggested_pse}
            onChange={(v) => onUpdate(index, 'suggested_pse', v)}
            label={`${t('coach.planEditor.exerciseRow.suggestedPse')} · ${name}`}
            className={cell}
          />
        </RowCell>
        <div className="hidden md:block">{actions}</div>
      </div>

      {/* Contexto de la persona elegida: siempre a la vista, es para prescribir */}
      <StudentExerciseHistoryLine exerciseId={ex.exercise_id} />
      {!detailOpen && previewWeight?.status === 'derived' && (
        <p className="text-[11px] text-emerald-700 mt-0.5">
          {t('coach.planEditor.exerciseRow.derivedShort', {
            kg: previewWeight.kg,
            name: target.studentName,
          })}
        </p>
      )}
      {!detailOpen && previewWeight?.status === 'missing_1rm' && (
        <p className="text-[11px] text-amber-800 mt-0.5">
          {t('coach.planEditor.pctPreview.missing1rmShort', { name: target.studentName })}
        </p>
      )}

      {/* Detalle: lo que se toca de vez en cuando */}
      {detailOpen && (
        <div className="mt-3 pt-3 border-t border-linea space-y-3">
          {/* Filtro de etiqueta + selector de ejercicio + bloque */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="sm:col-span-2">
              <ExercisePicker
                value={ex.exercise_id}
                onChange={(id) => onUpdate(index, 'exercise_id', id)}
                label={t('coach.planEditor.exerciseRow.exercise')}
                required
              >
                {/* Tags del ejercicio elegido */}
                {selectedExTags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {selectedExTags.map((tag) => (
                      <span
                        key={tag.id}
                        className="text-xs px-2 py-0.5 rounded-full font-medium"
                        style={{ backgroundColor: tag.color + '22', color: tag.color }}
                      >
                        {tag.name}
                      </span>
                    ))}
                  </div>
                )}
              </ExercisePicker>
            </div>

            {/* Bloque */}
            <div className="grid grid-cols-2 gap-1">
              <div>
                <label className="text-xs text-gray-500 mb-1 block">
                  {t('coach.planEditor.exerciseRow.block')}
                </label>
                <select
                  className="input text-sm"
                  value={ex.block_letter}
                  onChange={(e) =>
                    onLetterChange
                      ? onLetterChange(index, e.target.value)
                      : onUpdate(index, 'block_letter', e.target.value)
                  }
                >
                  <option value="">—</option>
                  {BLOCK_LETTERS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">
                  {t('coach.planEditor.exerciseRow.sub')}
                </label>
                <select
                  className="input text-sm"
                  value={ex.block_number}
                  onChange={(e) => onUpdate(index, 'block_number', e.target.value)}
                  disabled={!ex.block_letter}
                >
                  <option value="">—</option>
                  {BLOCK_NUMBERS.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Modo de peso + Unilateral (overrides del plan_exercise sobre catálogo) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">
                {t('coach.planEditor.exerciseRow.weightMode')}
              </label>
              <select
                className="input text-sm"
                value={ex.weight_mode ?? ''}
                onChange={(e) => onUpdate(index, 'weight_mode', e.target.value || null)}
              >
                <option value="">
                  {selectedExercise
                    ? t('coach.planEditor.weightModes.inheritWith', {
                        mode: t(
                          `coach.planEditor.weightModes.${WEIGHT_MODE_BY_KEY[selectedExercise.default_weight_mode] ? selectedExercise.default_weight_mode : 'with_weight'}.short`
                        ),
                      })
                    : t('coach.planEditor.weightModes.inherit')}
                </option>
                {(target.basic ? WEIGHT_MODES_LOGGABLE : WEIGHT_MODES).map((m) => (
                  <option key={m.key} value={m.key}>
                    {t(`coach.planEditor.weightModes.${m.key}.label`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 cursor-pointer select-none text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary-600"
                  checked={
                    ex.unilateral != null ? !!ex.unilateral : !!selectedExercise?.default_unilateral
                  }
                  onChange={(e) => onUpdate(index, 'unilateral', e.target.checked)}
                />
                <span>
                  {t('coach.planEditor.exerciseRow.unilateral')}
                  <span className="block text-[11px] text-gray-500 font-normal">
                    {effectiveUnilateral
                      ? t('coach.planEditor.exerciseRow.repsPerSide')
                      : selectedExercise?.default_unilateral
                        ? t('coach.planEditor.exerciseRow.forceBilateral')
                        : ''}
                  </span>
                </span>
              </label>
              {ex.unilateral != null && (
                <button
                  type="button"
                  onClick={() => onUpdate(index, 'unilateral', null)}
                  className="ml-2 text-[11px] text-gray-400 hover:text-gray-600 underline"
                  title={t('coach.planEditor.exerciseRow.inheritTitle')}
                >
                  {t('coach.planEditor.exerciseRow.inheritLink')}
                </button>
              )}
            </div>
          </div>

          {/* Configuración del %RM (solo si el modo de peso es '% del máximo') */}
          {isPct1rm && (
            <div className="bg-amber-50 border border-amber-100 rounded-xl p-2.5 space-y-2">
              <ExercisePicker
                value={ex.rm_reference_exercise_id || ''}
                onChange={(id) => onUpdate(index, 'rm_reference_exercise_id', id || null)}
                label={t('coach.planEditor.exerciseRow.refExerciseLabel')}
                placeholder={t('coach.planEditor.exerciseRow.refExercisePlaceholder')}
              />
              {previewWeight && (
                <div className="rounded-lg bg-white border border-amber-200 px-2 py-1.5 text-[11px] leading-snug">
                  {previewWeight.status === 'derived' && (
                    <p className="text-emerald-700">
                      <Trans
                        i18nKey={
                          previewWeight.usedReference && rmReferenceExercise
                            ? 'coach.planEditor.pctPreview.derivedRef'
                            : 'coach.planEditor.pctPreview.derived'
                        }
                        values={{
                          name: target.studentName,
                          kg: previewWeight.kg,
                          pct: previewWeight.pct,
                          oneRm: previewWeight.oneRm,
                          exercise: rmReferenceExercise?.name,
                          date: formatShortDate(previewWeight.oneRmDate),
                        }}
                        components={bold}
                      />
                      {previewWeight.stale && (
                        <span className="text-amber-700">
                          {t('coach.planEditor.pctPreview.stale')}
                        </span>
                      )}
                    </p>
                  )}
                  {previewWeight.status === 'missing_1rm' && (
                    <p className="text-amber-800">
                      <Trans
                        i18nKey="coach.planEditor.pctPreview.missing1rm"
                        values={{ name: target.studentName }}
                        components={bold}
                      />
                    </p>
                  )}
                  {previewWeight.status === 'missing_pct' && (
                    <p className="text-amber-800">{t('coach.planEditor.pctPreview.missingPct')}</p>
                  )}
                </div>
              )}
              <p className="text-[11px] text-amber-700 leading-snug">
                <Trans
                  i18nKey={
                    rmReferenceExercise
                      ? 'coach.planEditor.exerciseRow.pctExplainRef'
                      : 'coach.planEditor.exerciseRow.pctExplain'
                  }
                  values={{
                    pct: pct1rmValue ? `${pct1rmValue}%` : t('coach.planEditor.exerciseRow.thePct'),
                    exercise: rmReferenceExercise?.name,
                  }}
                  components={bold}
                />
              </p>
            </div>
          )}

          {/* Aviso de agrupación: la pausa de un bloque (misma letra) es del grupo */}
          {ex.block_letter && (
            <div className="flex items-start gap-1.5 text-[11px] text-primary-700 bg-primary-50 border border-primary-100 rounded-lg px-2 py-1.5">
              <Info size={13} className="mt-0.5 flex-shrink-0" />
              <span>
                <Trans
                  i18nKey="coach.planEditor.exerciseRow.groupNotice"
                  values={{ letter: ex.block_letter }}
                  components={bold}
                />
              </span>
            </div>
          )}

          {/* Reps + Peso (modo simple o diferencial) */}
          {setsCount > 0 && (
            <div>
              <div className="flex items-center justify-between mb-2 gap-2">
                <label className="text-xs text-gray-500 font-medium">
                  {differential
                    ? showWeightInputs
                      ? t('coach.planEditor.exerciseRow.repsWeightPerSet')
                      : t('coach.planEditor.exerciseRow.repsPerSet')
                    : showWeightInputs
                      ? t('coach.planEditor.exerciseRow.repsWeight')
                      : t('coach.planEditor.exerciseRow.repsOnly')}
                  {effectiveUnilateral && (
                    <span className="ml-1 text-[10px] text-violet-600 font-bold">
                      {t('coach.planEditor.exerciseRow.perSideTag')}
                    </span>
                  )}
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-gray-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-blue-600"
                    checked={differential}
                    onChange={(e) => handleToggleDifferential(e.target.checked)}
                  />
                  {t('coach.planEditor.exerciseRow.differential')}
                </label>
              </div>

              {differential && (
                <>
                  {/* Encabezados de columna */}
                  <div
                    className={`grid gap-1.5 mb-1 px-0.5 ${showWeightInputs ? 'grid-cols-[2rem_1fr_1fr]' : 'grid-cols-[2rem_1fr]'}`}
                  >
                    <div />
                    <div className="text-[10px] text-center text-gray-500 font-semibold uppercase tracking-wide">
                      {repsLabel}
                    </div>
                    {showWeightInputs && (
                      <div className="text-[10px] text-center text-gray-500 font-semibold uppercase tracking-wide">
                        {t('coach.planEditor.exerciseRow.weightKg')}
                      </div>
                    )}
                  </div>
                  {/* Fila por serie */}
                  {Array.from({ length: setsCount }, (_, i) => (
                    <div
                      key={i}
                      className={`grid gap-1.5 mb-1.5 items-center ${showWeightInputs ? 'grid-cols-[2rem_1fr_1fr]' : 'grid-cols-[2rem_1fr]'}`}
                    >
                      <div className="text-xs text-center text-gray-400 font-medium">{i + 1}</div>
                      <input
                        className="input text-sm text-center"
                        placeholder="10"
                        value={(ex.suggested_reps_array || [])[i] || ''}
                        onChange={(e) => handleRepChange(i, e.target.value)}
                      />
                      {showWeightInputs && (
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          className="input text-sm text-center"
                          placeholder="kg"
                          value={(ex.suggested_weights_array || [])[i] || ''}
                          onChange={(e) => handleWeightChange(i, e.target.value)}
                        />
                      )}
                    </div>
                  ))}
                  <p className="text-[10px] text-gray-400 mt-1 px-0.5">
                    {t('coach.planEditor.exerciseRow.cascadeHint')}
                  </p>
                </>
              )}

              {!showWeightInputs &&
                (isPct1rm ? (
                  <p className="text-[11px] text-amber-700 mt-2 px-0.5">
                    {t('coach.planEditor.exerciseRow.pctWeightNote')}
                  </p>
                ) : (
                  <p className="text-[11px] text-emerald-600 mt-2 px-0.5">
                    {t('coach.planEditor.exerciseRow.bodyweightNote')}
                  </p>
                ))}
            </div>
          )}

          {/* Notas técnicas */}
          <div>
            <label className="text-xs text-gray-500 mb-1 block">
              {t('coach.planEditor.exerciseRow.notes')}
            </label>
            <textarea
              className="input text-sm resize-none"
              rows={2}
              placeholder={t('coach.planEditor.exerciseRow.notesPlaceholder')}
              value={ex.extra_notes}
              onChange={(e) => onUpdate(index, 'extra_notes', e.target.value)}
            />
          </div>
        </div>
      )}
    </div>
  )
}

/** Títulos de las columnas; en el celular cada campo lleva el suyo. */
export function PlanExerciseHeader() {
  const { t } = useTranslation()
  return (
    <div
      aria-hidden="true"
      className={`hidden md:grid gap-x-1.5 text-[11px] font-medium text-gray-500 text-center ${ROW_GRID}`}
    >
      <span className="text-left">{t('coach.planEditor.exerciseRow.exercise')}</span>
      <span>{t('coach.planEditor.exerciseRow.sets')}</span>
      <span>{t('coach.planEditor.exerciseRow.reps')}</span>
      <span>{t('coach.planEditor.exerciseRow.load')}</span>
      <span>{t('coach.planEditor.exerciseRow.rest')}</span>
      <span>{t('coach.planEditor.exerciseRow.pse')}</span>
      <span />
    </div>
  )
}

// La columna es angosta: se ve solo el número o el rango, y la lista nativa
// (invisible, encima) muestra cada opción completa.
function PseSelect({ value, onChange, label, className }) {
  const { t } = useTranslation()
  const known = !value || PSE_OPTIONS.includes(value) || PSE_POINTS.includes(value)
  return (
    <div
      className={`${className} relative focus-within:ring-2 focus-within:ring-primary-300`}
      title={value ? suggestedPseLabel(value, t) : undefined}
    >
      <span aria-hidden="true" className="block truncate">
        {pseShort(value) || '–'}
      </span>
      <select
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        aria-label={label}
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">–</option>
        {!known && <option value={value}>{value}</option>}
        <optgroup label={t('coach.planEditor.exerciseRow.psePoint')}>
          {PSE_POINTS.map((p) => (
            <option key={p} value={p}>
              {/* En fuerza, PSE 8 equivale a dejar 2 repeticiones en reserva */}
              {Number(p) >= 5
                ? t('coach.planEditor.exerciseRow.pseWithRir', {
                    pse: suggestedPseLabel(p, t),
                    rir: 10 - Number(p),
                  })
                : suggestedPseLabel(p, t)}
            </option>
          ))}
        </optgroup>
        <optgroup label={t('coach.planEditor.exerciseRow.pseRange')}>
          {PSE_OPTIONS.map((p) => (
            <option key={p} value={p}>
              {suggestedPseLabel(p, t)}
            </option>
          ))}
        </optgroup>
      </select>
    </div>
  )
}

function RowCell({ label, children }) {
  return (
    <div className="min-w-0">
      <span
        aria-hidden="true"
        className="md:hidden block text-[10px] text-center text-gray-500 mb-0.5"
      >
        {label}
      </span>
      {children}
    </div>
  )
}

// Con valores distintos por serie el renglón muestra el resumen y lleva al detalle.
function PerSetButton({ label, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={`${label}: ${children}`}
      className="w-full py-1.5 text-xs text-center text-primary-700 truncate tabular-nums"
    >
      {children}
    </button>
  )
}
