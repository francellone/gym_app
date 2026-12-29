import { useEffect, useMemo, useState, useRef, useCallback } from 'react'
import { useParams, Link } from 'react-router-dom'
import { useAuth } from '@/features/auth/AuthContext'
import { supabase } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { fetchOneRmMap } from '@/features/evaluations/oneRm'
import { format, parseISO } from 'date-fns'
import { useTranslation } from 'react-i18next'
import WeeklyCheckinCta from '@/features/checkin/components/WeeklyCheckinCta'
import { dateLocale } from '@/i18n/dateLocale'
import {
  Dumbbell,
  Calendar,
  AlertTriangle,
  Clock,
  UserCog,
  Info,
  ChevronDown,
  Activity,
  ClipboardEdit,
  CircleDashed,
  CalendarCheck,
  Smile,
} from 'lucide-react'
import { CircleIcon } from '@/components/icons/SegmentIcon'
import {
  DAY_SECTION_IDS,
  SECTION_LABELS,
  groupExercisesIntoBlocks,
  suggestNextDay,
} from '@/features/plans/helpers'
import {
  postPSEDayNote,
  fetchSingleMirrorBodies,
  postWorkoutLogNote,
  postWorkoutBlockLogNote,
  getStudentThread,
  createNote,
  replyNote,
  markNotesRead,
} from '@/features/notes/api'
import {
  ExerciseChatContext,
  exerciseMessageTarget,
  pickPlanExercise,
} from '../exerciseChatContext'
import { buildSaveWorkoutLogArgs, extractNoteBody } from '../api'
import { cleanupStaleDrafts } from '../draftStorage'
import { saveActiveDay, resolveActiveDay } from '../activeDayStorage'
import { notesForPlan, dayNotesFor } from '../planNotes'
import { readScroll, writeScroll } from '../workoutViewState'
import { exerciseForWeek, hasWeekTargets, planWeekFor } from '@/features/plans/weekTargets'
import { computeWeekAdherence } from '@/features/plans/assignmentHelpers'
import { optionalDayIds, optionalDayMessage } from '@/features/plans/optionalDays'
import {
  computeSessionProgress,
  computeDayDoneMap,
  computeDayStateMap,
  lastEntryAt,
  isSessionBanner,
  dayDotState,
  daysPendingPSE,
  isWeekComplete,
} from '../sessionProgress'
import {
  readWorkoutSnapshot,
  readStalePlanSnapshot,
  writeWorkoutSnapshot,
} from '../workoutSnapshot'
import BlockRenderer from '../components/BlockRenderer'
import {
  fetchPrescriptionHistory,
  groupHistoryByExercise,
} from '@/features/plans/prescriptionHistory'
import CoachModeLangToggle from '../components/CoachModeLangToggle'
import DailyPSEModal from '../components/DailyPSEModal'
import WellbeingCard from '../components/WellbeingCard'
import DayActivitiesCard from '@/features/activities/components/DayActivitiesCard'
import SaveErrorBanner from '../components/SaveErrorBanner'
import { useLiveMilestones } from '@/features/milestones/useLiveMilestones'
import { useCelebrations } from '@/features/milestones/celebrationContextValue'
import { closedSessionDates, buildBestReferences } from '@/features/milestones/milestoneRules'
import { usePersonalBests } from '@/features/milestones/usePersonalBests'
import { fetchVoidedBestLogIds } from '@/features/milestones/api'
import { exerciseDisplay } from '@/features/exercises/exercise-display'
import ExerciseChatDrawer from '../components/ExerciseChatDrawer'
import useSaveErrorBanner from '../hooks/useSaveErrorBanner'
import { pseColor } from '../helpers'
import WellbeingModal from '@/features/wellbeing/components/WellbeingModal'
import SelfTrainingActions from '@/features/selfTraining/components/SelfTrainingActions'
import { isSelfCoached } from '@/features/selfTraining/api'
import { computeDayTallies, formatTallyForDisplay } from '@/features/students/dayTalliesLogic'
import {
  pickLastLogPerExercise,
  pickLastBlockLogPerBlock,
  pickLastPreviewNotePerExercise,
  countNotesByExercise,
  groupNotesByExercise,
} from '../exerciseHistoryLogic'

// ============================================================
// Constantes
// ============================================================
// PSE_OPTIONS, PSE_SHORT y pseColor viven en `../helpers` desde el 21/05.

// Labels cortas para días (tabs y modal)
const DAY_SHORT_LABELS = {
  day_a: 'Día A',
  day_b: 'Día B',
  day_c: 'Día C',
  day_d: 'Día D',
  day_e: 'Día E',
  day_f: 'Día F',
  day_g: 'Día G',
}

// parseSuggestedWeight, ExerciseCard y pseColor viven en
// `../components/ExerciseCard` y `../helpers` desde el 21/05.

// BlockRenderer, isBlockCompleted y isSectionCompleted viven en
// `../components/BlockRenderer` y `../helpers` desde el 21/05.

// Día a mostrar mientras se confirma el plan (primer arranque del día): la
// misma regla de siempre (suggestNextDay) sobre lo que quedó guardado. Es
// provisorio: fetchWorkout lo vuelve a resolver con los datos reales.
function provisionalDayFromSeed(seed, todayStr) {
  if (!seed) return null
  try {
    const blocks = groupExercisesIntoBlocks(seed.planExercises, seed.planBlocks)
    const withContent = new Set(blocks.map((b) => b.section).filter(Boolean))
    const days = DAY_SECTION_IDS.filter((id) => withContent.has(id))
    const exSection = {}
    for (const ex of seed.planExercises) exSection[ex.id] = ex.section
    return suggestNextDay(
      days,
      seed.dayHints,
      exSection,
      todayStr,
      optionalDayIds(seed.assignment?.plan)
    )
  } catch {
    return null
  }
}

// ============================================================
// Página principal
// ============================================================
// Notas del hilo que se ven en Entrenar (con ejercicio, o de día del plan).
// Todas, paginadas: un hilo largo pasaba el viejo .limit(500).
function fetchExerciseNotes(threadId) {
  return fetchAllRows((from, to) =>
    supabase
      .from('notes')
      .select(
        'id, thread_id, author_id, author_role, body, visibility, context_type, context_id, exercise_id, parent_note_id, tags, note_date, created_at, updated_at, deleted_at, source_note_id, plan_id, plan_exercise_id, plan_section, read_at_coach, read_at_student'
      )
      .eq('thread_id', threadId)
      .or('exercise_id.not.is.null,context_type.eq.plan')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)
  )
}

// ============================================================
// projectWorkoutLog — la fila de workout_logs que la RPC va a producir
// ------------------------------------------------------------
// v54, guardado optimista. Replica lo que hace save_workout_log con los
// p_* (doble escritura a las columnas legacy incluida) para que la tarjeta
// pinte el resultado antes de que el servidor responda. Sin id cuando es un
// INSERT: se completa al volver la RPC.
// ============================================================
function projectWorkoutLog({ existingLog, rpcArgs, noteBody, source, loggedBy }) {
  const reps = rpcArgs.p_reps ?? null
  const weights = rpcArgs.p_weights ?? null
  const skipped = rpcArgs.p_status === 'skipped'
  const firstWeight = Array.isArray(weights)
    ? (weights.find((w) => typeof w === 'number') ?? null)
    : null
  return {
    ...(existingLog || {}),
    // Hora de carga (la usa lastEntryAt para el fin de la sesión).
    created_at: existingLog?.created_at ?? new Date().toISOString(),
    student_id: rpcArgs.p_student_id,
    plan_id: rpcArgs.p_plan_id,
    plan_exercise_id: rpcArgs.p_plan_exercise_id,
    logged_date: rpcArgs.p_logged_date,
    logged_late: !!rpcArgs.p_logged_late,
    actual_sets: skipped ? 0 : (rpcArgs.p_actual_sets ?? (reps ? reps.length : null)),
    actual_reps_jsonb: skipped ? null : reps,
    actual_weights_jsonb: skipped ? null : weights,
    actual_reps: skipped || !reps ? null : JSON.stringify(reps),
    actual_weights: skipped || !weights ? null : JSON.stringify(weights),
    actual_weight: skipped ? null : firstWeight,
    weight_mode: rpcArgs.p_weight_mode,
    unilateral: !!rpcArgs.p_unilateral,
    reps_unit: rpcArgs.p_reps_unit ?? null,
    perceived_difficulty: rpcArgs.p_perceived_difficulty ?? null,
    perceived_difficulty_label: rpcArgs.p_perceived_difficulty_label ?? null,
    completed: skipped ? false : rpcArgs.p_completed !== false,
    status: rpcArgs.p_status ?? 'done',
    skip_reason: rpcArgs.p_skip_reason ?? null,
    skip_note: rpcArgs.p_skip_note ?? null,
    entry_mode: rpcArgs.p_entry_mode ?? null,
    source,
    logged_by: loggedBy ?? existingLog?.logged_by ?? null,
    // noteBody null = no se tocó el comentario: queda el que ya tenía.
    notes: noteBody == null ? (existingLog?.notes ?? '') : noteBody,
    updated_at: new Date().toISOString(),
  }
}

export default function TodayWorkoutPage() {
  // `i18n` del contexto, NO la instancia global: en modo coach esta pantalla
  // corre en una instancia clonada con el idioma de la alumna.
  const { t, i18n } = useTranslation()
  const { profile } = useAuth()
  // v33 — modo coach ("registrar por alumno"): la misma página montada en
  // /coach/students/:id/workout. `studentId` es el dueño de los datos;
  // `profile` sigue siendo el usuario logueado (autor de los registros).
  // El back garantiza la autoría real: save_workout_log deriva
  // logged_by/source de auth.uid(), y las RLS de sessions/block_logs exigen
  // source='coach' + logged_by=auth.uid() para inserts de coach.
  const { id: routeStudentId } = useParams()
  const coachMode = Boolean(routeStudentId)
  // v68: la persona entrena sin coach (en modo coach, profile es la coach).
  const selfCoached = !coachMode && isSelfCoached(profile)
  const studentId = routeStudentId || profile?.id
  // v35 — autoría real de las notas mirror (comentarios del registro).
  // Antes se hardcodeaba la alumna: en modo coach la RLS rechazaba el INSERT
  // (42501) y el comentario de la coach se perdía en silencio; y si la alumna
  // ya había comentado ese log, la coach le pisaba el texto.
  const noteAuthorRole = coachMode ? 'coach' : 'student'
  const noteAuthorId = coachMode ? profile?.id : studentId
  // v44 — evaluaciones pendientes de esta persona. Solo en modo coach: la
  // coach entra a registrar el entrenamiento y ahí se entera de que además
  // tiene una evaluación por cargar, sin tener que volver a la ficha.
  const [pendingEvals, setPendingEvals] = useState([])

  // Pintado instantáneo (PWA cold start): si tenemos en caché el último estado
  // del entrenamiento para este alumno + hoy, sembramos todo con eso y evitamos
  // el spinner; luego fetchWorkout revalida en silencio por detrás.
  // Ver [[restore-last-route-pwa]] (parte E) y workoutSnapshot.js.
  const initialSnapshot = useMemo(
    () => readWorkoutSnapshot({ studentId, selectedDate: format(new Date(), 'yyyy-MM-dd') }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  // Primer arranque del día (no hay snapshot de hoy): pintamos la ESTRUCTURA
  // del plan del último snapshot en SOLO LECTURA mientras fetchWorkout trae
  // el plan vigente. `planStale` bloquea la carga y la escritura del snapshot
  // hasta que la red confirma; si el plan cambió, se reemplaza entero.
  const staleSeed = useMemo(
    () => (initialSnapshot ? null : readStalePlanSnapshot({ studentId })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const [planStale, setPlanStale] = useState(Boolean(staleSeed))
  const planStaleRef = useRef(Boolean(staleSeed))
  // La actualización falló: el aviso pasa a ofrecer "Reintentar".
  const [staleError, setStaleError] = useState(false)
  const markPlanFresh = () => {
    planStaleRef.current = false
    setPlanStale(false)
    setStaleError(false)
  }
  const [studentName, setStudentName] = useState(
    initialSnapshot?.studentName ?? staleSeed?.studentName ?? ''
  )
  // Label de día traducida para display (la constante DAY_SHORT_LABELS se
  // mantiene para los textos que van a la DB, ej. prefijo de notas PSE).
  const dayShortLabel = (id) =>
    t('workout.dayShort', { letter: (id?.split('_')[1] || '').toUpperCase() })
  // Label de sección traducida para display (la constante SECTION_LABELS se
  // mantiene para textos canónicos que van a la DB, ej. prefijo de notas PSE).
  const sectionLabel = (id) =>
    t(`workout.sections.${id}`, { defaultValue: SECTION_LABELS[id] || '' })
  const [loading, setLoading] = useState(!initialSnapshot && !staleSeed)
  const [assignment, setAssignment] = useState(
    initialSnapshot?.assignment ?? staleSeed?.assignment ?? null
  )
  // Descripción del plan (texto libre que carga el coach) — colapsable en el
  // header. Arranca cerrada para no empujar los ejercicios cada día.
  const [showPlanDesc, setShowPlanDesc] = useState(false)
  // Las filas como vienen de la base (es lo que va al snapshot) y, aparte, las
  // mismas con los valores de la semana que corresponde a la fecha (v95).
  const [basePlanExercises, setPlanExercises] = useState(
    initialSnapshot?.planExercises ?? staleSeed?.planExercises ?? []
  )
  // %RM (v39) — Map<exercise_id, {oneRm, date}> de esta persona. Los kilos de
  // un ejercicio prescripto por % se derivan de acá (nunca vienen en el plan).
  const [oneRmMap, setOneRmMap] = useState(null)
  const [planBlocks, setPlanBlocks] = useState(
    initialSnapshot?.planBlocks ?? staleSeed?.planBlocks ?? []
  )
  const [logs, setLogs] = useState(initialSnapshot?.logs ?? {})
  const [blockLogs, setBlockLogs] = useState(initialSnapshot?.blockLogs ?? {})
  const [session, setSession] = useState(initialSnapshot?.session ?? null)
  // Q2 — workout_logs recientes del plan (cualquier fecha). Usado para
  // computar las tildes "Día A ✓✓◐" debajo de cada selector de día.
  // Se popula desde recentLogsRes que ya se trae para la sugerencia
  // del día inicial.
  const [recentLogs, setRecentLogs] = useState(initialSnapshot?.recentLogs ?? [])
  // Q1 — historial de los ejercicios del plan (v88, RPC
  // get_plan_exercise_history): hasta 50 registros hechos por ejercicio, de
  // cualquier plan. De acá salen la "Última vez" de cada card y la referencia
  // del aviso de valor fuera de rango. recentLogs (Q2) trae solo 3 columnas.
  const [recentExerciseLogs, setRecentExerciseLogs] = useState(
    initialSnapshot?.recentExerciseLogs ?? []
  )
  // Q1 — workout_block_logs recientes del plan (aerobic + circuit).
  const [recentBlockLogs, setRecentBlockLogs] = useState(initialSnapshot?.recentBlockLogs ?? [])
  // doc 48 — último cambio de objetivo del coach por plan_exercise.id (ventana
  // reciente). Alimenta el cartel "Tu coach ajustó el objetivo" en el card.
  const [prescriptionByEx, setPrescriptionByEx] = useState(initialSnapshot?.prescriptionByEx ?? {})
  // Q1 — notas tipo `exercise` del thread del alumno (ambos lados, shared).
  // Se usan para: última nota coach (preview), conteo badge 💬N, y como
  // cache pasada al drawer para evitar re-fetch.
  const [exerciseNotes, setExerciseNotes] = useState(initialSnapshot?.exerciseNotes ?? [])
  // Q1 — id del thread del alumno (1:1 con su coach). Se resuelve una sola
  // vez en fetchWorkout. Necesario para que el drawer pueda hacer fetch
  // si no hay cache.
  const [threadId, setThreadId] = useState(initialSnapshot?.threadId ?? staleSeed?.threadId ?? null)
  // Q1 — drawer del chat del ejercicio: null cerrado, sino { exerciseId,
  // exerciseName }.
  const [chatDrawer, setChatDrawer] = useState(null)

  useEffect(() => {
    if (!coachMode || !studentId) return undefined
    let cancelled = false
    ;(async () => {
      const { data, error } = await supabase
        .from('plan_assignments')
        .select('id, plan_id, plan:plans!plan_id(title)')
        .eq('student_id', studentId)
        .eq('plan_type', 'evaluation')
        .eq('active', true)
      if (error) {
        console.warn('[pendingEvals] no se pudieron leer las evaluaciones:', error)
        return
      }
      if (cancelled) return
      // Una eval puede estar asignada dos veces (duplicados históricos): una
      // fila por PLAN, que es lo que la pantalla de carga necesita.
      const byPlan = new Map()
      for (const a of data || []) if (a.plan_id) byPlan.set(a.plan_id, a)
      setPendingEvals([...byPlan.values()])
    })()
    return () => {
      cancelled = true
    }
  }, [coachMode, studentId])
  // activeDay arranca null: se setea automáticamente al "siguiente día lógico" en la primera carga.
  // Con staleSeed el día es provisorio (dayInitializedRef queda en false para
  // que fetchWorkout lo resuelva de verdad).
  const [activeDay, setActiveDay] = useState(
    () =>
      initialSnapshot?.activeDay ??
      provisionalDayFromSeed(staleSeed, format(new Date(), 'yyyy-MM-dd'))
  )
  // PSE modal por día: null | 'day_a' | 'day_b' | ...
  const [showPSEForDay, setShowPSEForDay] = useState(null)
  const [selectedDate, setSelectedDate] = useState(format(new Date(), 'yyyy-MM-dd'))
  // Evitar disparar el modal varias veces en el mismo render
  const pseTriggeredRef = useRef({})
  // Evita re-aplicar el "día sugerido" cada vez que cambia la fecha o se refetchea.
  // Si sembramos el día desde el snapshot, arranca en true para no pisarlo.
  const dayInitializedRef = useRef(Boolean(initialSnapshot?.activeDay))
  // Timer para debounce de la escritura del snapshot de pintado instantáneo.
  const snapshotTimerRef = useRef(null)
  // Wellbeing
  const [wellbeing, setWellbeing] = useState(initialSnapshot?.wellbeing ?? null)
  const [showWellbeing, setShowWellbeing] = useState(false)
  // Aviso pasivo (no bloqueante) cuando el alumno empieza a registrar datos
  // sin haber cargado el wellbeing del día. Se muestra una sola vez por día.
  const [showWellbeingStartAviso, setShowWellbeingStartAviso] = useState(false)
  const wellbeingStartAvisoFiredRef = useRef(false)

  // Aviso de error al guardar (PSE, inicio de sesión, etc.). Se setea desde
  // los catch de saveLog / saveBlockLog / saveDayPSE.
  //
  // Diferencia entre errores recuperables y no recuperables (handoff 9.1):
  //   - Recuperable (network / 503 / JWT expirado): auto-close 6s.
  //   - No recuperable (CHECK constraint, RLS, FK, validación back):
  //     banner PERSISTE hasta que el alumno apriete "Entendido".
  //
  // Reemplaza el console.error silencioso previo que dejaba al alumno con la
  // impresión de haber guardado cuando en realidad el back rechazó la operación.
  // Banner de error de save — extraído al hook useSaveErrorBanner (21/05).
  // Renombrado en los callers: showSaveErrorAviso → showSaveError.
  const {
    banner: saveErrorAviso,
    show: showSaveError,
    dismiss: dismissSaveError,
  } = useSaveErrorBanner()

  const planWeek = planWeekFor(
    assignment?.start_date,
    selectedDate,
    assignment?.plan?.duration_weeks
  )
  const planExercises = useMemo(
    () => basePlanExercises.map((ex) => exerciseForWeek(ex, planWeek)),
    [basePlanExercises, planWeek]
  )
  const showPlanWeek = basePlanExercises.some((ex) =>
    hasWeekTargets(ex.week_targets, assignment?.plan?.duration_weeks)
  )
  const isToday = selectedDate === format(new Date(), 'yyyy-MM-dd')

  useEffect(() => {
    if (studentId) fetchWorkout()
    // Depende de studentId (string estable), NO de profile (objeto): AuthContext
    // recrea el objeto profile al revalidar la sesión y eso re-disparaba un
    // fetch con spinner que pisaba el pintado instantáneo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId, selectedDate])

  // Pintado instantáneo: mantener fresco el snapshot con lo que se está
  // mostrando (incluye lo que el alumno acaba de registrar), para que al reabrir
  // en frío se pinte al instante sin spinner. Debounce 600ms para no serializar
  // en cada micro-cambio. Ver [[restore-last-route-pwa]] (parte E).
  useEffect(() => {
    // planStale: lo que hay en pantalla es de otro día y sin confirmar; no se
    // guarda como snapshot de hoy (si no, mañana pasaría por datos buenos).
    if (loading || planStale || !assignment || !studentId) return
    if (snapshotTimerRef.current) clearTimeout(snapshotTimerRef.current)
    snapshotTimerRef.current = setTimeout(() => {
      writeWorkoutSnapshot({
        studentId,
        selectedDate,
        data: {
          studentName,
          assignment,
          planExercises: basePlanExercises,
          planBlocks,
          logs,
          blockLogs,
          session,
          recentLogs,
          recentExerciseLogs,
          recentBlockLogs,
          prescriptionByEx,
          exerciseNotes,
          threadId,
          activeDay,
          wellbeing,
        },
      })
    }, 600)
    return () => {
      if (snapshotTimerRef.current) clearTimeout(snapshotTimerRef.current)
    }
  }, [
    loading,
    planStale,
    assignment,
    basePlanExercises,
    planBlocks,
    logs,
    blockLogs,
    session,
    recentLogs,
    recentExerciseLogs,
    recentBlockLogs,
    prescriptionByEx,
    exerciseNotes,
    threadId,
    activeDay,
    wellbeing,
    studentName,
    studentId,
    selectedDate,
  ])

  // F4 (doc 23) — cleanup oportunista de drafts huérfanos al boot.
  // Barre: drafts de otros alumnos (cambio de cuenta en mismo browser),
  // drafts con loggedDate más viejos que 7d, envelopes corruptos o de
  // versión vieja. Corre una vez por carga, costo despreciable.
  useEffect(() => {
    // En modo coach NO corremos el cleanup: barre drafts "de otros alumnos",
    // y el coach navega entre fichas de varios alumnos en el mismo browser.
    if (!studentId || coachMode) return
    cleanupStaleDrafts({ studentId })
  }, [studentId, coachMode])

  // Al cambiar de fecha, resetear los triggers de PSE y de aviso de wellbeing
  useEffect(() => {
    pseTriggeredRef.current = {}
    wellbeingStartAvisoFiredRef.current = false
    setShowWellbeingStartAviso(false)
  }, [selectedDate])

  // started_at ya NO se registra al abrir la página.
  // Se registra cuando el alumno guarda su primer ejercicio o bloque (saveLog / saveBlockLog).

  async function fetchWorkout() {
    // Pintado instantáneo (SWR): si ya hay un snapshot para este alumno+fecha,
    // revalidamos SIN spinner (los datos ya están en pantalla). Sólo mostramos
    // spinner cuando no hay nada cacheado que mostrar. Robusto ante re-disparos
    // del efecto (p.ej. AuthContext revalida y produce un objeto profile nuevo).
    // Tampoco con el plan de otro día pintado en solo lectura (planStale).
    if (!planStaleRef.current && !readWorkoutSnapshot({ studentId, selectedDate })) {
      setLoading(true)
    }
    setStaleError(false)
    try {
      // Modo coach: resolver el nombre del alumno para el banner del header.
      if (coachMode && !studentName) {
        const { data: studentProfile } = await supabase
          .from('profiles')
          .select('name')
          .eq('id', studentId)
          .maybeSingle()
        setStudentName(studentProfile?.name || '')
      }

      const { data: allActiveAssignments, error: assignErr } = await supabase
        .from('plan_assignments')
        .select('*, plan:plans!plan_id(*)')
        .eq('student_id', studentId)
        .eq('active', true)
        .order('created_at', { ascending: false })
      // Sin esto, un error de red se leía como "no tiene plan" y borraba el
      // plan pintado. Con error, se conserva lo que hay (en solo lectura).
      if (assignErr) throw assignErr

      // Solo tomar planes de entrenamiento, ignorar evaluaciones
      const assignData = (allActiveAssignments || []).find(
        (a) => !a.plan?.plan_type || a.plan?.plan_type === 'training'
      )

      if (!assignData) {
        // Ya no hay plan activo: limpiar lo que se hubiera pintado de caché.
        setAssignment(null)
        setPlanExercises([])
        setPlanBlocks([])
        markPlanFresh()
        setLoading(false)
        return
      }
      setAssignment(assignData)

      const [
        exercisesRes,
        blocksRes,
        logsRes,
        blockLogsRes,
        sessionRes,
        wellbeingRes,
        recentLogsRes,
        recentExerciseLogsRes,
        recentBlockLogsRes,
        threadRes,
      ] = await Promise.all([
        supabase
          .from('plan_exercises')
          .select(
            '*, exercise:exercises!exercise_id(*), rm_reference:exercises!rm_reference_exercise_id(id, name, i18n)'
          )
          .eq('plan_id', assignData.plan_id)
          .order('order_index'),
        supabase
          .from('plan_blocks')
          .select('*')
          .eq('plan_id', assignData.plan_id)
          .order('order_index'),
        supabase
          .from('workout_logs')
          .select('*')
          .eq('student_id', studentId)
          .eq('plan_id', assignData.plan_id)
          .eq('logged_date', selectedDate),
        supabase
          .from('workout_block_logs')
          .select('*')
          .eq('student_id', studentId)
          .eq('plan_id', assignData.plan_id)
          .eq('logged_date', selectedDate),
        supabase
          .from('workout_sessions')
          .select('*')
          .eq('student_id', studentId)
          .eq('plan_id', assignData.plan_id)
          .eq('logged_date', selectedDate)
          .maybeSingle(),
        supabase
          .from('wellbeing_logs')
          .select('*')
          .eq('user_id', studentId)
          .eq('date', selectedDate)
          .maybeSingle(),
        // Logs recientes (cualquier fecha) para sugerir el día siguiente al último entrenado
        // y para computar las tildes Q2. Antes se limitaba a 80; ahora se trae lo necesario
        // para que las tildes cubran todo el plan (límite alto para evitar paginado).
        supabase
          .from('workout_logs')
          .select('logged_date, plan_exercise_id, completed, status')
          .eq('student_id', studentId)
          .eq('plan_id', assignData.plan_id)
          .order('logged_date', { ascending: false })
          .limit(500),
        // Q1 — historial de los ejercicios del plan para "Última vez" y para la
        // referencia del aviso de valor fuera de rango (v88). Excluye la fecha
        // que se carga: queremos histórico, no el log que se acaba de guardar.
        //
        // CROSS-PLAN (doc 49): trae registros de planes anteriores del mismo
        // ejercicio de catálogo. Agrupa por workout_logs.exercise_id (lo que se
        // hizo), no por el ejercicio que hoy ocupa el casillero.
        //
        // Antes era un .limit(300) sobre todos los registros de la persona:
        // un ejercicio sin hacer hace ~6 semanas quedaba sin "última vez".
        // Ahora: hasta 50 registros por ejercicio del plan, paginado.
        // Si la RPC falla (o la migración no está aplicada) la pantalla sigue,
        // solo sin "última vez".
        fetchAllRows((from, to) =>
          supabase
            .rpc('get_plan_exercise_history', {
              p_student_id: studentId,
              p_plan_id: assignData.plan_id,
              p_before: selectedDate,
            })
            .select(
              'id, plan_exercise_id, logged_date, actual_sets, actual_weight, actual_weights, actual_weights_jsonb, actual_reps, actual_reps_jsonb, perceived_difficulty, completed, status, created_at, reps_unit, exercise_id, weight_mode, unilateral'
            )
            .range(from, to)
        ).then(
          (data) => ({ data, error: null }),
          (error) => {
            console.warn('[última vez] no se pudo leer el historial:', error)
            return { data: [], error }
          }
        ),
        // Q1 — block_logs históricos para aerobic/circuit "Última vez".
        supabase
          .from('workout_block_logs')
          .select(
            'id, plan_block_id, logged_date, actual_minutes, actual_rounds, perceived_difficulty, completed, created_at'
          )
          .eq('student_id', studentId)
          .eq('plan_id', assignData.plan_id)
          .eq('completed', true)
          .lt('logged_date', selectedDate)
          .order('logged_date', { ascending: false })
          .order('id', { ascending: false })
          .limit(200),
        // Q1 — thread del alumno (1:1 con su coach). Lo necesitamos para
        // filtrar `notes` y para pasarle el threadId al drawer.
        getStudentThread(studentId),
      ])
      // La estructura del plan no puede quedar a medias: si falló, se conserva
      // lo pintado (solo lectura) en vez de mostrar un plan vacío.
      if (exercisesRes.error) throw exercisesRes.error
      if (blocksRes.error) throw blocksRes.error

      setPlanExercises(exercisesRes.data || [])
      setPlanBlocks(blocksRes.data || [])

      // Mapa de 1RM: solo hace falta si el plan tiene algo prescripto por %.
      // Si falla, el plan se muestra igual con el porcentaje (degradación limpia).
      const usesPct1rm = (exercisesRes.data || []).some((e) => e.weight_mode === 'pct_1rm')
      if (usesPct1rm) {
        fetchOneRmMap(supabase, studentId)
          .then(setOneRmMap)
          .catch((err) => console.error('No se pudo leer el 1RM del alumno:', err))
      } else {
        setOneRmMap(null)
      }
      setRecentLogs(recentLogsRes.data || [])
      setRecentExerciseLogs(recentExerciseLogsRes.data || [])
      setRecentBlockLogs(recentBlockLogsRes.data || [])

      // doc 48 — cambios de objetivo del coach (último por ejercicio). Solo
      // mostramos los recientes (≤ 21 días) para que el cartel sea relevante
      // al bloque de entrenamiento actual y no quede "pegado" para siempre.
      try {
        const prescRows = await fetchPrescriptionHistory(supabase, assignData.plan_id)
        const groupedPresc = groupHistoryByExercise(prescRows) // ya viene desc por fecha
        const cutoff = Date.now() - 21 * 24 * 60 * 60 * 1000
        const latestPresc = {}
        for (const peId of Object.keys(groupedPresc)) {
          const latest = groupedPresc[peId][0]
          if (latest?.changed_at && new Date(latest.changed_at).getTime() >= cutoff) {
            latestPresc[peId] = latest
          }
        }
        setPrescriptionByEx(latestPresc)
      } catch {
        setPrescriptionByEx({})
      }

      // Q1 — resolver threadId del alumno y fetchear las notas tipo
      // 'exercise' del thread. La query del thread la hacemos en paralelo
      // con todo lo demás; las notas dependen del threadId y por eso van
      // en un fetch separado en serie. Tolerante a errores: si no hay
      // thread (alumno sin coach todavía), el preview Q1 simplemente
      // queda sin notas.
      const resolvedThreadId = threadRes?.data?.id || null
      setThreadId(resolvedThreadId)
      if (resolvedThreadId) {
        // doc 52: criterio = tener exercise_id (no context_type). Las notas
        // cargadas entrenando son context_type='workout_log' con exercise_id;
        // antes quedaban afuera del preview/badge/chat del ejercicio.
        // v75: también las notas de día guardadas desde el Chat.
        // 2026-10-22: paginado (antes .limit(500) cortaba en silencio).
        const notesData = await fetchExerciseNotes(resolvedThreadId).catch((err) => {
          console.warn('[fetchWorkout] notas del ejercicio:', err)
          return []
        })
        setExerciseNotes(notesData)
      } else {
        setExerciseNotes([])
      }

      // Sugerir el día siguiente al último entrenado (solo en la primera carga).
      if (!dayInitializedRef.current) {
        const allBlocks = groupExercisesIntoBlocks(exercisesRes.data || [], blocksRes.data || [])
        const sectionsWithContent = new Set(allBlocks.map((b) => b.section).filter(Boolean))
        const activeDaysLocal = DAY_SECTION_IDS.filter((id) => sectionsWithContent.has(id))
        const exSection = {}
        for (const ex of exercisesRes.data || []) {
          exSection[ex.id] = ex.section
        }
        const todayStr = format(new Date(), 'yyyy-MM-dd')
        // Opción B: restaurar el día que el alumno tenía abierto (mismo día,
        // reciente); si no aplica, sugerir el "siguiente día lógico".
        const restoredDay = resolveActiveDay({
          studentId,
          loggedDate: selectedDate,
          availableDays: activeDaysLocal,
        })
        const suggested =
          restoredDay ||
          suggestNextDay(
            activeDaysLocal,
            recentLogsRes.data || [],
            exSection,
            todayStr,
            optionalDayIds(assignData.plan)
          )
        if (suggested) {
          setActiveDay(suggested)
          dayInitializedRef.current = true
        }
      }

      // Round 2a: mergear body de notas mirror sobre el log antes de
      // armar el mapa, para que la textarea muestre la versión panel
      // (que en round 2b será la fuente única tras dropear workout_logs.notes).
      const rawLogs = logsRes.data || []
      const logIds = rawLogs.map((l) => l.id)
      const bodiesMap = await fetchSingleMirrorBodies({
        contextType: 'workout_log',
        contextIds: logIds,
        authorRole: noteAuthorRole,
      })
      const logsMap = {}
      rawLogs.forEach((log) => {
        logsMap[log.plan_exercise_id] = {
          ...log,
          notes: bodiesMap.get(log.id) ?? log.notes ?? '',
        }
      })
      setLogs(logsMap)

      // Mismo patrón que workout_logs: enrich blockLogs con el body
      // desde notes (fuente única tras drop de workout_block_logs.notes en v26d).
      const rawBlockLogs = blockLogsRes.data || []
      const blockLogIds = rawBlockLogs.map((bl) => bl.id)
      const blockBodiesMap = await fetchSingleMirrorBodies({
        contextType: 'workout_block_log',
        contextIds: blockLogIds,
        authorRole: noteAuthorRole,
      })
      const blockLogsMap = {}
      rawBlockLogs.forEach((bl) => {
        blockLogsMap[bl.plan_block_id] = { ...bl, notes: blockBodiesMap.get(bl.id) ?? '' }
      })
      setBlockLogs(blockLogsMap)

      setSession(sessionRes.data)

      // Wellbeing: cargar el estado del día.
      // Importante: NO abrir el modal automáticamente — el alumno lo abre desde
      // la WellbeingCard. Los avisos pasivos al primer save y al terminar
      // el entrenamiento se encargan de recordárselo.
      setWellbeing(wellbeingRes.data || null)
      // Plan y registros de hoy confirmados: se habilita la carga.
      markPlanFresh()
    } catch (err) {
      console.error(err)
      if (planStaleRef.current) setStaleError(true)
    } finally {
      setLoading(false)
    }
  }

  // Crea o actualiza la workout_session para (student, plan, logged_date).
  // IMPORTANTE: si la session no existe, la crea con los datos pasados
  // (típicamente { started_at }). Cumple el contrato del back:
  //   - constraint `sessions_finished_requires_started`: nunca insertar
  //     finished_at sin started_at. Los callers que solo pasan
  //     finished_at deben asegurar que la session ya existe con
  //     started_at (lo hacen saveLog/saveBlockLog antes de saveDayPSE).
  //   - trigger `trg_workout_sessions_block_evaluations`: el plan no
  //     puede ser eval. Filtrado río arriba en fetchAssignment.
  //
  // Tira el error a quien la llame: el catch silencioso previo dejaba
  // al alumno sin feedback cuando el back rechazaba la operación.
  async function upsertSession(data) {
    if (!assignment) return
    const { data: existing, error: selErr } = await supabase
      .from('workout_sessions')
      .select('id, started_at')
      .eq('student_id', studentId)
      .eq('plan_id', assignment.plan_id)
      .eq('logged_date', selectedDate)
      .maybeSingle()
    if (selErr) throw selErr

    if (existing) {
      // started_at nunca se sobreescribe: si el registro ya existe, ese valor se preserva
      const { started_at: _ignore, ...safeData } = data

      // finished_at solo se guarda si es estrictamente posterior al started_at original
      // Esto evita duraciones negativas por sesiones cruzadas entre días
      if (safeData.finished_at && existing.started_at) {
        if (new Date(safeData.finished_at) <= new Date(existing.started_at)) {
          delete safeData.finished_at
        }
      }

      const { data: updated, error: updErr } = await supabase
        .from('workout_sessions')
        .update(safeData)
        .eq('id', existing.id)
        .select()
        .single()
      if (updErr) throw updErr
      setSession(updated)
    } else {
      const { data: created, error: insErr } = await supabase
        .from('workout_sessions')
        .insert({
          student_id: studentId,
          plan_id: assignment.plan_id,
          logged_date: selectedDate,
          logged_late: !isToday,
          // v33 — autoría: quién cargó realmente. La RLS de coach exige
          // source='coach' + logged_by=auth.uid() en el with_check.
          logged_by: profile.id,
          source: coachMode ? 'coach' : 'student',
          ...data,
        })
        .select()
        .single()
      if (insErr) throw insErr
      setSession(created)
    }
  }

  // Dispara el aviso pasivo de wellbeing una sola vez cuando el alumno
  // está cargando datos del día y aún no completó el wellbeing.
  function maybeFireWellbeingStartAviso() {
    // El wellbeing es subjetivo del alumno: en modo coach no aplica el aviso.
    if (coachMode) return
    if (isToday && !wellbeing && !wellbeingStartAvisoFiredRef.current) {
      wellbeingStartAvisoFiredRef.current = true
      setShowWellbeingStartAviso(true)
      setTimeout(() => setShowWellbeingStartAviso(false), 6000)
    }
  }

  // Guarda un workout_log vía RPC save_workout_log.
  // Nota importante: la RPC ya hace doble escritura interna a las columnas
  // viejas (actual_reps, actual_weights, actual_weight) en formato JSON limpio,
  // así que el front no necesita doblar nada.
  //
  // El `data` viene de buildSaveData() con todos los p_* listos.
  // Refresca las notas tipo ejercicio del thread (badge 💬 + preview del card)
  // para reflejar un comentario recién guardado SIN recargar. fetchWorkout solo
  // setea exerciseNotes al montar; sin esto el globito y el preview quedaban
  // desactualizados hasta un reload (reportado por Franco 2026-07-24).
  const refetchExerciseNotes = useCallback(async () => {
    if (!threadId) return
    try {
      setExerciseNotes(await fetchExerciseNotes(threadId))
    } catch (err) {
      console.warn('[refetchExerciseNotes]', err)
    }
  }, [threadId])

  async function saveLog(planExerciseId, data) {
    // Plan sin confirmar (solo lectura): no se registra nada.
    if (planStaleRef.current) return
    markUserAction()
    const existingLog = logs[planExerciseId]
    // v54: declarar "no lo hice" NO es entrenar. No abre workout_session
    // (el calendario y el dashboard del coach la usan como "entrenó ese
    // día") ni dispara el aviso de wellbeing. Si después la persona
    // entrena, la sesión se crea con el primer registro hecho.
    const isSkip = data?.p_status === 'skipped'

    // Garantizar workout_session antes de la escritura (idem que antes,
    // ver comentario original). started_at representa "el alumno está
    // cargando ahora", coherente con el backfill del back.
    if (!isSkip && assignment && !session?.started_at) {
      try {
        await upsertSession({ started_at: new Date().toISOString() })
      } catch (err) {
        console.error('saveLog: upsertSession error:', err)
        showSaveError(t('errors.sessionStartFailed'), err)
        throw err
      }
    }

    // Aviso de wellbeing pendiente al primer registro del día (no bloqueante)
    if (!isSkip) maybeFireWellbeingStartAviso()

    // El armado de los rpcArgs vive en `../api.js` desde el Tier 3.2 (21/05 PM):
    // - Documenta la firma de la RPC (16 params) en un solo lugar
    // - Filtra keys internas con prefijo "_" (como _noteBody) que no deben
    //   llegar a la RPC pero sí se usan más abajo para postWorkoutLogNote.
    // - Testeable con vitest sin necesidad de Supabase ni del render.
    const _noteBody = extractNoteBody(data)
    const rpcArgs = buildSaveWorkoutLogArgs({
      profile,
      studentId,
      assignment,
      planExerciseId,
      selectedDate,
      isToday,
      data,
      existingLog,
    })

    // ── v54: PINTAR PRIMERO, CONFIRMAR POR DETRÁS ─────────────────────────
    // Con el registro por confirmación el guardado son dos toques, y una
    // cadena de viajes al servidor (RPC + nota + refresco de notas +
    // relectura) dejaba el botón muerto uno o dos segundos. Proyectamos el
    // registro con lo que ya tenemos en mano, la tarjeta pasa a "hecho" en
    // el acto, y si el servidor rechaza se restaura el anterior con el aviso
    // de error de siempre. El registro proyectado tiene la misma forma que
    // una fila de workout_logs, que es lo único que leen las tarjetas.
    const previousLog = existingLog ?? null
    const projected = projectWorkoutLog({
      existingLog,
      rpcArgs,
      noteBody: _noteBody,
      source: coachMode ? 'coach' : 'student',
      loggedBy: profile?.id,
    })
    setLogs((prev) => ({ ...prev, [planExerciseId]: projected }))

    const { data: returnedId, error } = await supabase.rpc('save_workout_log', rpcArgs)
    if (error) {
      console.error('saveLog: rpc save_workout_log error:', error)
      // Deshacer la proyección: vuelve el registro anterior (o ninguno).
      setLogs((prev) => {
        const next = { ...prev }
        if (previousLog) next[planExerciseId] = previousLog
        else delete next[planExerciseId]
        return next
      })
      // El helper clasifica por código (23514 / 23503 / 42501 / etc.) y
      // arma mensaje + persistencia. CHECK violations quedan visibles
      // hasta que el alumno las lea (handoff 9.1).
      showSaveError(error)
      throw error
    }

    const logId = existingLog?.id ?? returnedId
    if (!logId) return
    // Con el id real, la proyección pasa a ser un registro "de verdad" para
    // los updates siguientes (el id decide INSERT vs UPDATE en la RPC).
    if (!existingLog) {
      setLogs((prev) =>
        prev[planExerciseId] === projected
          ? { ...prev, [planExerciseId]: { ...projected, id: logId } }
          : prev
      )
    }

    // Etapa 4 celebraciones: ¿es mejor marca? (o dejó de serlo al corregir).
    // Por detrás, con el id real; nunca bloquea el guardado.
    if (rpcArgs.p_status !== 'skipped') {
      const pe = planExercises.find((x) => x.id === planExerciseId)
      checkBest({
        log: { ...projected, id: logId },
        planEx: pe,
        exerciseName: pe?.exercise ? exerciseDisplay(pe.exercise, i18n.language).name : null,
      })
    }

    // Lo que sigue no cambia lo que la persona ve en la tarjeta: corre
    // después de responder y no bloquea. Errores → aviso, sin deshacer.
    ;(async () => {
      // Sin _noteBody en el payload (omitir, circuito sin tiempo) el
      // comentario no se toca.
      if (_noteBody === null) return
      // Round 2b (handoff m26→m27): la columna workout_logs.notes se dropeó.
      // Persistimos el body del alumno como mirror en public.notes via
      // postWorkoutLogNote. Si _noteBody viene vacío y existía mirror,
      // la función hace soft-delete automáticamente.
      const { error: noteErr } = await postWorkoutLogNote({
        studentId,
        logId,
        body: _noteBody || '',
        authorId: noteAuthorId,
        authorRole: noteAuthorRole,
      })
      if (noteErr) {
        // v35 — antes esto era solo console.warn: en modo coach la RLS rechazaba
        // el insert y el comentario desaparecía sin que nadie se enterara.
        console.warn('[saveLog] no se pudo guardar la nota del log en el panel:', noteErr)
        showSaveError(t('errors.noteSaveFailed'), noteErr)
      }
      // Refrescar badge 💬 + preview del ejercicio sin recargar (2026-07-24).
      await refetchExerciseNotes()
    })().catch((err) => console.warn('[saveLog] post-guardado:', err))
  }

  async function deleteLog(planExerciseId) {
    if (planStaleRef.current) return
    // v55d: desmarcar también es una acción: puede deshacer hitos.
    markUserAction()
    const existingLog = logs[planExerciseId]
    if (!existingLog) return
    // v33: .select() para detectar deletes silenciosos por RLS (0 filas).
    // El coach solo puede borrar registros con source='coach'; los del
    // alumno no se tocan.
    const { data: deleted, error } = await supabase
      .from('workout_logs')
      .delete()
      .eq('id', existingLog.id)
      .select('id')
    if (error) throw error
    if (!deleted?.length) {
      const err = new Error('Registro no eliminado (sin permiso)')
      showSaveError(t('errors.deleteNoPermission'), err)
      throw err
    }
    setLogs((prev) => {
      const next = { ...prev }
      delete next[planExerciseId]
      return next
    })
    // Sincronizar badge 💬 + preview tras borrar (2026-07-24).
    await refetchExerciseNotes()
  }

  async function saveBlockLog(planBlockId, data) {
    if (planStaleRef.current) return
    markUserAction()
    // Bloques virtuales (legacy sin block_id en DB) no se persisten
    if (typeof planBlockId === 'string' && planBlockId.startsWith('virtual-')) {
      console.warn('Intento de guardar log de bloque virtual, ignorado:', planBlockId)
      return
    }

    // v54: declarar "no lo hice" NO es entrenar (idem saveLog).
    const isSkip = data?.status === 'skipped'

    // Garantizar workout_session también para bloques retroactivos (idem
    // saveLog). Ver comentario allí: el back exige started_at antes que
    // cualquier finished_at, y dejar workout_block_logs huérfanos rompe
    // las mismas métricas que workout_logs huérfanos.
    if (!isSkip && assignment && !session?.started_at) {
      try {
        await upsertSession({ started_at: new Date().toISOString() })
      } catch (err) {
        console.error('saveBlockLog: upsertSession error:', err)
        showSaveError(t('errors.sessionStartFailed'), err)
        throw err
      }
    }

    // Aviso de wellbeing pendiente al primer registro del día (no bloqueante)
    if (!isSkip) maybeFireWellbeingStartAviso()

    // La columna workout_block_logs.notes se dropeó en v26d.
    // Extraemos `notes` del data y la persistimos como mirror en el panel
    // después del save exitoso, igual que hace saveLog para workout_logs.
    const { notes: bodyForPanel, ...dataForDb } = data || {}
    // 2026-10-22: sin la key `notes` (omitir el bloque) el comentario no se
    // toca; antes "no lo hice" lo borraba.
    const keepNote = !Object.prototype.hasOwnProperty.call(data || {}, 'notes')

    const existing = blockLogs[planBlockId]

    // v54: pintar primero, confirmar por detrás (idem saveLog). La fila
    // proyectada tiene la forma de workout_block_logs.
    const projected = {
      ...(existing || {}),
      ...dataForDb,
      // Hora de carga (la usa lastEntryAt para el fin de la sesión).
      created_at: existing?.created_at ?? new Date().toISOString(),
      student_id: studentId,
      plan_id: assignment?.plan_id ?? existing?.plan_id ?? null,
      plan_block_id: planBlockId,
      logged_date: existing?.logged_date ?? selectedDate,
      logged_late: existing?.logged_late ?? !isToday,
      logged_by: existing?.logged_by ?? profile?.id ?? null,
      source: existing?.source ?? (coachMode ? 'coach' : 'student'),
      notes: keepNote ? (existing?.notes ?? '') : bodyForPanel || '',
      updated_at: new Date().toISOString(),
    }
    setBlockLogs((prev) => ({ ...prev, [planBlockId]: projected }))

    let result
    if (existing) {
      result = await supabase
        .from('workout_block_logs')
        .update({ ...dataForDb, updated_at: new Date().toISOString() })
        .eq('id', existing.id)
        .select()
        .single()
    } else {
      result = await supabase
        .from('workout_block_logs')
        .insert({
          ...dataForDb,
          student_id: studentId,
          plan_id: assignment.plan_id,
          plan_block_id: planBlockId,
          logged_date: selectedDate,
          logged_late: !isToday,
          // v33 — autoría (ver comentario en upsertSession)
          logged_by: profile.id,
          source: coachMode ? 'coach' : 'student',
        })
        .select()
        .single()
    }
    if (result.error) {
      console.error('saveBlockLog: workout_block_logs error:', result.error)
      // Deshacer la proyección.
      setBlockLogs((prev) => {
        const next = { ...prev }
        if (existing) next[planBlockId] = existing
        else delete next[planBlockId]
        return next
      })
      // El helper decide si persiste o auto-cierra según el código.
      showSaveError(result.error)
      throw result.error
    }

    // Fila real del servidor (con id) + el body, sin esperar a las notas.
    const enrichedBlockLog = {
      ...result.data,
      notes: keepNote ? (existing?.notes ?? '') : bodyForPanel || '',
    }
    setBlockLogs((prev) => ({ ...prev, [planBlockId]: enrichedBlockLog }))

    // Persistir la nota del bloque al panel (round 2b: fuente única tras
    // dropear workout_block_logs.notes). Si bodyForPanel viene vacío y
    // existía mirror, la función hace soft-delete. Corre por detrás.
    const blockLogId = result.data?.id
    ;(async () => {
      if (keepNote) return
      if (blockLogId) {
        const { error: noteErr } = await postWorkoutBlockLogNote({
          studentId,
          blockLogId,
          body: bodyForPanel || '',
          authorId: noteAuthorId,
          authorRole: noteAuthorRole,
        })
        if (noteErr) {
          console.warn('[saveBlockLog] no se pudo guardar la nota del bloque en el panel:', noteErr)
          showSaveError(t('errors.noteSaveFailed'), noteErr)
        }
      }
      // Refrescar badge 💬 + preview del ejercicio sin recargar (2026-07-24).
      await refetchExerciseNotes()
    })().catch((err) => console.warn('[saveBlockLog] post-guardado:', err))
  }

  async function deleteBlockLog(planBlockId) {
    if (planStaleRef.current) return
    // v55d: desmarcar también es una acción: puede deshacer hitos.
    markUserAction()
    const existing = blockLogs[planBlockId]
    if (!existing) return
    // v33: mismo patrón que deleteLog — detectar 0 filas por RLS.
    const { data: deleted, error } = await supabase
      .from('workout_block_logs')
      .delete()
      .eq('id', existing.id)
      .select('id')
    if (error) throw error
    if (!deleted?.length) {
      const err = new Error('Registro no eliminado (sin permiso)')
      showSaveError(t('errors.deleteNoPermission'), err)
      throw err
    }
    setBlockLogs((prev) => {
      const next = { ...prev }
      delete next[planBlockId]
      return next
    })
    // Sincronizar badge 💬 + preview tras borrar (2026-07-24).
    await refetchExerciseNotes()
  }

  // ====================================================
  // Agrupar bloques con sus ejercicios y por sección
  // ====================================================
  const blocksBySection = useMemo(() => {
    const all = groupExercisesIntoBlocks(planExercises, planBlocks)
    const bySection = {}
    for (const b of all) {
      if (!b.section) continue
      if (!bySection[b.section]) bySection[b.section] = []
      bySection[b.section].push(b)
    }
    Object.values(bySection).forEach((arr) =>
      arr.sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
    )
    return bySection
  }, [planExercises, planBlocks])

  // v90: días opcionales del plan (⭐, no cuentan para la semana)
  const optionalIds = useMemo(() => optionalDayIds(assignment?.plan), [assignment])

  // Días que tienen contenido (incluye activación como sección aparte)
  const activeDays = useMemo(
    () => DAY_SECTION_IDS.filter((id) => (blocksBySection[id] || []).length > 0),
    [blocksBySection]
  )

  // Q2 — tallies por día del plan (Día A ✓✓◐) usando los logs recientes
  // del plan que ya cargamos para sugerir el día inicial. Cap 500 logs.
  // v29 (plan 29): pasamos planBlocks + recentBlockLogs para que los
  // bloques aerobic/circuit cuenten en el denominador (antes el TABATA
  // del Día B nunca llegaba a "entero" aunque el alumno lo completara).
  const dayTallies = useMemo(
    () =>
      computeDayTallies({
        logs: recentLogs,
        planExercises,
        blockLogs: recentBlockLogs,
        planBlocks,
      }),
    [recentLogs, planExercises, recentBlockLogs, planBlocks]
  )

  // Q1 — maps derivados para el preview "Última vez" + chat.
  // Todos por exercise_id global (no por plan_exercise_id) según
  // decisión Franco 23/05.
  const lastLogByExercise = useMemo(
    () =>
      pickLastLogPerExercise(recentExerciseLogs, planExercises, {
        excludeDate: selectedDate,
      }),
    [recentExerciseLogs, planExercises, selectedDate]
  )
  // Etapa 4 celebraciones — máximo previo por ejercicio (cross-plan, sin la
  // fecha que se carga ni las marcas anuladas) para el aviso al cargar un
  // valor que duplica lo mejor de la persona.
  const [voidedBestIds, setVoidedBestIds] = useState([])
  useEffect(() => {
    if (!studentId) return undefined
    let cancelled = false
    fetchVoidedBestLogIds(supabase, { studentId })
      .then((ids) => {
        if (!cancelled) setVoidedBestIds(ids)
      })
      .catch((err) => console.warn('[celebrations] marcas anuladas:', err))
    return () => {
      cancelled = true
    }
  }, [studentId])
  const bestRefByExercise = useMemo(
    () => buildBestReferences(recentExerciseLogs, { voidedLogIds: voidedBestIds }),
    [recentExerciseLogs, voidedBestIds]
  )
  const { checkBest } = usePersonalBests({ studentId })

  const lastBlockLogByBlock = useMemo(
    () =>
      pickLastBlockLogPerBlock(recentBlockLogs, {
        excludeDate: selectedDate,
      }),
    [recentBlockLogs, selectedDate]
  )
  // v75: notas del plan que se entrena (sin las de otros planes ni copias
  // repetidas de un mismo mensaje del chat) y notas de día aparte.
  const planNotes = useMemo(
    () => notesForPlan(exerciseNotes, { planId: assignment?.plan_id }),
    [exerciseNotes, assignment?.plan_id]
  )
  const dayNotes = useMemo(
    () => dayNotesFor(exerciseNotes, { planId: assignment?.plan_id, section: activeDay }),
    [exerciseNotes, assignment?.plan_id, activeDay]
  )
  const previewNoteByExercise = useMemo(
    // En modo coach invertimos la prioridad del preview: la coach ya sabe lo
    // que escribió ella, lo que necesita ver es el comentario de la alumna.
    () => pickLastPreviewNotePerExercise(planNotes, { prefer: coachMode ? 'student' : 'coach' }),
    [planNotes, coachMode]
  )
  const noteCountByExercise = useMemo(() => countNotesByExercise(planNotes), [planNotes])
  // Cache de notas agrupadas por ejercicio: lo pasamos al drawer para
  // evitar fetch extra (las notas ya vinieron en fetchWorkout).
  const notesByExercise = useMemo(() => groupNotesByExercise(planNotes), [planNotes])

  // Q1 — handler para abrir el drawer desde cualquier card.
  // Lo memoizamos para no recrear el callback en cada render.
  const openChatDrawer = useMemo(() => {
    return (exerciseId, exerciseName) => {
      if (!exerciseId) return
      setChatDrawer({ exerciseId, exerciseName: exerciseName || '' })
    }
  }, [])

  // 2026-10-22 — escribir sobre un ejercicio desde Entrenar (recuadro "Con tu
  // coach" y panel del ejercicio). Si el otro lado ya escribió, es respuesta
  // a su último mensaje; si no, un comentario nuevo sobre el ejercicio del
  // plan. No hace falta haber registrado.
  const sendExerciseMessage = useCallback(
    async (exerciseId, body) => {
      if (!threadId || !exerciseId || !body?.trim()) return false
      const target = exerciseMessageTarget(notesByExercise.get(exerciseId) || [], noteAuthorRole)
      let res
      if (target.kind === 'reply') {
        res = await replyNote(target.parentId, {
          body,
          authorId: noteAuthorId,
          authorRole: noteAuthorRole,
        })
      } else {
        const pe = pickPlanExercise(planExercises, exerciseId, activeDay)
        if (!pe) return false
        res = await createNote({
          threadId,
          body,
          authorId: noteAuthorId,
          authorRole: noteAuthorRole,
          contextType: 'plan_exercise',
          contextId: pe.id,
        })
      }
      if (res?.error) {
        console.warn('[sendExerciseMessage]', res.error)
        return false
      }
      await refetchExerciseNotes()
      return true
    },
    [
      threadId,
      notesByExercise,
      noteAuthorId,
      noteAuthorRole,
      planExercises,
      activeDay,
      refetchExerciseNotes,
    ]
  )
  // v89 (2026-12-03): la conversación del ejercicio se abre sola con mensajes
  // nuevos del otro lado; al verse, quedan leídos (solo esos, no todo el hilo).
  // Optimista: si la RPC falla no se revierte, para no reabrirla en loop.
  const markExerciseNotesRead = useCallback(
    async (noteIds) => {
      const ids = new Set(noteIds || [])
      if (ids.size === 0 || !noteAuthorRole) return
      const field = noteAuthorRole === 'coach' ? 'read_at_coach' : 'read_at_student'
      const now = new Date().toISOString()
      setExerciseNotes((prev) => prev.map((n) => (ids.has(n.id) ? { ...n, [field]: now } : n)))
      const res = await markNotesRead([...ids], noteAuthorRole)
      if (res?.error) console.warn('[markExerciseNotesRead]', res.error)
    },
    [noteAuthorRole]
  )
  const exerciseChat = useMemo(
    () => ({
      notesByExercise,
      viewerRole: noteAuthorRole,
      send: sendExerciseMessage,
      markRead: markExerciseNotesRead,
    }),
    [notesByExercise, noteAuthorRole, sendExerciseMessage, markExerciseNotesRead]
  )

  // Si el día activo ya no existe (cambió el plan), ir al primero disponible.
  // Importante: si activeDay todavía es null, NO setearlo acá — lo hace fetchWorkout con suggestNextDay.
  useEffect(() => {
    if (activeDay !== null && activeDays.length > 0 && !activeDays.includes(activeDay)) {
      setActiveDay(activeDays[0])
    }
  }, [activeDays, activeDay])

  // Opción B: persistir el día activo (por alumno + fecha) para restaurarlo
  // tras la recarga en frío de iOS. Solo después de la init (dayInitializedRef),
  // para no pisar con null antes de que fetchWorkout resuelva el día.
  useEffect(() => {
    if (!studentId || !activeDay || !dayInitializedRef.current) return
    saveActiveDay({ studentId, dayId: activeDay, loggedDate: selectedDate })
  }, [studentId, activeDay, selectedDate])

  // Restaurar posición de scroll: guardamos dónde estás (throttle) y volvemos
  // a ese punto una vez tras cargar, para retomar donde dejaste (mismo día).
  const scrollRestoredRef = useRef(false)

  useEffect(() => {
    if (!studentId) return
    let ticking = false
    const onScroll = () => {
      if (ticking) return
      ticking = true
      setTimeout(() => {
        writeScroll({ studentId, loggedDate: selectedDate, y: window.scrollY })
        ticking = false
      }, 250)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [studentId, selectedDate])

  useEffect(() => {
    if (loading || scrollRestoredRef.current || !studentId) return
    scrollRestoredRef.current = true
    const y = readScroll({ studentId, loggedDate: selectedDate })
    if (y == null) return
    // Dos rAF: esperar a que el layout (bloques desplegados) se estabilice.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => window.scrollTo(0, y))
    })
  }, [loading, studentId, selectedDate])

  // Índice de strength por sección (para numeración "Fuerza 2")
  function strengthIndexMap(sectionId) {
    const blocks = blocksBySection[sectionId] || []
    let idx = 0
    const map = {}
    for (const b of blocks) {
      if (b.block_type === 'strength') {
        map[b.id] = idx
        idx += 1
      }
    }
    return map
  }

  // Guardar PSE del día. Borg/efforto va a `borg_per_day` (jsonb en
  // workout_sessions); la observación textual va al panel de notas
  // (Fase D step 2, v26b) — antes se guardaba como key `${day}_notes`
  // dentro del mismo jsonb y quedaba enterrada sin que nadie la leyera.
  async function saveDayPSE(day, effortScale, effortNotes) {
    if (planStaleRef.current) return
    const currentPerDay = session?.borg_per_day || {}
    const newPerDay = {
      ...currentPerDay,
      [day]: effortScale,
      // (legacy removido) — la observación va al panel via postPSEDayNote
    }
    // finished_at se marca siempre que el alumno cierre el PSE del día que entrenó.
    // En la práctica una sesión = un día calendario = un día del plan, así que tratar
    // de esperar al "último día del plan" dejaba sin hora de fin a los planes con
    // varios días (day_a, day_b, ...). upsertSession ya valida que finished_at sea
    // estrictamente posterior al started_at original, así que es seguro escribirlo
    // siempre (incluso al editar el PSE más tarde).
    //
    // Defensa adicional: si por alguna razón no existe session todavía
    // (caso raro tras los fixes de saveLog/saveBlockLog), insertamos
    // started_at = now() para cumplir la constraint del back que exige
    // started_at antes que cualquier finished_at.
    // 2026-09-28: la hora de fin es la de la última carga del día, no la
    // del cierre del PSE (que puede llegar bastante después del gimnasio).
    const payload = {
      borg_per_day: newPerDay,
      finished_at: lastEntryAt({ logs, blockLogs }) || new Date().toISOString(),
    }
    if (!session?.started_at) {
      payload.started_at = new Date().toISOString()
    }
    try {
      await upsertSession(payload)

      // Si el alumno escribió observación del día, publicarla en el panel
      // como nota libre con note_date = la fecha de la sesión + prefijo
      // del día (ej: "[Día A] me sentí bien"). El error del posteo no
      // rompe el flujo: el PSE/scale ya se guardó.
      if (effortNotes && effortNotes.trim() && studentId && session?.logged_date) {
        const dayLabel = DAY_SHORT_LABELS[day] || SECTION_LABELS[day] || 'Día'
        const { error: noteErr } = await postPSEDayNote({
          studentId,
          sessionLoggedDate: session.logged_date,
          dayLabel,
          body: effortNotes,
          authorId: noteAuthorId,
          authorRole: noteAuthorRole,
          sessionId: session?.id || null,
          section: day,
        })
        if (noteErr) {
          console.warn('[saveDayPSE] no se pudo publicar la nota en el panel:', noteErr)
          showSaveError(t('errors.noteSaveFailed'), noteErr)
        }
      }

      pseTriggeredRef.current[day] = true
      setShowPSEForDay(null)
    } catch (err) {
      console.error('saveDayPSE error:', err)
      showSaveError(t('errors.dayPseSaveFailed'), err)
      // No cerramos el modal: dejamos que el alumno reintente sin perder lo que cargó.
    }
  }

  const activationBlocks = blocksBySection.activation || []

  // Bloque guiado: orden de los bloques que se ven hoy (activación + día
  // activo). Al completar uno se abre el que sigue.
  const nextBlockIdOf = (() => {
    const ids = [...activationBlocks, ...(blocksBySection[activeDay] || [])].map((b) => b.id)
    const map = {}
    ids.forEach((id, i) => {
      map[id] = ids[i + 1] || null
    })
    return map
  })()

  // Mapa día → completado. 2026-08-27: la activación es requisito de TODOS
  // los días (antes solo del primero del plan). Ver computeDayDoneMap.
  const dayDoneMap = useMemo(
    () => computeDayDoneMap({ activeDays, blocksBySection, logs, blockLogs }),
    [activeDays, blocksBySection, logs, blockLogs]
  )
  // v54: estado fino del día (none / open / partial / complete). Un día
  // cerrado con una omisión es 'partial' y se muestra distinto.
  const dayStateMap = useMemo(
    () => computeDayStateMap({ activeDays, blocksBySection, logs, blockLogs }),
    [activeDays, blocksBySection, logs, blockLogs]
  )

  // PSE guardados en la sesión
  // useMemo: sin esto el objeto se recrea en cada render y hace churn en
  // el memo de pendingPSEDays y en el effect que dispara el modal de PSE.
  const borgPerDay = useMemo(() => session?.borg_per_day || {}, [session])

  // Días ya completos a los que les falta el PSE (chip de recuperación).
  const pendingPSEDays = useMemo(
    () => daysPendingPSE({ activeDays, dayDoneMap, borgPerDay }),
    [activeDays, dayDoneMap, borgPerDay]
  )

  // ¿Cerró todos los entrenamientos esperados de la semana? Es lo único que
  // se festeja con 🎉 (decisión Franco 2026-08-27); el día completado solo
  // dice "✅ Día X completado".
  // recentLogs viene del fetch inicial y no tiene lo que el alumno acaba de
  // cargar hoy: por eso sumamos selectedDate cuando el día ya está cerrado.
  // v55 (celebraciones): la semana cuenta días CERRADOS (completos o con
  // una omisión), la misma regla que los hitos. Antes contaba cualquier
  // fecha con algún registro y podía festejar a mitad de una sesión.
  // Los registros de hoy (logs / blockLogs, siempre al día) van al final
  // para pisar lo que trajo el fetch inicial de esa fecha.
  const weekComplete = useMemo(() => {
    if (!assignment) return false
    const dates = closedSessionDates({
      activeDays,
      optionalDays: assignment.plan?.optional_days,
      blocksBySection,
      logs: [...(recentLogs || []), ...Object.values(logs || {})],
      blockLogs: [...(recentBlockLogs || []), ...Object.values(blockLogs || {})],
    })
    const anchor = parseISO(selectedDate)
    return isWeekComplete(computeWeekAdherence(assignment, dates, anchor))
  }, [
    assignment,
    activeDays,
    blocksBySection,
    recentLogs,
    logs,
    recentBlockLogs,
    blockLogs,
    selectedDate,
  ])

  // v55 — hitos en vivo (día / semana / plan). En modo coach se otorgan
  // igual y la persona los ve la próxima vez que abre la app.
  const { markUserAction } = useLiveMilestones({
    studentId,
    assignment,
    blocksBySection,
    dayStateMap,
    selectedDate,
    loading,
  })
  // La celebración espera a que se cierre el modal de esfuerzo del día.
  const { setHold: setCelebrationHold } = useCelebrations()
  useEffect(() => {
    setCelebrationHold(showPSEForDay !== null)
  }, [showPSEForDay, setCelebrationHold])
  useEffect(() => () => setCelebrationHold(false), [setCelebrationHold])

  // Totales para progress bar (cuenta unidades: ejercicios de fuerza + bloques aero/circuito).
  // 2026-08-27: cuenta SOLO la sesión de hoy (activación + día activo). Antes
  // sumaba todos los días del plan y una sesión perfecta topeaba en 75%.
  const { completedCount, totalCount, skippedCount } = useMemo(
    () => computeSessionProgress({ blocksBySection, activeDay, logs, blockLogs }),
    [blocksBySection, activeDay, logs, blockLogs]
  )

  // Disparar modal PSE cuando se completa un día (dinámico)
  useEffect(() => {
    if (loading || showPSEForDay !== null) return
    for (const id of activeDays) {
      if (dayDoneMap[id] && borgPerDay[id] === undefined && !pseTriggeredRef.current[id]) {
        pseTriggeredRef.current[id] = true
        setShowPSEForDay(id)
        return
      }
    }
  }, [loading, dayDoneMap, borgPerDay, activeDays, showPSEForDay])

  // Fecha máxima permitida: hoy
  const maxDate = format(new Date(), 'yyyy-MM-dd')

  if (loading)
    return (
      <div className="flex justify-center py-16">
        <div className="w-8 h-8 border-4 border-primary-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )

  if (!assignment)
    return (
      <div className="max-w-lg mx-auto px-4 pt-8 text-center">
        <div className="w-16 h-16 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <Dumbbell className="w-8 h-8 text-gray-400" />
        </div>
        <h2 className="text-lg font-bold text-gray-900 mb-2">
          {selfCoached ? t('selfTraining.today.title') : t('workout.noPlanTitle')}
        </h2>
        <p className="text-gray-500 text-sm">
          {selfCoached ? t('selfTraining.today.body') : t('workout.noPlanBody')}
        </p>
        {selfCoached && (
          <div className="mt-5 text-left">
            <SelfTrainingActions compact />
          </div>
        )}
      </div>
    )

  const hasMultipleDays = activeDays.length > 1
  const activationStrengthMap = strengthIndexMap('activation')
  const activeDayStrengthMap = strengthIndexMap(activeDay)

  return (
    <ExerciseChatContext.Provider value={exerciseChat}>
      {/* Modal Wellbeing — se abre al tocar la WellbeingCard. v34: también en
          modo coach, con userId={studentId} (dueño del dato). La autoría real
          y la regla "el coach no pisa el wellbeing del alumno" las garantiza
          la RPC save_wellbeing_log (deriva source/logged_by de auth.uid()). */}
      {showWellbeing && (
        <WellbeingModal
          userId={studentId}
          date={selectedDate}
          onSave={(data) => {
            setWellbeing(data)
            setShowWellbeing(false)
          }}
          onSkip={() => setShowWellbeing(false)}
        />
      )}

      {/* Modal PSE del día activo */}
      {showPSEForDay && (
        <DailyPSEModal
          dayLabel={
            DAY_SHORT_LABELS[showPSEForDay]
              ? dayShortLabel(showPSEForDay)
              : sectionLabel(showPSEForDay) || t('workout.day')
          }
          currentEffort={borgPerDay[showPSEForDay] ?? null}
          onSave={(effort, notes) => saveDayPSE(showPSEForDay, effort, notes)}
          onClose={() => {
            pseTriggeredRef.current[showPSEForDay] = true
            setShowPSEForDay(null)
          }}
        />
      )}

      {/* Q1 — Drawer del chat del ejercicio (read-only V1) */}
      {chatDrawer && (
        <ExerciseChatDrawer
          open={true}
          onClose={() => setChatDrawer(null)}
          exerciseId={chatDrawer.exerciseId}
          exerciseName={chatDrawer.exerciseName}
          threadId={threadId}
          currentUserId={profile?.id}
          notesCache={notesByExercise}
          onSend={(body) => sendExerciseMessage(chatDrawer.exerciseId, body)}
          placeholder={
            coachMode ? t('workout.exChat.placeholderCoach') : t('workout.exChat.placeholderWrite')
          }
        />
      )}

      <div className="max-w-lg mx-auto">
        {/* Header */}
        <div className="hero px-5 pt-5 pb-7">
          {/* v33 — banner de modo coach: deja claro que todo lo que se
              registre queda en la cuenta del alumno, con autoría coach. */}
          {coachMode && (
            <div className="bg-white/70 rounded-xl px-3 py-2 mb-3">
              {/* Idioma de ESTA pantalla, no el del panel: pedido de Anto para
                  mostrarle el celu a una alumna que habla inglés. Arranca en
                  el idioma de la alumna. Ver CoachModeLanguage.jsx. */}
              <CoachModeLangToggle />
              <div className="flex items-center gap-2">
                <UserCog size={16} className="text-tinta flex-shrink-0" />
                <p className="text-tinta text-xs font-semibold">
                  {t('workout.coachModeBanner', { name: studentName || '…' })}
                </p>
              </div>
            </div>
          )}
          <p className="eyebrow">
            {format(parseISO(selectedDate), t('dates.fullDate'), {
              locale: dateLocale(i18n.language),
            })}
          </p>
          <h1 className="text-[26px] leading-tight font-bold text-tinta mt-1 [text-wrap:balance]">
            {assignment.plan?.title}
          </h1>
          {showPlanWeek && (
            <p className="mt-1 text-sm font-semibold text-primary-700">
              {t('workout.planWeek', { week: planWeek, total: assignment.plan.duration_weeks })}
            </p>
          )}

          {/* Descripción del plan — colapsable. Solo se muestra si el coach
              cargó texto. Es texto libre: se renderiza tal cual (no se
              traduce), respetando saltos de línea con whitespace-pre-line. */}
          {assignment.plan?.description?.trim() && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setShowPlanDesc((v) => !v)}
                aria-expanded={showPlanDesc}
                className="flex items-center gap-1 text-texto2 text-xs font-medium hover:text-tinta transition-colors"
              >
                <Info size={12} className="flex-shrink-0" />
                {t('workout.planDescriptionToggle')}
                <ChevronDown
                  size={12}
                  className={`flex-shrink-0 transition-transform ${showPlanDesc ? 'rotate-180' : ''}`}
                />
              </button>
              {showPlanDesc && (
                <p className="text-texto2 text-xs mt-1.5 leading-relaxed whitespace-pre-line">
                  {assignment.plan.description}
                </p>
              )}
            </div>
          )}

          {/* Timestamps */}
          {session?.started_at && (
            <div className="flex items-center gap-3 mt-2 text-texto2 text-xs">
              <span className="flex items-center gap-1">
                <Clock size={12} />
                {t('workout.startTime', { time: format(new Date(session.started_at), 'HH:mm') })}
              </span>
              {session.finished_at && (
                <>
                  <span className="flex items-center gap-1">
                    <Clock size={12} />
                    {t('workout.endTime', { time: format(new Date(session.finished_at), 'HH:mm') })}
                  </span>
                  <span className="flex items-center gap-1 bg-white/70 rounded-full px-2 py-0.5 font-semibold text-tinta">
                    {t('workout.minutesShort', {
                      value: Math.round(
                        (new Date(session.finished_at) - new Date(session.started_at)) / 60000
                      ),
                    })}
                  </span>
                </>
              )}
            </div>
          )}

          {/* PSE por día registrado */}
          {activeDays.some((id) => borgPerDay[id] !== undefined) && (
            <div className="mt-2 flex flex-wrap gap-2">
              {activeDays
                .filter((id) => borgPerDay[id] !== undefined)
                .map((id) => (
                  <div key={id} className="flex items-center gap-1.5">
                    <span className="text-texto2 text-xs">{dayShortLabel(id)}:</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-bold ${pseColor(borgPerDay[id])}`}
                    >
                      {t('workout.pseValue', { value: borgPerDay[id] })}
                    </span>
                    <button
                      onClick={() => setShowPSEForDay(id)}
                      className="text-primary-700 text-xs underline"
                    >
                      {t('workout.edit')}
                    </button>
                  </div>
                ))}
            </div>
          )}

          {/* Progress */}
          <div className="mt-3">
            <div className="flex items-center justify-between mb-1">
              <span className="text-texto2 text-xs">
                {t('workout.unitsProgress', { completed: completedCount, total: totalCount })}
                {skippedCount > 0 && (
                  <span className="ml-1.5 text-amber-800">
                    · {t('workout.skippedCount', { count: skippedCount })}
                  </span>
                )}
              </span>
              <span className="text-texto2 text-xs">
                {Math.round((completedCount / Math.max(totalCount, 1)) * 100)}%
              </span>
            </div>
            <div className="h-2 bg-white/70 rounded-full overflow-hidden">
              <div
                className="h-full bg-durazno-300 rounded-full transition-all"
                style={{ width: `${(completedCount / Math.max(totalCount, 1)) * 100}%` }}
              />
            </div>
          </div>
        </div>

        <div className="px-4 py-4 space-y-4">
          {/* Plan pintado desde el último snapshot, sin confirmar todavía. */}
          {planStale && (
            <div
              role="status"
              className="rounded-2xl border border-durazno-200 bg-durazno-50 px-3 py-2.5 flex items-center gap-2"
            >
              {staleError ? (
                <AlertTriangle size={16} className="text-amber-500 flex-shrink-0" />
              ) : (
                <span className="w-4 h-4 border-2 border-primary-500 border-t-transparent rounded-full animate-spin flex-shrink-0" />
              )}
              <p className="text-xs text-tinta flex-1 leading-relaxed">
                {staleError ? t('workout.stalePlan.error') : t('workout.stalePlan.updating')}
              </p>
              {staleError && (
                <button
                  type="button"
                  onClick={() => fetchWorkout()}
                  className="text-xs font-semibold text-primary-700 underline flex-shrink-0"
                >
                  {t('workout.stalePlan.retry')}
                </button>
              )}
            </div>
          )}
          {/* v44 — evaluación pendiente: aviso con acción. */}
          {coachMode && pendingEvals.length > 0 && (
            <div className="rounded-2xl border border-purple-200 bg-purple-50 px-3 py-2.5 space-y-2">
              <p className="text-xs font-semibold text-purple-900 flex items-center gap-1.5">
                <ClipboardEdit size={14} className="flex-shrink-0" />
                {t('evalWorkout.pendingEvalTitle')}
              </p>
              {pendingEvals.map((a) => (
                <div key={a.id} className="flex items-center gap-2">
                  <p className="text-xs text-purple-800 flex-1 min-w-0 break-words">
                    {a.plan?.title}
                  </p>
                  <Link
                    to={`/coach/students/${studentId}/eval/${a.plan_id}`}
                    className="text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 rounded-lg px-2.5 py-1 flex-shrink-0 transition-colors"
                  >
                    {t('evalWorkout.pendingEvalCta')}
                  </Link>
                </div>
              ))}
            </div>
          )}

          {/* Selector de fecha */}
          <div className="flex items-center gap-2">
            <Calendar size={16} className="text-gray-400 flex-shrink-0" />
            <input
              type="date"
              className="input text-sm flex-1"
              value={selectedDate}
              max={maxDate}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
            />
            {!isToday && (
              <span className="badge pill-warn text-xs">{t('workout.editingPast')}</span>
            )}
          </div>

          {/* Selector de día (tabs) — dinámico 2..7
              Q2: debajo del label sumamos las tildes históricas del plan
              (Día A ✓✓◐) para que el alumno vea cuántas veces ya hizo
              cada día y elija con criterio. */}
          {hasMultipleDays && (
            <div className="flex gap-2 overflow-x-auto">
              {activeDays.map((id) => {
                const isDone = dayDoneMap[id]
                const hasPSE = borgPerDay[id] !== undefined
                // El PSE no decide el color (verde = entrenaste), decide la forma.
                // v54: cerrado con una omisión → ámbar (misma forma).
                const dotState = dayDotState({
                  isDone,
                  hasPSE,
                  isPartial: dayStateMap[id] === 'partial',
                })
                const dotIsPartial = dotState.startsWith('partial')
                const dotFilled = !dotState.endsWith('_no_pse')
                const tally = dayTallies[id]
                const tallyDisplay = formatTallyForDisplay(tally)
                const hasParcial = tally && tally.parcial > 0
                const isOptional = optionalIds.includes(id)
                return (
                  <button
                    key={id}
                    onClick={() => setActiveDay(id)}
                    className={`flex-1 min-w-[70px] py-2 text-sm rounded-2xl border transition-all flex flex-col items-center justify-center gap-0.5 ${
                      activeDay === id
                        ? 'bg-durazno-50 border-durazno-200 text-primary-700 font-bold'
                        : 'bg-white border-linea text-texto2 font-medium'
                    } ${isOptional ? 'border-dashed border-2 border-primary-300' : ''}`}
                    title={isOptional ? t('workout.optionalDay.tabTitle') : undefined}
                  >
                    <span className="flex items-center gap-1.5">
                      {isOptional && <span aria-hidden="true">⭐</span>}
                      {dayShortLabel(id)}
                      {dotState !== 'none' && (
                        <span
                          className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${
                            dotIsPartial
                              ? dotFilled
                                ? 'bg-amber-500'
                                : 'border-2 border-amber-500 bg-transparent'
                              : dotFilled
                                ? 'bg-green-500'
                                : 'border-2 border-green-500 bg-transparent'
                          }`}
                          title={
                            dotIsPartial
                              ? t('workout.dayPartialDot')
                              : dotFilled
                                ? t('workout.dayDoneWithPse')
                                : t('workout.dayDoneNoPse')
                          }
                        />
                      )}
                    </span>
                    {tallyDisplay && (
                      <span
                        className={`text-[10px] tracking-wider leading-none ${
                          hasParcial ? 'text-amber-600' : 'text-primary-600'
                        }`}
                      >
                        {tallyDisplay}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}

          {/* Solo lectura mientras el plan no está confirmado: `inert` saca
              del foco y de los toques todo lo que registra (los guards de
              saveLog & cía. son el respaldo). Los tabs de día quedan afuera
              para poder leer los otros días. */}
          <div
            className={`space-y-4 ${planStale ? 'opacity-70 pointer-events-none select-none' : ''}`}
            aria-busy={planStale || undefined}
            {...(planStale ? { inert: '' } : {})}
          >
            {/* v90 — día opcional: invitación de la coach y la aclaración de
                que no es obligatorio. Suma, nunca resta. */}
            {activeDay && optionalIds.includes(activeDay) && (
              <div className="rounded-2xl border-2 border-dashed border-primary-300 bg-durazno-50 p-4">
                <p className="font-semibold text-gray-900">
                  <span aria-hidden="true">⭐ </span>
                  {t('workout.optionalDay.title')}
                </p>
                <p className="mt-1 text-sm text-gray-800">
                  {optionalDayMessage(assignment?.plan, activeDay) || t('optionalDay.autoMessage')}
                </p>
                <p className="mt-1 text-xs text-texto2">{t('workout.optionalDay.note')}</p>
              </div>
            )}
            {/* Día completo sin PSE cargado — segunda puerta al modal.
              El automático se dispara UNA sola vez por día (pseTriggeredRef):
              si el alumno lo cierra sin querer, este chip es la vuelta.
              Deliberadamente informativo, no una alerta: el día ya está
              verde, esto es un dato que falta, no un entrenamiento incompleto. */}
            {pendingPSEDays.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {pendingPSEDays.map((id) => (
                  <button
                    key={id}
                    onClick={() => setShowPSEForDay(id)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 transition"
                  >
                    <Activity size={12} className="flex-shrink-0" />
                    {t('workout.logEffortForDay', { day: dayShortLabel(id) })}
                  </button>
                ))}
              </div>
            )}

            {/* Wellbeing diario — siempre visible como módulo. v34: también en
              modo coach. La card es de solo lectura si el registro lo cargó el
              alumno (dato subjetivo); editable si no existe o lo cargó el coach.
              La RPC save_wellbeing_log es el backstop real de esa regla. */}
            <WellbeingCard
              wellbeing={wellbeing}
              isToday={isToday}
              coachMode={coachMode}
              onOpen={() => setShowWellbeing(true)}
            />

            {/* Actividades extra del día (fútbol, yoga, etc.) — visible
              también en días de descanso, no depende de la sesión.
              En modo coach carga con source='coach' (patrón existente). */}
            <DayActivitiesCard
              studentId={studentId}
              userId={profile.id}
              date={selectedDate}
              source={coachMode ? 'coach' : 'student'}
              canEdit={true}
            />

            {/* Aviso pasivo: aparece la primera vez que el alumno guarda datos
              sin haber cargado el wellbeing. Se auto-cierra a los ~6s y
              nunca bloquea la pantalla. */}
            {showWellbeingStartAviso && !wellbeing && (
              <div className="bg-amber-50 border-2 border-amber-200 rounded-xl p-3 flex items-start gap-2">
                <AlertTriangle size={18} className="text-amber-500 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-amber-800 flex-1 leading-relaxed">
                  <strong>{t('workout.wellbeingReminderTitle')}</strong>{' '}
                  {t('workout.wellbeingReminderBody')}
                </p>
              </div>
            )}

            {/* Aviso de error al guardar — UI extraída a SaveErrorBanner (21/05).
              Diferencia entre errores recuperables (auto-close 6s) y persistentes
              (requieren "Entendido") manejada por el hook + componente. */}
            <SaveErrorBanner banner={saveErrorAviso} onDismiss={dismissSaveError} />

            {/* Activación */}
            {activationBlocks.length > 0 && (
              <div>
                <h2 className="eyebrow mb-2 px-1">{sectionLabel('activation')}</h2>
                <div className="space-y-2">
                  {activationBlocks.map((block) => (
                    <BlockRenderer
                      // La tarjeta toma los valores sugeridos al montarse: otra semana, otra tarjeta
                      key={`${block.id}-${planWeek}`}
                      block={block}
                      strengthIndexInSection={activationStrengthMap[block.id] ?? 0}
                      logs={logs}
                      blockLog={blockLogs[block.id]}
                      saveLog={saveLog}
                      deleteLog={deleteLog}
                      saveBlockLog={saveBlockLog}
                      deleteBlockLog={deleteBlockLog}
                      lastLogByExercise={lastLogByExercise}
                      lastBlockLogByBlock={lastBlockLogByBlock}
                      previewNoteByExercise={previewNoteByExercise}
                      noteCountByExercise={noteCountByExercise}
                      onOpenChat={openChatDrawer}
                      studentId={studentId || null}
                      loggedDate={selectedDate}
                      prescriptionByEx={prescriptionByEx}
                      oneRmMap={oneRmMap}
                      coachMode={coachMode}
                      bestRefByExercise={bestRefByExercise}
                      nextBlockId={nextBlockIdOf[block.id] || null}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Día activo */}
            {(blocksBySection[activeDay] || []).length > 0 && (
              <div>
                <h2 className="eyebrow mb-2 px-1">{sectionLabel(activeDay) || t('workout.day')}</h2>
                {dayNotes.length > 0 && (
                  <div className="mb-2 rounded-recuadro bg-durazno-50 border border-durazno-200 px-3 py-2.5">
                    <p className="text-[11px] font-bold text-primary-700 mb-0.5">
                      {coachMode ? t('workout.dayNoteCoachMode') : t('workout.dayNote')}
                    </p>
                    <p className="text-sm text-tinta whitespace-pre-wrap break-words">
                      {dayNotes[0].body}
                    </p>
                    {dayNotes.length > 1 && (
                      <p className="text-[11px] text-texto2 mt-1">
                        {t('workout.dayNoteMore', { count: dayNotes.length - 1 })}
                      </p>
                    )}
                  </div>
                )}
                <div className="space-y-2">
                  {(blocksBySection[activeDay] || []).map((block) => (
                    <BlockRenderer
                      // La tarjeta toma los valores sugeridos al montarse: otra semana, otra tarjeta
                      key={`${block.id}-${planWeek}`}
                      block={block}
                      strengthIndexInSection={activeDayStrengthMap[block.id] ?? 0}
                      logs={logs}
                      blockLog={blockLogs[block.id]}
                      saveLog={saveLog}
                      deleteLog={deleteLog}
                      saveBlockLog={saveBlockLog}
                      deleteBlockLog={deleteBlockLog}
                      lastLogByExercise={lastLogByExercise}
                      lastBlockLogByBlock={lastBlockLogByBlock}
                      previewNoteByExercise={previewNoteByExercise}
                      noteCountByExercise={noteCountByExercise}
                      onOpenChat={openChatDrawer}
                      studentId={studentId || null}
                      loggedDate={selectedDate}
                      prescriptionByEx={prescriptionByEx}
                      oneRmMap={oneRmMap}
                      coachMode={coachMode}
                      bestRefByExercise={bestRefByExercise}
                      nextBlockId={nextBlockIdOf[block.id] || null}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Banner de completado por día (dinámico) */}
            {activeDays.map((id) => {
              if (!dayDoneMap[id]) return null
              // 2026-08-27: verde = terminaste el día que estabas entrenando.
              // Antes exigía TODOS los días del plan completos en la misma
              // fecha (showAll), así que en un plan de 2+ días nunca salía.
              const isFinalBanner = isSessionBanner(id, activeDay)
              // v54: cerrado con una omisión → banner ámbar con el conteo.
              const isPartialDay = dayStateMap[id] === 'partial'
              // El conteo es del día del banner, que puede no ser el activo.
              const dayProgress = isPartialDay
                ? computeSessionProgress({ blocksBySection, activeDay: id, logs, blockLogs })
                : null
              return (
                <div
                  key={id}
                  className={`card text-center py-4 ${
                    isPartialDay
                      ? 'bg-amber-100 border-amber-200'
                      : isFinalBanner
                        ? 'bg-green-100 border-green-200'
                        : 'bg-durazno-50 border-durazno-200'
                  }`}
                >
                  <p className="text-tinta font-bold inline-flex items-center justify-center gap-2">
                    <CircleIcon
                      icon={isPartialDay ? CircleDashed : CalendarCheck}
                      segment={isPartialDay ? 'warn' : 'ok'}
                      size="sm"
                    />
                    {isPartialDay
                      ? t('workout.dayPartialBanner', {
                          day: dayShortLabel(id),
                          done: dayProgress.completedCount,
                          total: dayProgress.totalCount,
                        })
                      : t('workout.dayCompletedBanner', { day: dayShortLabel(id) })}
                  </p>
                  {isFinalBanner && weekComplete && (
                    <p className="text-tinta font-bold text-sm mt-1">{t('workout.weekComplete')}</p>
                  )}
                  {/* v83: el check-in semanal sale al cerrar el último día */}
                  <WeeklyCheckinCta
                    enabled={isFinalBanner && weekComplete && isToday && !coachMode}
                  />
                  {/* Aviso pasivo de wellbeing al cerrar el día (sin botón) */}
                  {isFinalBanner && isToday && !wellbeing && (
                    <p className="text-texto2 text-xs mt-1.5 inline-flex items-center justify-center gap-1.5">
                      <CircleIcon icon={Smile} segment="wellbeing" size="xs" />
                      {t('workout.wellbeingNotLoggedToday')}
                    </p>
                  )}
                  {borgPerDay[id] !== undefined ? (
                    <div className="flex items-center justify-center gap-2 mt-1">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-bold ${pseColor(borgPerDay[id])}`}
                      >
                        {t('workout.pseValue', { value: borgPerDay[id] })}
                      </span>
                      <button
                        onClick={() => setShowPSEForDay(id)}
                        className="text-primary-700 text-xs underline"
                      >
                        {t('workout.edit')}
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setShowPSEForDay(id)}
                      className="mt-2 bg-white border border-linea hover:bg-durazno-50 text-tinta text-sm font-medium px-4 py-1.5 rounded-xl transition"
                    >
                      {t('workout.logEffortForDay', { day: dayShortLabel(id) })}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </ExerciseChatContext.Provider>
  )
}
