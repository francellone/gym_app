import { useState, useEffect, useRef } from 'react'
import { readExpanded, writeExpanded } from '../workoutViewState'
import { useTranslation } from 'react-i18next'
import {
  CheckCircle2,
  Circle,
  ChevronDown,
  ChevronUp,
  Info,
  Clock,
  Flame,
  Trash2,
  PlayCircle,
  MinusCircle,
  History,
  Repeat,
} from 'lucide-react'
import { expandPerSet } from '@/features/plans/prescriptionRead'
import { isLogDone, isLogSkipped, isLogResolved, SKIP_REASONS } from '../completionRules'
import ExerciseThumb from '@/features/exercises/images/ExerciseThumb'
import { onBlockOpenRequest, requestBlockOpen, scrollIntoViewSoon } from '../guidedFlow'
import BlockConfirmActions from './BlockConfirmActions'
import { SkippedReasonLines } from './SkipReasonPicker'
import {
  CIRCUIT_TYPES,
  INTENSITY_LEVELS,
  blockDisplayTitle,
  getEffectiveWeightMode,
  getLoggingWeightMode,
  getEffectiveUnilateral,
  readLogReps,
  readLogWeights,
  formatRoundRest,
  circuitSuggestedMinutes,
} from '@/features/plans/helpers'
import { resolvePrescribedWeight } from '@/features/evaluations/oneRm'
import RPEScale from './RPEScale'
import ValidationWarning from './ValidationWarning'
import { outlierFromReference } from '@/features/milestones/milestoneRules'
import { onLogEditRequest } from '@/features/milestones/editRequest'
import { ExerciseHistoryHeaderLine, ExerciseHistoryBodyBlock } from './ExerciseHistoryPreview'
import { exerciseDisplay } from '@/features/exercises/exercise-display'

/**
 * Card del bloque CIRCUITO para la vista del alumno.
 * Registra: duración real + rondas + detalle por ejercicio + RPE del bloque.
 *
 * Props Q1:
 *   lastBlockLog            workout_block_log | null
 *   lastLogByExercise       Map<exercise_id, workout_log> — para los hijos
 *   previewNoteByExercise Map<exercise_id, note>
 *   noteCountByExercise     Map<exercise_id, number>
 *   onOpenChat              (exerciseId, exerciseName) => void
 *
 * Estrategia Q1 para circuit:
 *   - Header: "Última vez" del block_log (no por exercise, porque el
 *     circuit se entrena como bloque).
 *   - Body: por cada ejercicio del circuito, sumar línea compacta con
 *     "Última vez" del exercise + botón chat. Como son varios ejercicios
 *     dentro de un bloque, no agregamos el ExerciseHistoryBodyBlock
 *     completo por cada uno — eso satura. El alumno puede tocar el
 *     badge chat en la línea del ejercicio para abrir el drawer.
 */
export default function CircuitBlockRunCard({
  block,
  blockLog,
  exerciseLogs = {},
  onSaveBlockLog,
  onSaveExerciseLog,
  onDeleteBlockLog,
  // Q1
  lastBlockLog = null,
  lastLogByExercise,
  previewNoteByExercise,
  noteCountByExercise,
  onOpenChat,
  // viewstate — persistir bloque desplegado por día
  loggedDate = null,
  // %RM (v39) — mapa de 1RM de la persona, para derivar los kilos del %
  oneRmMap = null,
  // v54 — la coach registra por la persona: textos en tercera persona
  coachMode = false,
  // Etapa 4 celebraciones — Map<exercise_id, {weight, reps}> con el máximo
  // previo de la persona, para avisar un valor que lo duplica.
  bestRefByExercise = null,
  // Bloque guiado: id del bloque que sigue en el día (null si es el último).
  nextBlockId = null,
}) {
  const { t, i18n } = useTranslation()
  const tv = (key, opts) => t(coachMode ? `${key}Coach` : key, opts)
  const [expanded, setExpanded] = useState(() => readExpanded({ blockId: block.id, loggedDate }))

  // Bloque guiado: resuelto por primera vez → se pliega y abre el siguiente.
  function advanceAfterResolve(wasResolved) {
    if (wasResolved) return
    setExpanded(false)
    if (nextBlockId) setTimeout(() => requestBlockOpen(nextBlockId), 150)
  }
  useEffect(
    () =>
      onBlockOpenRequest((id) => {
        if (id !== block.id) return
        setExpanded(true)
        scrollIntoViewSoon(() => cardRef.current)
      }),
    [block.id]
  )

  // Persistir/restaurar si el bloque quedó desplegado, para volver al mismo
  // lugar tras la recarga en frío al reabrir la app (scope por bloque + día).
  useEffect(() => {
    writeExpanded({ blockId: block.id, loggedDate, expanded })
  }, [block.id, loggedDate, expanded])
  // Qué ejercicios tienen su descripción abierta (por id de plan_exercise)
  const [openDesc, setOpenDesc] = useState({})
  const [editing, setEditing] = useState(false)
  // Etapa 4 — aviso de valor raro antes de guardar: { message, args }
  const [outlierWarn, setOutlierWarn] = useState(null)
  const cardRef = useRef(null)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // v54: null | 'confirm' | 'skip'
  const [pendingAction, setPendingAction] = useState(null)
  // Un omitido que la persona pidió cambiar: la vista de confirmación queda
  // abierta aunque el log siga omitido. Va APARTE de pendingAction porque
  // elegir "Lo hice tal cual" o un motivo pisa pendingAction, y cuando
  // 'reopen' vivía ahí la tarjeta volvía a "omitido" sin guardar nada
  // (bug 2026-09-28, Franco no podía pasar un omitido a hecho).
  const [reopened, setReopened] = useState(false)

  // v54: un bloque omitido tiene completed=false y status='skipped'.
  const completed = isLogDone(blockLog)
  const isSkipped = isLogSkipped(blockLog)
  const circuitType = CIRCUIT_TYPES.find((t) => t.key === block.circuit_type)
  const intensity = INTENSITY_LEVELS.find((i) => i.key === block.circuit_intensity)

  // v91: incluye la pausa entre rondas (una menos que las rondas).
  const suggestedMinutes = circuitSuggestedMinutes(block)
  const roundRestText = formatRoundRest(
    block.circuit_round_rest_seconds,
    block.circuit_round_rest_unit
  )

  // Estado del form del bloque
  const [form, setForm] = useState({
    actual_minutes:
      blockLog?.actual_minutes != null
        ? String(blockLog.actual_minutes)
        : suggestedMinutes
          ? String(suggestedMinutes)
          : '',
    actual_rounds:
      blockLog?.actual_rounds != null
        ? String(blockLog.actual_rounds)
        : block.circuit_rounds
          ? String(block.circuit_rounds)
          : '',
    perceived_difficulty: blockLog?.perceived_difficulty ?? null,
    notes: blockLog?.notes || '',
  })

  // v54 — lo prescripto para un ejercicio del circuito, leído como lo guarda
  // el armador (un valor por ejercicio). Peso: %RM derivado → del coach →
  // lo último que cargó la persona (solo positivo; los logs viejos "en cero"
  // no vuelven) → vacío. `weightSource` dice de dónde salió, para decirlo.
  function prescribedFor(ex) {
    const exWeightMode = getEffectiveWeightMode({ planExercise: ex, exercise: ex.exercise })
    const showWeight = exWeightMode !== 'bodyweight'
    const isTime = ex.exercise_mode === 'time'
    const reps = isTime ? '' : expandPerSet(ex.suggested_reps, 1)[0] || ''
    const time = isTime && ex.duration_seconds ? String(ex.duration_seconds) : ''
    let weight = ''
    let weightSource = null
    if (showWeight) {
      const pct = resolvePrescribedWeight({
        planExercise: ex,
        block,
        oneRmMap,
        weightMode: exWeightMode,
        today: loggedDate,
      })
      const legacy =
        ex.suggested_weight && ex.suggested_weight !== 'None'
          ? String(ex.suggested_weight).replace(/[^0-9.]/g, '')
          : ''
      const coach = expandPerSet(ex.suggested_weights, 1)[0] || legacy
      if (pct.kg != null) {
        weight = String(pct.kg)
        weightSource = 'pct1rm'
      } else if (coach) {
        weight = coach
        weightSource = 'plan'
      } else {
        const last = lastLogByExercise?.get?.(ex.exercise_id) || null
        if (isLogDone(last)) {
          const nums = readLogWeights(last)
            .map((w) => parseFloat(w))
            .filter((n) => Number.isFinite(n) && n > 0)
          if (nums.length > 0) {
            weight = String(Math.max(...nums))
            weightSource = 'last'
          }
        }
      }
    }
    return { reps, time, weight, weightSource, showWeight, isTime }
  }

  // Estado por ejercicio del circuito: { [planExerciseId]: { actual_reps, actual_weight, actual_time } }
  // Los inputs son simples (1 valor por ejercicio en circuito, no por serie),
  // pero al guardar lo convertimos a jsonb array [n] para la RPC.
  // v54: sin log, arranca con lo PRESCRIPTO (antes arrancaba vacío), así la
  // vista de confirmación muestra qué se va a guardar y ajustar viene lleno.
  function buildExFormPristine() {
    const init = {}
    for (const ex of block.plan_exercises || []) {
      const log = exerciseLogs[ex.id]
      const pre = prescribedFor(ex)
      // Leer del jsonb si está, sino del legacy
      const repsArr = log ? readLogReps(log) : []
      const wArr = log ? readLogWeights(log) : []
      init[ex.id] = {
        actual_reps: repsArr.length > 0 ? String(repsArr[0]) : pre.reps,
        actual_weight: wArr.length > 0 && wArr[0] != null ? String(wArr[0]) : pre.weight,
        actual_time: log?.notes_runtime ?? pre.time, // el tiempo no se lee del log (va en la nota)
      }
    }
    return init
  }
  const [exForm, setExForm] = useState(buildExFormPristine)

  const title = blockDisplayTitle(block)

  // `entryMode`: 'confirmed' (lo hizo tal cual) | 'edited' (ajustó).
  // `pseOverride`: el PSE del confirmar inline (setForm es asíncrono).
  // Etapa 4: ¿algún ejercicio duplica el máximo previo de la persona?
  function findOutlier() {
    for (const ex of block.plan_exercises || []) {
      const data = exForm[ex.id]
      const ref = bestRefByExercise?.get?.(ex.exercise_id)
      if (!data || !ref) continue
      const w = parseFloat(data.actual_weight)
      const r = parseFloat(data.actual_reps)
      const metric = w > 0 ? 'weight' : 'reps'
      const value = w > 0 ? w : r
      const out = outlierFromReference({ value, reference: ref[metric] })
      if (out.warn) {
        return t(`workout.warnOutlier.${metric === 'weight' ? 'kg' : 'reps'}`, {
          value: value.toLocaleString(i18n.language),
          max: out.previousMax.toLocaleString(i18n.language),
        })
      }
    }
    return null
  }

  async function saveBlock({ entryMode = 'edited', pseOverride, skipOutlier = false } = {}) {
    const pse = pseOverride !== undefined ? pseOverride : form.perceived_difficulty
    if (!skipOutlier) {
      const message = findOutlier()
      if (message) {
        setOutlierWarn({ message, args: { entryMode, pseOverride } })
        return
      }
    }
    const wasResolved = isLogResolved(blockLog)
    setSaving(true)
    try {
      await onSaveBlockLog({
        actual_minutes: form.actual_minutes ? parseFloat(form.actual_minutes) : null,
        actual_rounds: form.actual_rounds ? parseInt(form.actual_rounds) : null,
        perceived_difficulty: pse || null,
        notes: form.notes || null,
        completed: true,
        // v54
        status: 'done',
        skip_reason: null,
        skip_note: null,
        entry_mode: entryMode,
      })
      // Guardar logs de ejercicios del circuito (si hay detalle cargado).
      // Construimos el payload con el formato de la RPC save_workout_log:
      // p_reps / p_weights como jsonb array, p_weight_mode resuelto efectivo.
      // v54: en PARALELO, no en fila (un TABATA de 4 ejercicios eran 4
      // esperas encadenadas); cada saveLog del padre pinta el suyo al toque.
      const exerciseSaves = []
      for (const ex of block.plan_exercises || []) {
        const data = exForm[ex.id]
        if (!data) continue
        const isTime = ex.exercise_mode === 'time'
        const hasData = isTime ? !!data.actual_time : !!data.actual_reps || !!data.actual_weight
        if (!hasData) continue

        const weightMode = getLoggingWeightMode(
          getEffectiveWeightMode({
            planExercise: ex,
            exercise: ex.exercise,
          })
        )
        const unilateral = getEffectiveUnilateral({
          planExercise: ex,
          exercise: ex.exercise,
        })
        const repsNum =
          data.actual_reps !== '' && data.actual_reps != null ? parseFloat(data.actual_reps) : null
        const weightNum = !isNaN(parseFloat(data.actual_weight))
          ? parseFloat(data.actual_weight)
          : null

        // Round 2b (handoff m26→m27): la columna workout_logs.notes se dropeó.
        // No mandar `p_notes` a la RPC: el body del alumno (acá "Tiempo: 45s"
        // como anotación implícita para ejercicios time-based) va por
        // _noteBody y saveLog del padre lo redirige a postWorkoutLogNote.
        exerciseSaves.push(
          onSaveExerciseLog(ex.id, {
            p_reps: repsNum != null ? [repsNum] : [],
            p_weights:
              weightMode === 'bodyweight' ? null : weightNum != null ? [weightNum] : [null],
            p_weight_mode: weightMode,
            p_unilateral: unilateral,
            p_reps_unit: null,
            p_actual_sets: 1,
            p_perceived_difficulty: null,
            p_perceived_difficulty_label: null,
            p_notes: null,
            p_completed: true,
            // v54: el ejercicio hereda el modo del bloque
            p_status: 'done',
            p_skip_reason: null,
            p_entry_mode: entryMode,
            // Sin tiempo no se manda _noteBody: no borra un comentario existente.
            ...(data.actual_time ? { _noteBody: `Tiempo: ${data.actual_time}s` } : {}),
          })
        )
      }
      await Promise.all(exerciseSaves)
      setEditing(false)
      setPendingAction(null)
      setReopened(false)
      advanceAfterResolve(wasResolved)
    } catch (err) {
      console.error(err)
    } finally {
      setSaving(false)
    }
  }

  // Etapa 4: "¿Es un error? Corregir" de una marca de un ejercicio de este
  // circuito abre el bloque en modo ajustar.
  useEffect(
    () =>
      onLogEditRequest((id) => {
        if (!(block.plan_exercises || []).some((ex) => ex.id === id)) return
        setExpanded(true)
        setPendingAction(null)
        setEditing(true)
        setTimeout(
          () => cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
          50
        )
      }),
    [block.plan_exercises]
  )

  // v54 — CONFIRMAR: el toque sobre el PSE del bloque guarda todo.
  async function confirmWithPse(pse) {
    setForm((p) => ({ ...p, perceived_difficulty: pse }))
    await saveBlock({ entryMode: 'confirmed', pseOverride: pse })
  }

  // v54 — NO LO HICE: solo el registro del bloque, como omitido. Ningún
  // registro por ejercicio (no se omitieron burpees, se omitió el circuito;
  // decisión Franco 2026-09-23). Datos en NULL, nunca en 0.
  async function skipWith(reason, note = null) {
    if (!SKIP_REASONS.includes(reason)) return
    const wasResolved = isLogResolved(blockLog)
    setSaving(true)
    try {
      await onSaveBlockLog({
        actual_minutes: null,
        actual_rounds: null,
        perceived_difficulty: null,
        // Sin `notes`: omitir no borra el comentario del bloque.
        completed: false,
        status: 'skipped',
        skip_reason: reason,
        skip_note: note || null,
        entry_mode: null,
      })
      setEditing(false)
      setPendingAction(null)
      setReopened(false)
      advanceAfterResolve(wasResolved)
    } catch (err) {
      console.error(err)
    } finally {
      setSaving(false)
    }
  }

  // v54 — vista de confirmación y qué se puede confirmar
  const exercisesForView = (block.plan_exercises || []).map((ex) => ({
    ex,
    pre: prescribedFor(ex),
    data: exForm[ex.id] || {},
  }))
  const showConfirmView = !completed && !editing && (!isSkipped || reopened)
  const blockHasPrescription = !!(suggestedMinutes || block.circuit_rounds)
  const anyExercisePrescribed = exercisesForView.some(
    ({ pre, data }) => (pre.isTime ? data.actual_time : data.actual_reps) !== ''
  )
  const canConfirm = blockHasPrescription || anyExercisePrescribed
  // Ejercicios con peso que no tienen kilos a la vista: se confirma igual,
  // avisando (decisión Franco 2026-09-23).
  const missingWeightNames = exercisesForView
    .filter(({ pre, data }) => pre.showWeight && !pre.isTime && !data.actual_weight)
    .map(({ ex }) => exerciseDisplay(ex.exercise, i18n.language).name || '—')
  const lastWeightSources = exercisesForView.filter(({ pre }) => pre.weightSource === 'last')

  async function handleDelete() {
    await onDeleteBlockLog()
    setConfirmDelete(false)
    setEditing(false)
    setPendingAction(null)
    setReopened(false)
    setExpanded(false)
  }

  return (
    <>
      {outlierWarn && (
        <ValidationWarning
          message={outlierWarn.message}
          onConfirm={() => {
            const args = outlierWarn.args
            setOutlierWarn(null)
            saveBlock({ ...args, skipOutlier: true })
          }}
          onCancel={() => setOutlierWarn(null)}
        />
      )}
      {confirmDelete && (
        <div className="fixed inset-0 bg-velo/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-5 max-w-sm w-full space-y-4">
            <p className="font-semibold text-gray-900">{t('workout.unmarkCircuitTitle')}</p>
            <p className="text-sm text-gray-600">{t('workout.unmarkCircuitBody')}</p>
            <div className="flex gap-2">
              <button
                onClick={() => setConfirmDelete(false)}
                className="btn-secondary flex-1 text-sm"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={handleDelete}
                className="flex-1 text-sm bg-red-500 hover:bg-red-600 text-white font-semibold py-2 px-4 rounded-xl transition"
              >
                {t('workout.yesUnmark')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div
        ref={cardRef}
        className={`scroll-mt-20 rounded-2xl border transition-all overflow-hidden ${
          completed
            ? 'border-green-200 bg-white'
            : isSkipped
              ? 'border-amber-200 bg-white'
              : 'border-linea bg-white'
        }`}
      >
        {/* Header */}
        <div
          className="flex items-center gap-3 p-4 cursor-pointer"
          onClick={() => setExpanded(!expanded)}
        >
          <button
            onClick={(e) => {
              e.stopPropagation()
              if (completed) return
              // v54: el círculo es el atajo a la vista de confirmación
              setExpanded(true)
              setEditing(false)
              if (isSkipped) {
                setReopened(true)
                setPendingAction(null)
              } else {
                setPendingAction(canConfirm ? 'confirm' : null)
              }
            }}
            className="flex-shrink-0"
            aria-label={
              completed
                ? t('workout.blockCompletedCheck')
                : isSkipped
                  ? tv('workout.skippedCheck')
                  : t('workout.logBlock')
            }
          >
            {completed ? (
              <CheckCircle2 size={24} className="text-orange-500" />
            ) : isSkipped ? (
              <MinusCircle size={24} className="text-amber-500" />
            ) : (
              <Circle size={24} className="text-gray-300" />
            )}
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-base">🔥</span>
              <p
                className={`font-semibold text-sm break-words ${completed ? 'text-orange-800' : 'text-gray-900'}`}
              >
                {title}
              </p>
              {circuitType && (
                <span className="badge bg-orange-100 text-orange-700 text-[10px] flex-shrink-0">
                  {t(`workout.circuitTypes.${circuitType.key}`)}
                </span>
              )}
            </div>
            <p className="text-xs text-gray-400 mt-0.5">
              {[
                (block.plan_exercises?.length || 0) > 0 &&
                  t('workout.exercisesCount', { count: block.plan_exercises.length }),
                block.circuit_rounds && t('workout.rounds', { count: block.circuit_rounds }),
                block.circuit_total_minutes &&
                  t('workout.minutesShort', { value: block.circuit_total_minutes }),
                intensity &&
                  t(`workout.intensity.${intensity.key}`, { defaultValue: intensity.label }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {/* Q1 — "Última vez" del bloque circuito (block-level) */}
            <ExerciseHistoryHeaderLine lastBlockLog={lastBlockLog} noteCount={0} />
            {isSkipped && !expanded && (
              <p className="text-xs text-amber-700 mt-0.5 font-medium">
                {tv('workout.skippedCheck')}
                {blockLog?.skip_reason &&
                  ` · ${t(coachMode ? `workout.skipReasonCoach.${blockLog.skip_reason}` : `workout.skipReason.${blockLog.skip_reason}`)}`}
              </p>
            )}
            {completed && !expanded && (
              <p className="text-xs text-orange-600 mt-0.5 font-medium">
                ✓{' '}
                {[
                  blockLog.actual_minutes &&
                    t('workout.minutesShort', { value: blockLog.actual_minutes }),
                  blockLog.actual_rounds != null &&
                    t('workout.rounds', { count: blockLog.actual_rounds }),
                  blockLog.perceived_difficulty &&
                    t('workout.pseValue', { value: blockLog.perceived_difficulty }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
          </div>

          {expanded ? (
            <ChevronUp size={18} className="text-gray-400" />
          ) : (
            <ChevronDown size={18} className="text-gray-400" />
          )}
        </div>

        {/* Expanded */}
        {expanded && (
          <div className="border-t border-gray-100 p-4 space-y-3">
            {/* Info del circuito */}
            <div className="bg-orange-50 rounded-xl p-3 space-y-2">
              <div className="flex items-center gap-2 text-orange-700 text-sm font-semibold">
                <Flame size={14} />
                {circuitType
                  ? t(`workout.circuitTypes.${circuitType.key}`, {
                      defaultValue: circuitType.label,
                    })
                  : t('workout.circuit')}
              </div>
              {block.circuit_type === 'hiit' && (
                <div className="text-xs text-orange-700">
                  {t('workout.workRestIntervals', {
                    rounds: block.circuit_rounds || '—',
                    work: block.circuit_work_seconds || '—',
                    rest: block.circuit_rest_seconds || '—',
                  })}
                </div>
              )}
              {block.circuit_type === 'free' && block.circuit_rounds && (
                <div className="flex items-center gap-1 text-xs text-orange-700">
                  <Repeat size={12} />
                  {t('workout.rounds', { count: block.circuit_rounds })}
                </div>
              )}
              {block.circuit_round_rest_seconds != null && (
                <div className="flex items-center gap-1 text-xs text-orange-700">
                  <Clock size={12} />
                  {roundRestText
                    ? t('workout.roundRestLine', { rest: roundRestText })
                    : t('workout.noRoundRest')}
                </div>
              )}
              {(block.circuit_type === 'amrap' || block.circuit_type === 'emom') &&
                block.circuit_total_minutes && (
                  <div className="flex items-center gap-1 text-xs text-orange-700">
                    <Clock size={12} />
                    {t('workout.minutes', { count: block.circuit_total_minutes })}
                  </div>
                )}
            </div>

            {/* Notas técnicas del coach */}
            {block.notes && (
              <div className="bg-durazno-50 rounded-xl p-3 flex gap-2">
                <Info size={15} className="text-primary-600 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-tinta leading-relaxed">{block.notes}</p>
              </div>
            )}

            {/* Lista de ejercicios */}
            {(block.plan_exercises || []).length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-gray-700">{t('workout.exercisesTitle')}</p>
                {(block.plan_exercises || []).map((ex, i) => {
                  const exWeightMode = getEffectiveWeightMode({
                    planExercise: ex,
                    exercise: ex.exercise,
                  })
                  const exUnilateral = getEffectiveUnilateral({
                    planExercise: ex,
                    exercise: ex.exercise,
                  })
                  const exText = exerciseDisplay(ex.exercise, i18n.language)
                  // %RM: los kilos se derivan del máximo de la persona
                  // (% propio del ejercicio o el default del circuito).
                  const exPct = resolvePrescribedWeight({
                    planExercise: ex,
                    block,
                    oneRmMap,
                    weightMode: exWeightMode,
                    today: loggedDate,
                  })
                  const showWeight = exWeightMode !== 'bodyweight'
                  const repsLabel = exUnilateral
                    ? t('workout.repsPerSideHeader')
                    : t('workout.actualReps')
                  const exLastLog = lastLogByExercise?.get?.(ex.exercise_id) || null
                  const exNoteCount = noteCountByExercise?.get?.(ex.exercise_id) || 0
                  return (
                    <div key={ex.id} className="bg-white rounded-xl border border-gray-100 p-2.5">
                      <div className="flex items-center justify-between gap-2.5">
                        <ExerciseThumb
                          path={ex.exercise?.image_path}
                          name={exText.name}
                          size={44}
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-gray-900 break-words">
                            {i + 1}. {exText.name || '—'}
                          </p>
                          <p className="text-[11px] text-gray-400">
                            {ex.exercise_mode === 'time'
                              ? t('workout.secondsShort', { value: ex.duration_seconds || '—' })
                              : `${ex.suggested_reps || '—'} ${exUnilateral ? t('workout.repsPerSideLower') : t('workout.repsLower')}`}
                            {exWeightMode === 'bodyweight' && ` · ${t('workout.noWeight')}`}
                            {exWeightMode === 'barbell_only' &&
                              ` · ${t('workout.barbellOnlyShort')}`}
                            {exPct.status === 'derived'
                              ? ` · ${exPct.kg} kg (${exPct.pct}% ${t('workout.ofYourMax')})`
                              : exPct.pct
                                ? ` · ${exPct.pct}% ${t('workout.ofYourMax')}`
                                : ''}
                          </p>
                          {/* Q1 — "Última vez" del ejercicio + badge chat */}
                          <ExerciseHistoryHeaderLine
                            lastLog={exLastLog}
                            noteCount={exNoteCount}
                            onOpenChat={() => onOpenChat?.(ex.exercise_id, ex.exercise?.name)}
                            isCompact
                          />
                        </div>

                        <div className="flex items-center gap-1 flex-shrink-0">
                          {exText.description && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setOpenDesc((p) => ({ ...p, [ex.id]: !p[ex.id] }))
                              }}
                              title={t('workout.exerciseInfo')}
                              aria-label={t('workout.exerciseInfo')}
                              aria-expanded={!!openDesc[ex.id]}
                              className={`p-1.5 rounded-lg transition-colors ${
                                openDesc[ex.id]
                                  ? 'text-indigo-600 bg-indigo-50'
                                  : 'text-gray-400 hover:bg-gray-100'
                              }`}
                            >
                              <Info size={18} />
                            </button>
                          )}
                          {ex.exercise?.video_url && ex.exercise.video_url.startsWith('http') && (
                            <a
                              href={ex.exercise.video_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="p-1.5 text-primary-600 hover:bg-durazno-50 rounded-lg"
                            >
                              <PlayCircle size={18} />
                            </a>
                          )}
                        </div>
                      </div>

                      {/* Descripción (QUÉ es) del ejercicio del circuito */}
                      {openDesc[ex.id] && exText.description && (
                        <div className="mt-2 rounded-lg bg-gray-50 px-2.5 py-2">
                          <p className="text-[11px] text-gray-600 leading-relaxed">
                            {exText.description}
                          </p>
                        </div>
                      )}

                      {/* v54 — lectura: lo que se va a confirmar */}
                      {showConfirmView && (
                        <p className="mt-1.5 text-sm font-semibold text-gray-900">
                          {ex.exercise_mode === 'time'
                            ? exForm[ex.id]?.actual_time
                              ? t('workout.secondsShort', { value: exForm[ex.id].actual_time })
                              : '—'
                            : [
                                exForm[ex.id]?.actual_reps
                                  ? `${exForm[ex.id].actual_reps} ${exUnilateral ? t('workout.repsPerSideLower') : t('workout.repsLower')}`
                                  : '—',
                                showWeight &&
                                  (exForm[ex.id]?.actual_weight
                                    ? `${exForm[ex.id].actual_weight} kg`
                                    : t('workout.noWeightLoaded')),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                        </p>
                      )}

                      {/* Detalle editable */}
                      {editing && (
                        <div
                          className={`grid gap-2 mt-2 ${showWeight && ex.exercise_mode !== 'time' ? 'grid-cols-2' : 'grid-cols-1'}`}
                        >
                          {ex.exercise_mode === 'time' ? (
                            <div>
                              <label className="text-[10px] text-gray-500 mb-0.5 block">
                                {t('workout.actualTimeSeconds')}
                              </label>
                              <input
                                type="number"
                                min="0"
                                className="input text-sm"
                                placeholder="s"
                                value={exForm[ex.id]?.actual_time || ''}
                                onChange={(e) =>
                                  setExForm((p) => ({
                                    ...p,
                                    [ex.id]: { ...(p[ex.id] || {}), actual_time: e.target.value },
                                  }))
                                }
                              />
                            </div>
                          ) : (
                            <>
                              <div>
                                <label className="text-[10px] text-gray-500 mb-0.5 block">
                                  {repsLabel}
                                </label>
                                <input
                                  className="input text-sm"
                                  placeholder="—"
                                  value={exForm[ex.id]?.actual_reps || ''}
                                  onChange={(e) =>
                                    setExForm((p) => ({
                                      ...p,
                                      [ex.id]: { ...(p[ex.id] || {}), actual_reps: e.target.value },
                                    }))
                                  }
                                />
                              </div>
                              {showWeight && (
                                <div>
                                  <label className="text-[10px] text-gray-500 mb-0.5 block">
                                    {t('workout.weightKgHeader')}
                                  </label>
                                  <input
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    className="input text-sm"
                                    placeholder="kg"
                                    value={exForm[ex.id]?.actual_weight || ''}
                                    onChange={(e) =>
                                      setExForm((p) => ({
                                        ...p,
                                        [ex.id]: {
                                          ...(p[ex.id] || {}),
                                          actual_weight: e.target.value,
                                        },
                                      }))
                                    }
                                  />
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* v54 — vista de confirmación del bloque */}
            {showConfirmView ? (
              <div className="space-y-3 bg-gray-50 rounded-xl p-3">
                <p className="text-xs font-semibold text-gray-700">
                  {tv('workout.prescribedTitle')}
                </p>
                {blockHasPrescription ? (
                  <dl className="rounded-xl bg-white border border-gray-200 divide-y divide-gray-100 text-sm">
                    {block.circuit_rounds && (
                      <div className="flex items-center justify-between px-3 py-2">
                        <dt className="text-gray-500">{t('workout.roundsLabel')}</dt>
                        <dd className="font-semibold text-gray-900">{form.actual_rounds || '—'}</dd>
                      </div>
                    )}
                    {suggestedMinutes && (
                      <div className="flex items-center justify-between px-3 py-2">
                        <dt className="text-gray-500">{t('workout.minutesLabel')}</dt>
                        <dd className="font-semibold text-gray-900">
                          {form.actual_minutes || '—'}
                        </dd>
                      </div>
                    )}
                  </dl>
                ) : (
                  !anyExercisePrescribed && (
                    <p className="text-xs text-gray-500">
                      {t('workout.noBlockPrescriptionToConfirm')}
                    </p>
                  )
                )}
                {lastWeightSources.length > 0 && (
                  <p className="text-[11px] text-indigo-600 flex items-start gap-1">
                    <History size={11} className="flex-shrink-0 mt-0.5" />
                    <span>
                      {tv('workout.weightsFromLastTime', {
                        names: lastWeightSources
                          .map(({ ex }) => exerciseDisplay(ex.exercise, i18n.language).name)
                          .join(', '),
                      })}
                    </span>
                  </p>
                )}
                <BlockConfirmActions
                  pendingAction={pendingAction}
                  onPendingChange={setPendingAction}
                  canConfirm={canConfirm}
                  confirmHint={
                    missingWeightNames.length > 0
                      ? tv('workout.noWeightForExercises', { names: missingWeightNames.join(', ') })
                      : null
                  }
                  onConfirm={confirmWithPse}
                  onAdjust={() => {
                    setPendingAction(null)
                    setEditing(true)
                  }}
                  onSkip={skipWith}
                  saving={saving}
                  coachMode={coachMode}
                  pseVariant="circuit"
                />
              </div>
            ) : editing ? (
              <div className="space-y-3 bg-gray-50 rounded-xl p-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-gray-700">{t('workout.blockClosure')}</p>
                  {!completed && (
                    <button
                      type="button"
                      onClick={() => setEditing(false)}
                      className="text-[11px] text-gray-500 underline underline-offset-2"
                    >
                      {t('common.back')}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-gray-500 mb-1 block">
                      {t('workout.actualDurationMin')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      className="input text-sm"
                      placeholder={String(suggestedMinutes || '')}
                      value={form.actual_minutes}
                      onChange={(e) => setForm((p) => ({ ...p, actual_minutes: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="text-xs text-gray-500 mb-1 block">
                      {t('workout.roundsCompleted')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      className="input text-sm"
                      placeholder={String(block.circuit_rounds || '')}
                      value={form.actual_rounds}
                      onChange={(e) => setForm((p) => ({ ...p, actual_rounds: e.target.value }))}
                    />
                  </div>
                </div>

                <RPEScale
                  variant="circuit"
                  label={t('workout.blockPse')}
                  value={form.perceived_difficulty}
                  onChange={(n) => setForm((p) => ({ ...p, perceived_difficulty: n }))}
                />

                <div>
                  <label className="text-xs text-gray-500 mb-1 block">
                    {t('workout.observations')}
                  </label>
                  <textarea
                    className="input text-sm resize-none"
                    rows={2}
                    placeholder={t('workout.howWasCircuitPlaceholder')}
                    value={form.notes}
                    onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                  />
                </div>

                <button
                  onClick={() => saveBlock({ entryMode: 'edited' })}
                  disabled={saving}
                  className="btn-primary w-full flex items-center justify-center gap-2 text-sm"
                >
                  {saving ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <CheckCircle2 size={16} /> {t('workout.markBlockCompleted')}
                    </>
                  )}
                </button>
              </div>
            ) : isSkipped ? (
              <div className="bg-amber-50 rounded-xl p-3 space-y-1.5">
                <p className="text-xs font-semibold text-amber-800 flex items-center gap-1">
                  <MinusCircle size={13} />
                  {tv('workout.skippedCheck')}
                </p>
                <SkippedReasonLines
                  reason={blockLog?.skip_reason}
                  note={blockLog?.skip_note}
                  coachMode={coachMode}
                />
                <div className="flex items-center gap-3 pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setReopened(true)
                      setPendingAction(null)
                    }}
                    className="text-xs text-amber-800 underline"
                  >
                    {t('workout.change')}
                  </button>
                  <span className="text-amber-300 text-xs">·</span>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="text-xs text-red-400 hover:text-red-600 flex items-center gap-1"
                  >
                    <Trash2 size={11} />
                    {t('workout.unmark')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-orange-100 rounded-xl p-3 space-y-1.5">
                <p className="text-xs font-semibold text-orange-700 flex items-center gap-2">
                  {t('workout.blockCompletedCheck')}
                  {blockLog?.entry_mode && (
                    <span className="badge bg-orange-200 text-orange-800 text-[10px] font-medium">
                      {t(`workout.entryMode.${blockLog.entry_mode}`)}
                    </span>
                  )}
                </p>
                <p className="text-xs text-orange-700">
                  {[
                    blockLog?.actual_minutes &&
                      t('workout.minutesShort', { value: blockLog.actual_minutes }),
                    blockLog?.actual_rounds != null &&
                      t('workout.rounds', { count: blockLog.actual_rounds }),
                    blockLog?.perceived_difficulty &&
                      t('workout.pseValue', { value: blockLog.perceived_difficulty }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {blockLog?.notes && (
                  <p className="text-xs text-orange-700 italic">"{blockLog.notes}"</p>
                )}
                <div className="flex items-center gap-3 pt-0.5">
                  <button
                    onClick={() => setEditing(true)}
                    className="text-xs text-orange-700 underline"
                  >
                    {t('workout.edit')}
                  </button>
                  <span className="text-orange-300 text-xs">·</span>
                  <button
                    onClick={() => setConfirmDelete(true)}
                    className="text-xs text-red-400 hover:text-red-600 flex items-center gap-1"
                  >
                    <Trash2 size={11} />
                    {t('workout.unmark')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  )
}
