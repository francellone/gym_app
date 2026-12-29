import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useExerciseCatalog } from '@/features/exercises/ExerciseCatalogContext'
import EffortSelect from './EffortSelect'
import { useEffortUnit } from '../effortUnit'
import { resizeSets } from '../builder'
import { MAX_WEEKS, isFreeWeight, setWeekValue } from '../weekTargets'
import { WEIGHT_MODE_BY_KEY, getEffectiveWeightMode } from '../helpers'

const FIELD =
  'input text-sm text-center px-1 py-1 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none'

/**
 * El mes de un día en una sola tabla: un ejercicio por fila y una semana por
 * columna. La semana 1 son los valores del plan; en las demás se carga solo lo
 * que cambia (ver weekTargets.js).
 */
export default function PlanWeekGrid({
  blocks,
  titles,
  durationWeeks,
  onDurationWeeksChange,
  onUpdateExercises,
  onWeekEffort,
  multipleDays,
}) {
  const { t } = useTranslation()
  const effortUnit = useEffortUnit()
  const [allDays, setAllDays] = useState(true)
  const total = Math.min(MAX_WEEKS, Math.max(0, parseInt(durationWeeks) || 0))
  const weeks = Array.from({ length: total }, (_, i) => i + 1)
  const effortName = t(`coach.planEditor.effort.${effortUnit}`)

  const strength = blocks
    .map((block, index) => ({ block, index, title: titles[index] }))
    .filter(({ block }) => block.block_type === 'strength')
    .map((b) => ({
      ...b,
      rows: (b.block.exercises || [])
        .map((ex, exIndex) => ({ ex, exIndex }))
        .filter(({ ex }) => ex.exercise_id),
    }))
    .filter(({ rows }) => rows.length > 0)
  const hasOtherBlocks = blocks.some((b) => b.block_type !== 'strength')

  function patchExercise(blockIndex, exIndex, patch) {
    onUpdateExercises(
      blockIndex,
      blocks[blockIndex].exercises.map((ex, i) => (i === exIndex ? { ...ex, ...patch } : ex))
    )
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-texto2">
        <label className="flex items-center gap-2">
          {t('coach.planEditor.weekGrid.duration')}
          <input
            type="number"
            min="1"
            max={MAX_WEEKS}
            className="input w-16 text-sm text-center py-1"
            value={durationWeeks ?? ''}
            onChange={(e) => onDurationWeeksChange(e.target.value)}
          />
        </label>
        {multipleDays && total > 0 && (
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary-600"
              checked={allDays}
              onChange={(e) => setAllDays(e.target.checked)}
            />
            {t('coach.planEditor.weekGrid.allDays')}
          </label>
        )}
      </div>

      {total === 0 && (
        <p className="py-3 text-sm text-gray-500">{t('coach.planEditor.weekGrid.noDuration')}</p>
      )}
      {total > 0 && strength.length === 0 && (
        <p className="py-3 text-sm text-gray-500">{t('coach.planEditor.weekGrid.noExercises')}</p>
      )}

      {total > 0 && strength.length > 0 && (
        <div
          className="overflow-x-auto -mx-3 px-3"
          tabIndex={0}
          role="region"
          aria-label={t('coach.planEditor.weekGrid.title')}
        >
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr className="text-xs text-texto2">
                <th
                  scope="col"
                  className="sticky left-0 z-10 bg-white text-left font-medium pr-2 pb-1 align-bottom w-28 min-w-[7rem] md:w-44 md:min-w-[10rem]"
                >
                  {t('coach.planEditor.weekGrid.wholeWeek', { unit: effortName })}
                </th>
                {weeks.map((w) => (
                  <th key={w} scope="col" className="min-w-[8rem] px-1.5 pb-1 font-bold text-tinta">
                    {t('coach.planEditor.weekGrid.week', { week: w })}
                    <EffortSelect
                      value=""
                      onChange={(v) => v && onWeekEffort(w, v, allDays)}
                      label={t('coach.planEditor.weekGrid.wholeWeekAria', {
                        unit: effortName,
                        week: w,
                      })}
                      emptyLabel={t('coach.planEditor.weekGrid.choose')}
                      placeholder={t('coach.planEditor.weekGrid.setAll')}
                      className="input mt-1 text-xs text-center font-normal px-1 py-1 text-primary-700"
                    />
                  </th>
                ))}
              </tr>
            </thead>
            {strength.map(({ block, index, title, rows }) => (
              <tbody key={block.id || block._key || index}>
                <tr>
                  <th
                    scope="rowgroup"
                    colSpan={total + 1}
                    className="bg-durazno-50 text-left text-xs font-bold text-tinta px-2 py-1"
                  >
                    <span className="sticky left-2">{title}</span>
                  </th>
                </tr>
                {rows.map(({ ex, exIndex }) => (
                  <ExerciseWeeks
                    key={ex.id || ex._key || exIndex}
                    ex={ex}
                    weeks={weeks}
                    onPatch={(patch) => patchExercise(index, exIndex, patch)}
                  />
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}

      {total > 1 && strength.length > 0 && (
        <p className="text-xs text-texto2">{t('coach.planEditor.weekGrid.legend')}</p>
      )}
      {total > 0 && hasOtherBlocks && (
        <p className="text-xs text-texto2">{t('coach.planEditor.weekGrid.otherBlocks')}</p>
      )}
    </div>
  )
}

function ExerciseWeeks({ ex, weeks, onPatch }) {
  const { t } = useTranslation()
  const { exercises } = useExerciseCatalog()
  const exercise = exercises.find((e) => e.id === ex.exercise_id)
  const name = exercise?.name || t('coach.planEditor.exerciseRow.chooseExercise')
  const mode = getEffectiveWeightMode({ planExercise: ex, exercise })
  const isPct = mode === 'pct_1rm'
  const usesKg = WEIGHT_MODE_BY_KEY[mode]?.showsWeightInputs ?? true

  return (
    <tr className="align-top">
      <th
        scope="row"
        className="sticky left-0 z-10 bg-white border-b border-linea text-left pr-2 py-1.5 w-28 min-w-[7rem] md:w-44 md:min-w-[10rem]"
      >
        <span className="text-sm font-medium leading-snug text-gray-900 line-clamp-3">
          {ex.block_letter && (
            <span className="mr-1 text-xs font-bold text-primary-700">
              {ex.block_letter}
              {ex.block_number}
            </span>
          )}
          {name}
        </span>
      </th>
      {weeks.map((week) => (
        <td key={week} className="border-b border-linea px-1.5 py-1.5">
          <WeekCell
            ex={ex}
            week={week}
            name={name}
            loadField={isPct ? 'pct' : usesKg ? 'kg' : null}
            onPatch={onPatch}
          />
        </td>
      ))}
    </tr>
  )
}

// Valor único de una lista por serie, o el resumen "8/8/6" si varía.
function perSet(arr) {
  const list = (arr || []).map((v) => String(v ?? ''))
  const varies = new Set(list.filter(Boolean)).size > 1
  return { varies, text: varies ? list.map((v) => v || '–').join('/') : list.find(Boolean) || '' }
}

function WeekCell({ ex, week, name, loadField, onPatch }) {
  const { t } = useTranslation()
  const base = week === 1
  const own = (!base && ex.week_targets?.[week]) || {}
  const reps = perSet(ex.suggested_reps_array)
  const kg = perSet(ex.suggested_weights_array)
  const len = Math.max(1, parseInt(ex.suggested_sets) || 0)
  const baseValues = {
    sets: String(ex.suggested_sets ?? ''),
    reps: reps.text,
    kg: kg.text,
    pct: String(ex.pct_1rm ?? ''),
    pse: ex.suggested_pse,
  }

  function change(field, value) {
    if (!base) {
      onPatch({ week_targets: setWeekValue(ex.week_targets, week, field, value) })
    } else if (field === 'sets') onPatch(resizeSets(ex, value))
    else if (field === 'reps') onPatch({ suggested_reps_array: Array(len).fill(value) })
    else if (field === 'kg') onPatch({ suggested_weights_array: Array(len).fill(value) })
    else if (field === 'pct') onPatch({ pct_1rm: value })
    else onPatch({ suggested_pse: value })
  }

  const placeholder = (field) => {
    if (base) return { sets: '3', reps: '10', kg: 'kg', pct: '%' }[field]
    if (field === 'kg' && (isFreeWeight(ex.week_targets, week) || !baseValues.kg)) {
      return t('coach.planEditor.weekGrid.freeKg')
    }
    return baseValues[field] || '–'
  }

  const input = (field, fieldLabel, extra = {}) => {
    const label = `${fieldLabel} · ${name} · ${t('coach.planEditor.weekGrid.week', { week })}`
    // Con valores distintos por serie, la semana 1 se edita en "Sesión".
    const locked = base && ((field === 'reps' && reps.varies) || (field === 'kg' && kg.varies))
    return (
      <input
        className={`${FIELD} ${locked ? 'text-xs bg-gray-50' : ''}`}
        aria-label={label}
        title={locked ? t('coach.planEditor.weekGrid.perSet') : undefined}
        readOnly={locked}
        placeholder={placeholder(field)}
        value={base ? baseValues[field] : own[field] || ''}
        onChange={(e) => change(field, e.target.value)}
        {...(locked ? {} : extra)}
      />
    )
  }

  return (
    <div className="space-y-1">
      <div className="grid grid-cols-[minmax(0,2fr)_auto_minmax(0,3fr)] items-center gap-1">
        {input('sets', t('coach.planEditor.exerciseRow.sets'), { type: 'number', min: 0, max: 20 })}
        <span aria-hidden="true" className="text-xs text-gray-500">
          ×
        </span>
        {input('reps', t('coach.planEditor.exerciseRow.reps'))}
      </div>
      <div className="grid grid-cols-2 items-start gap-1">
        {loadField === 'kg' &&
          input('kg', t('coach.planEditor.exerciseRow.weightKg'), {
            type: 'number',
            min: 0,
            step: 0.5,
          })}
        {loadField === 'pct' && (
          <span className="relative">
            {input('pct', t('coach.planEditor.exerciseRow.pctOfMax'), {
              type: 'number',
              min: 1,
              max: 200,
            })}
            <span
              aria-hidden="true"
              className="absolute right-1 top-1/2 -translate-y-1/2 text-[10px] text-gray-500 pointer-events-none"
            >
              %
            </span>
          </span>
        )}
        {!loadField && (
          <span
            className="self-start py-1 text-center text-sm text-gray-500"
            title={t('coach.planEditor.exerciseRow.bodyweightNote')}
          >
            —
          </span>
        )}
        <EffortSelect
          value={base ? ex.suggested_pse : own.pse}
          inherited={base ? undefined : ex.suggested_pse}
          onChange={(v) => change('pse', v)}
          label={`${t('coach.planEditor.exerciseRow.suggestedPse')} · ${name} · ${t('coach.planEditor.weekGrid.week', { week })}`}
          emptyLabel={base ? '–' : t('coach.planEditor.weekGrid.sameAsFirst')}
          className={FIELD}
          withEquivalence
        />
      </div>
    </div>
  )
}
