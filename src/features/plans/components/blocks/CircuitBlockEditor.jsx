import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react'
import { format } from 'date-fns'
import { Trans, useTranslation } from 'react-i18next'
import {
  CIRCUIT_TYPES,
  INTENSITY_LEVELS,
  EXERCISE_MODES,
  WEIGHT_MODES,
  WEIGHT_MODES_LOGGABLE,
  WEIGHT_MODE_BY_KEY,
  emptyCircuitExercise,
  getEffectiveWeightMode,
  getEffectivePct1rm,
  CIRCUIT_TYPES_WITH_ROUND_REST,
} from '../../helpers'
import ExercisePicker from '@/features/exercises/components/ExercisePicker'
import ExerciseThumb from '@/features/exercises/images/ExerciseThumb'
import { useExerciseCatalog } from '@/features/exercises/ExerciseCatalogContext'
import { resolvePrescribedWeight } from '@/features/evaluations/oneRm'
import { formatShortDate } from '@/i18n/dateLocale'
import { nextUiKey } from '../../builder'
import { usePlanTargetPerson } from '../../PlanTargetPersonContext'
import StudentExerciseHistoryLine from '../StudentExerciseHistoryLine'

/**
 * Editor del bloque CIRCUITO.
 * Config a nivel bloque (HIIT / AMRAP / EMOM / Libre).
 * Lista de ejercicios con tipo por reps o por tiempo.
 */
export default function CircuitBlockEditor({ block, onUpdate, onUpdateExercises }) {
  const { t } = useTranslation()
  const { basic } = usePlanTargetPerson()
  const circuitType = block.circuit_type || 'hiit'
  const list = block.exercises || []

  function addExercise() {
    const ex = { ...emptyCircuitExercise(), _key: nextUiKey() }
    ex.order_index = list.length
    onUpdateExercises([...list, ex])
  }

  function updateExercise(i, patch) {
    onUpdateExercises(list.map((ex, idx) => (idx === i ? { ...ex, ...patch } : ex)))
  }

  function removeExercise(i) {
    onUpdateExercises(list.filter((_, idx) => idx !== i))
  }

  function moveExercise(i, dir) {
    const j = i + dir
    if (j < 0 || j >= list.length) return
    const next = [...list]
    const [item] = next.splice(i, 1)
    next.splice(j, 0, item)
    onUpdateExercises(next.map((ex, k) => ({ ...ex, order_index: k })))
  }

  return (
    <div className="space-y-3">
      {/* Tipo de circuito */}
      <div>
        <label className="text-xs text-gray-500 mb-1 block">
          {t('coach.planEditor.circuitBlock.type')}
        </label>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-1.5">
          {CIRCUIT_TYPES.map((ct) => (
            <button
              key={ct.key}
              type="button"
              onClick={() => onUpdate({ circuit_type: ct.key })}
              className={`rounded-xl border-2 p-2 text-left transition-all ${
                circuitType === ct.key
                  ? 'border-orange-500 bg-orange-50'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <p
                className={`text-xs font-semibold ${circuitType === ct.key ? 'text-orange-700' : 'text-gray-700'}`}
              >
                {t(`workout.circuitTypes.${ct.key}`)}
              </p>
              <p className="text-[10px] text-gray-400 leading-tight">
                {t(`coach.planEditor.circuitBlock.typeDesc.${ct.key}`)}
              </p>
            </button>
          ))}
        </div>
      </div>

      {/* Configuración del circuito según tipo */}
      {circuitType === 'hiit' && (
        <div className="bg-orange-50 rounded-xl p-3 space-y-2">
          <p className="text-xs font-semibold text-orange-700">
            {t('coach.planEditor.circuitBlock.hiitStructure')}
          </p>
          <div className="grid grid-cols-3 gap-2 items-end">
            <div>
              <label className="text-[11px] text-gray-500 mb-0.5 block">
                {t('coach.planEditor.aerobicBlock.workSeconds')}
              </label>
              <input
                type="number"
                min="0"
                className="input text-sm"
                placeholder="40"
                value={block.circuit_work_seconds || ''}
                onChange={(e) => onUpdate({ circuit_work_seconds: e.target.value })}
              />
            </div>
            <div>
              <label className="text-[11px] text-gray-500 mb-0.5 block">
                {t('coach.planEditor.circuitBlock.restBetweenExercises')}
              </label>
              <input
                type="number"
                min="0"
                className="input text-sm"
                placeholder="20"
                value={block.circuit_rest_seconds || ''}
                onChange={(e) => onUpdate({ circuit_rest_seconds: e.target.value })}
              />
            </div>
            <div>
              <label className="text-[11px] text-gray-500 mb-0.5 block">
                {t('coach.planEditor.aerobicBlock.rounds')}
              </label>
              <input
                type="number"
                min="0"
                className="input text-sm"
                placeholder="4"
                value={block.circuit_rounds || ''}
                onChange={(e) => onUpdate({ circuit_rounds: e.target.value })}
              />
            </div>
          </div>
          <RoundRestField block={block} onUpdate={onUpdate} />
        </div>
      )}

      {circuitType === 'free' && (
        <div className="bg-orange-50 rounded-xl p-3 space-y-2">
          <p className="text-xs font-semibold text-orange-700">
            {t('coach.planEditor.circuitBlock.freeStructure')}
          </p>
          <div className="grid grid-cols-3 gap-2 items-end">
            <div>
              <label className="text-[11px] text-gray-500 mb-0.5 block">
                {t('coach.planEditor.aerobicBlock.rounds')}
              </label>
              <input
                type="number"
                min="0"
                className="input text-sm"
                placeholder="4"
                value={block.circuit_rounds || ''}
                onChange={(e) => onUpdate({ circuit_rounds: e.target.value })}
              />
            </div>
          </div>
          <RoundRestField block={block} onUpdate={onUpdate} />
          <p className="text-[11px] text-gray-500 leading-snug">
            {t('coach.planEditor.circuitBlock.freeHint')}
          </p>
        </div>
      )}

      {(circuitType === 'amrap' || circuitType === 'emom') && (
        <div className="bg-orange-50 rounded-xl p-3">
          <label className="text-xs font-semibold text-orange-700 mb-1 block">
            {t('coach.planEditor.aerobicBlock.totalMinutes')}
          </label>
          <input
            type="number"
            min="0"
            className="input text-sm"
            placeholder={circuitType === 'amrap' ? '12' : '10'}
            value={block.circuit_total_minutes || ''}
            onChange={(e) => onUpdate({ circuit_total_minutes: e.target.value })}
          />
        </div>
      )}

      {/* Intensidad general */}
      <div>
        <label className="text-xs text-gray-500 mb-1 block">
          {t('coach.planEditor.circuitBlock.intensityOptional')}
        </label>
        <select
          className="input text-sm"
          value={block.circuit_intensity || 'moderate'}
          onChange={(e) => onUpdate({ circuit_intensity: e.target.value })}
        >
          {INTENSITY_LEVELS.map((i) => (
            <option key={i.key} value={i.key}>
              {t(`workout.intensity.${i.key}`)}
            </option>
          ))}
        </select>
      </div>

      {/* Todo el circuito al X% del máximo (lo heredan los ejercicios) */}
      {!basic && (
        <div>
          <label className="text-xs text-gray-500 mb-1 block">
            {t('coach.planEditor.circuitBlock.blockPct')}
          </label>
          <UnitField unit="%">
            <input
              type="number"
              min="1"
              max="200"
              step="1"
              className="input text-sm pr-7"
              placeholder={t('coach.planEditor.circuitBlock.blockPctPlaceholder')}
              value={block.default_pct_1rm || ''}
              onChange={(e) => onUpdate({ default_pct_1rm: e.target.value })}
            />
          </UnitField>
          <p className="text-[11px] text-gray-500 mt-1 leading-snug">
            <Trans
              i18nKey="coach.planEditor.circuitBlock.blockPctHint"
              components={{ strong: <strong className="font-medium" /> }}
            />
          </p>
        </div>
      )}

      {/* Lista de ejercicios */}
      <div>
        <p className="text-xs font-semibold text-gray-700">
          {t('coach.planEditor.circuitBlock.exercises')}
        </p>
        {list.length === 0 && (
          <p className="text-xs text-gray-400 text-center py-2">
            {t('coach.planEditor.circuitBlock.empty')}
          </p>
        )}
        {list.map((ex, i) => (
          <CircuitExerciseRow
            key={ex.id || ex._key || `new-${i}`}
            ex={ex}
            index={i}
            total={list.length}
            blockDefaultPct={block.default_pct_1rm || ''}
            onUpdate={(patch) => updateExercise(i, patch)}
            onRemove={() => removeExercise(i)}
            onMove={(dir) => moveExercise(i, dir)}
          />
        ))}
        <button
          onClick={addExercise}
          className="inline-flex items-center gap-1.5 py-2 md:py-1 text-sm font-medium text-primary-700 hover:underline"
        >
          <Plus size={16} />
          {t('coach.planEditor.circuitBlock.addExercise')}
        </button>
      </div>
    </div>
  )
}

// ============================================================
// Fila de ejercicio dentro del circuito (más compacto que fuerza)
// ============================================================
function CircuitExerciseRow({ ex, index, total, blockDefaultPct, onUpdate, onRemove, onMove }) {
  const { t } = useTranslation()
  const { exercises } = useExerciseCatalog()
  const bold = { b: <strong className="font-semibold" /> }
  const target = usePlanTargetPerson()
  const mode = ex.exercise_mode || 'reps'
  const [expanded, setExpanded] = useState(false)

  // Peso del ejercicio dentro del circuito (antes no existía: el circuito es
  // primo de fuerza, también se carga con peso · ver modelo de 2 ejes).
  const selectedExercise = ex.exercise_id ? exercises.find((e) => e.id === ex.exercise_id) : null
  const effectiveWeightMode = getEffectiveWeightMode({
    planExercise: ex,
    exercise: selectedExercise,
  })
  const isPct1rm = effectiveWeightMode === 'pct_1rm'
  const showWeightInput = WEIGHT_MODE_BY_KEY[effectiveWeightMode]?.showsWeightInputs ?? true
  const inheritedPct = getEffectivePct1rm({
    planExercise: ex,
    block: { default_pct_1rm: blockDefaultPct },
  })
  // Vista previa "como [persona]" (mismo criterio que la fila de fuerza).
  const previewWeight =
    isPct1rm && target.studentId
      ? resolvePrescribedWeight({
          planExercise: ex,
          block: { default_pct_1rm: blockDefaultPct },
          weightMode: 'pct_1rm',
          oneRmMap: target.oneRmMap,
          today: format(new Date(), 'yyyy-MM-dd'),
        })
      : null

  const name = selectedExercise?.name || t('coach.planEditor.exerciseRow.chooseExercise')
  const detailOpen = expanded || !ex.exercise_id
  const cell =
    'input text-sm text-center px-1 py-1.5 md:py-1 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none'

  return (
    <div className="py-1.5 md:py-0.5 border-b border-linea">
      <div className="grid grid-cols-3 gap-x-1.5 gap-y-2 items-center md:grid-cols-[minmax(0,1fr)_7.5rem_4.5rem_4.5rem_auto]">
        <div className="col-span-3 flex items-center gap-2 min-w-0 md:col-span-1">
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
            className={`flex-1 min-w-0 text-left text-sm font-medium leading-snug line-clamp-2 ${selectedExercise ? 'text-gray-900' : 'text-gray-500'}`}
          >
            {name}
          </button>
        </div>
        <select
          className="input text-sm px-1.5 py-1.5"
          aria-label={`${t('coach.planEditor.circuitBlock.mode')} · ${name}`}
          value={mode}
          onChange={(e) => onUpdate({ exercise_mode: e.target.value })}
        >
          {EXERCISE_MODES.map((m) => (
            <option key={m.key} value={m.key}>
              {t(`coach.planEditor.exerciseModes.${m.key}`)}
            </option>
          ))}
        </select>
        {mode === 'time' ? (
          <UnitField unit="s">
            <input
              type="number"
              min="0"
              className={`${cell} pr-5`}
              placeholder="30"
              aria-label={`${t('coach.planEditor.circuitBlock.durationSeconds')} · ${name}`}
              title={t('coach.planEditor.circuitBlock.durationSeconds')}
              value={ex.duration_seconds || ''}
              onChange={(e) => onUpdate({ duration_seconds: e.target.value })}
            />
          </UnitField>
        ) : (
          <input
            className={cell}
            placeholder="10"
            aria-label={`${t('coach.planEditor.exerciseRow.reps')} · ${name}`}
            title={t('coach.planEditor.exerciseRow.reps')}
            value={(ex.suggested_reps_array || [''])[0] || ''}
            onChange={(e) => onUpdate({ suggested_reps_array: [e.target.value] })}
          />
        )}
        {isPct1rm ? (
          <div className="relative">
            <input
              type="number"
              min="1"
              max="200"
              step="1"
              className={`${cell} pr-5`}
              placeholder={blockDefaultPct || '50'}
              aria-label={`${t('coach.planEditor.exerciseRow.pctOfMax')} · ${name}`}
              title={
                blockDefaultPct
                  ? t('coach.planEditor.circuitBlock.fromBlock', { pct: blockDefaultPct })
                  : t('coach.planEditor.exerciseRow.pctOfMax')
              }
              value={ex.pct_1rm ?? ''}
              onChange={(e) => onUpdate({ pct_1rm: e.target.value })}
            />
            <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-xs text-gray-500 pointer-events-none">
              %
            </span>
          </div>
        ) : showWeightInput ? (
          <UnitField unit="kg">
            <input
              type="number"
              step="0.5"
              min="0"
              className={`${cell} pr-5`}
              placeholder="–"
              aria-label={`${t('coach.planEditor.exerciseRow.weightKg')} · ${name}`}
              title={t('coach.planEditor.exerciseRow.weightKg')}
              value={(ex.suggested_weights_array || [''])[0] || ''}
              onChange={(e) => onUpdate({ suggested_weights_array: [e.target.value] })}
            />
          </UnitField>
        ) : (
          <span
            className="block text-center text-sm text-gray-500"
            title={t('coach.planEditor.circuitBlock.bodyweightNote')}
          >
            —
          </span>
        )}
        <div className="col-span-3 flex items-center justify-end md:col-span-1">
          <button
            type="button"
            onClick={() => onMove(-1)}
            disabled={index === 0}
            aria-label={t('coach.planEditor.blockCard.moveUp')}
            className="p-1.5 text-gray-400 hover:bg-gray-100 rounded disabled:opacity-30"
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={index === total - 1}
            aria-label={t('coach.planEditor.blockCard.moveDown')}
            className="p-1.5 text-gray-400 hover:bg-gray-100 rounded disabled:opacity-30"
          >
            <ArrowDown size={14} />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((o) => !o)}
            aria-expanded={detailOpen}
            aria-label={t('coach.planEditor.exerciseRow.moreOptions')}
            title={t('coach.planEditor.exerciseRow.moreOptions')}
            className="p-1.5 text-gray-500 hover:bg-gray-100 rounded"
          >
            {detailOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label={t('coach.planEditor.exerciseRow.remove')}
            className="p-1.5 text-red-400 hover:bg-red-50 rounded"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* Con cuánto viene esta persona en este ejercicio */}
      <StudentExerciseHistoryLine exerciseId={ex.exercise_id} compact />
      {isPct1rm &&
        (previewWeight ? (
          <p className="text-[11px] leading-snug">
            {previewWeight.status === 'derived' ? (
              <span className="text-emerald-700">
                <Trans
                  i18nKey="coach.planEditor.pctPreview.derived"
                  values={{
                    name: target.studentName,
                    kg: previewWeight.kg,
                    pct: previewWeight.pct,
                    oneRm: previewWeight.oneRm,
                    date: formatShortDate(previewWeight.oneRmDate),
                  }}
                  components={bold}
                />
              </span>
            ) : previewWeight.status === 'missing_1rm' ? (
              <span className="text-amber-800">
                {t('coach.planEditor.pctPreview.missing1rmShort', { name: target.studentName })}
              </span>
            ) : (
              <span className="text-amber-800">
                {t('coach.planEditor.pctPreview.missingPctCircuit')}
              </span>
            )}
          </p>
        ) : (
          <p className="text-[11px] text-amber-700 leading-snug">
            {inheritedPct
              ? t('coach.planEditor.pctPreview.autoKg', { pct: inheritedPct })
              : t('coach.planEditor.pctPreview.missingPctCircuit')}
          </p>
        ))}

      {detailOpen && (
        <div className="mt-3 pt-3 border-t border-linea space-y-2">
          <ExercisePicker
            value={ex.exercise_id || ''}
            onChange={(id) => onUpdate({ exercise_id: id })}
            label={null}
            placeholder={t('coach.planEditor.circuitBlock.selectExercise')}
            size="xs"
          />
          <div>
            <label className="text-[11px] text-gray-500 mb-0.5 block">
              {t('coach.planEditor.circuitBlock.weight')}
            </label>
            <select
              className="input text-sm"
              value={ex.weight_mode ?? ''}
              onChange={(e) => onUpdate({ weight_mode: e.target.value || null })}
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
                  {t(`coach.planEditor.weightModes.${m.key}.short`)}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  )
}

// La unidad va adentro del campo: el renglón no lleva títulos de columna.
function UnitField({ unit, children }) {
  return (
    <div className="relative">
      {children}
      <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-xs text-gray-500 pointer-events-none">
        {unit}
      </span>
    </div>
  )
}

/**
 * v91 — Pausa entre rondas (HIIT y Libre). La coach la escribe en minutos
 * (por defecto) o en segundos; a la base va en segundos (ver uiBlockToDB).
 * Cambiar de unidad convierte el número para que la pausa no cambie.
 */
function RoundRestField({ block, onUpdate }) {
  const { t } = useTranslation()
  if (!CIRCUIT_TYPES_WITH_ROUND_REST.includes(block.circuit_type || 'hiit')) return null
  const unit = block.circuit_round_rest_unit === 'sec' ? 'sec' : 'min'
  const value = block.circuit_round_rest_value ?? ''

  function changeUnit(next) {
    if (next === unit) return
    const n = Number(String(value).replace(',', '.'))
    let converted = value
    if (value !== '' && Number.isFinite(n)) {
      converted =
        next === 'sec' ? String(Math.round(n * 60)) : String(Math.round((n / 60) * 100) / 100)
    }
    onUpdate({ circuit_round_rest_unit: next, circuit_round_rest_value: converted })
  }

  return (
    <div>
      <label className="text-[11px] text-gray-500 mb-0.5 block">
        {t('coach.planEditor.circuitBlock.roundRest')}
      </label>
      <div className="flex gap-2">
        <input
          type="number"
          min="0"
          step={unit === 'min' ? '0.5' : '5'}
          inputMode="decimal"
          className="input text-sm flex-1 min-w-0"
          placeholder={unit === 'min' ? '1' : '60'}
          value={value}
          onChange={(e) => onUpdate({ circuit_round_rest_value: e.target.value })}
        />
        <select
          className="input text-sm w-auto shrink-0"
          aria-label={t('coach.planEditor.circuitBlock.roundRestUnit')}
          value={unit}
          onChange={(e) => changeUnit(e.target.value)}
        >
          <option value="min">{t('coach.planEditor.circuitBlock.unitMin')}</option>
          <option value="sec">{t('coach.planEditor.circuitBlock.unitSec')}</option>
        </select>
      </div>
      <p className="text-[11px] text-gray-500 mt-1 leading-snug">
        {t('coach.planEditor.circuitBlock.roundRestHint')}
      </p>
    </div>
  )
}
