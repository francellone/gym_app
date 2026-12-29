import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import {
  Columns3,
  Filter,
  Table as TableIcon,
  ChevronDown,
  ChevronUp,
  X,
  TrendingUp,
  TrendingDown,
  Equal,
  MessageCircle,
} from 'lucide-react'
import { CircleIcon } from '@/components/icons/SegmentIcon'
import {
  NoteThreadModal,
  NotePreviewText,
  noteAuthorLabel,
} from '@/features/notes/components/NoteThreadPreview'
import { format, parseISO } from 'date-fns'
import { SKIP_REASON_LABEL, SKIP_REASON_SHORT } from '@/features/workouts/completionRules'
import { optionalCountOf } from '@/features/plans/optionalDays'
import { exerciseForDate } from '@/features/plans/weekTargets'
import {
  parseReps,
  displayReps,
  getDynamicSections,
  readLogReps,
  readLogWeights,
  maxWeightOfLog,
  calculateLogVolume,
  getEffectiveWeightMode,
  getLoggingWeightMode,
  getEffectiveUnilateral,
} from '@/features/plans/helpers'
import { computeProgression, repsMaxOfLog } from '@/features/progress/progression'
import {
  planWindowsFromLogs,
  planStartMarks,
  realPlanWindows,
  hasMultiplePlans,
  markIndexes,
} from '../planWindows'
import {
  buildBlockRow,
  blockMetricOf,
  blockLogRounds,
  displayBlockLogMain,
  sortRowsInSection,
  rowMatchesType,
  ROW_TYPE_FILTERS,
} from '../blockRowsLogic'
import { blockTypeLabel, blockTypeIcon } from '@/features/plans/helpers'
import {
  alignSlots,
  groupSessionDates,
  rowSessionDates,
  slotLabel,
} from '@/features/students/sessionSlotsLogic'

// ─────────────────────────────────────────────────────────────
// Helpers locales: ahora delegan a planHelpers (que prioriza jsonb)
// ─────────────────────────────────────────────────────────────

function maxWeightOf(log) {
  return maxWeightOfLog(log)
}
function displayWeight(ex) {
  if (ex.suggested_weights) {
    const arr = parseReps(ex.suggested_weights).filter((w) => w !== '' && w != null)
    if (arr.length > 0) {
      const unique = [...new Set(arr)]
      return unique.length === 1 ? `${unique[0]}kg` : `${arr.join('/')}kg`
    }
  }
  if (ex.suggested_weight) {
    const raw = String(ex.suggested_weight)
    return /kg/i.test(raw) ? raw : `${raw}kg`
  }
  return '—'
}

function displayActualWeight(log) {
  if (!log) return '—'
  const weightMode = getLoggingWeightMode(
    getEffectiveWeightMode({
      log,
      planExercise: log.plan_exercise,
      exercise: log.plan_exercise?.exercise,
    })
  )
  if (weightMode === 'bodyweight') return 'BW'
  const arr = readLogWeights(log).filter((w) => w !== '' && w != null)
  if (arr.length === 0) return '—'
  const unique = [...new Set(arr.map(String))]
  return unique.length === 1 ? `${unique[0]}kg` : `${arr.join('/')}kg`
}

function displayActualReps(log) {
  if (!log) return '—'
  const arr = readLogReps(log).filter((r) => r !== '' && r != null)
  if (arr.length === 0) return '—'
  const unique = [...new Set(arr.map(String))]
  const base = unique.length === 1 ? unique[0] : arr.join('/')
  return log.unilateral ? `${base}×lado` : base
}

// Mini sparkline SVG para la columna Progreso
function Sparkline({ values, color = 'rgb(var(--c-ciruela-600))' }) {
  if (!values || values.length < 2) return null
  const w = 48,
    h = 18,
    pad = 2
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1
  const pts = values
    .map((v, i) => {
      const x = pad + (i / (values.length - 1)) * (w - 2 * pad)
      const y = h - pad - ((v - min) / range) * (h - 2 * pad)
      return `${x},${y}`
    })
    .join(' ')
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="inline-block opacity-80">
      <polyline
        points={pts}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// ─────────────────────────────────────────────────────────────
// Definición de columnas estáticas disponibles
// ─────────────────────────────────────────────────────────────
// Textos: coach.students.table.columns.<id> y coach.students.table.columnGroups.<id>
const COLUMN_DEFS = [
  { id: 'block', group: 'plan', defaultVisible: true },
  { id: 'plan_sets', group: 'plan', defaultVisible: false },
  { id: 'plan_reps', group: 'plan', defaultVisible: false },
  { id: 'plan_weight', group: 'plan', defaultVisible: true },
  { id: 'plan_pse', group: 'plan', defaultVisible: false },
  { id: 'last_date', group: 'last', defaultVisible: false },
  { id: 'last_sets', group: 'last', defaultVisible: false },
  { id: 'last_reps', group: 'last', defaultVisible: false },
  { id: 'last_weight', group: 'last', defaultVisible: false },
  { id: 'last_pse', group: 'last', defaultVisible: false },
  { id: 'last_notes', group: 'last', defaultVisible: false },
  { id: 'max_weight', group: 'progress', defaultVisible: true },
  { id: 'progress', group: 'progress', defaultVisible: true },
  { id: 'trend', group: 'progress', defaultVisible: true },
  { id: 'count', group: 'volume', defaultVisible: true },
  { id: 'volume', group: 'volume', defaultVisible: false },
  { id: 'avg_pse', group: 'volume', defaultVisible: false },
]

const COLUMN_GROUPS = [{ id: 'plan' }, { id: 'last' }, { id: 'progress' }, { id: 'volume' }]

const defaultVisibleCols = () =>
  new Set(COLUMN_DEFS.filter((c) => c.defaultVisible).map((c) => c.id))

// ─────────────────────────────────────────────────────────────
// Sesiones (columnas dinámicas por fecha real)
// ─────────────────────────────────────────────────────────────
// Los planes se llaman "PLAN 2. Andrea Martinez — Andrea Martinez": para el
// rótulo de la marca alcanza con la primera parte.
function shortPlanTitle(title = '') {
  const head = String(title).split('—')[0].trim()
  return head.length > 16 ? `${head.slice(0, 15)}…` : head || 'Plan'
}

// Textos: coach.students.table.rowModes.<id>.label / .hint
const ROW_MODES = [{ id: 'plan' }, { id: 'exercise' }]

const SESSIONS_COUNT_OPTIONS = [
  { value: 3, label: '3' },
  { value: 5, label: '5' },
  { value: 10, label: '10' },
  { value: 'all', labelKey: 'coach.students.table.sessionsAll' },
]

// Campos disponibles a mostrar dentro de cada celda de sesión
// Textos: coach.students.table.sessionFields.<id>
const SESSION_FIELDS = [
  { id: 'date' },
  { id: 'weight' },
  { id: 'sets_reps' },
  { id: 'pse' },
  { id: 'status' },
  { id: 'notes' },
]

const defaultSessionFields = () => new Set(['date', 'weight', 'pse'])

// 2026-11-25 — cómo dejó la tabla la coach (columnas, sesiones, filtros) se
// recuerda en el dispositivo. Antes volvía a los valores por defecto en
// cada visita. Es una comodidad: si el storage falla, la tabla arranca igual.
const PREFS_KEY = 'gym_app:progress_table:v1'
function readPrefs() {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY)
    const p = raw ? JSON.parse(raw) : null
    return p && typeof p === 'object' ? p : {}
  } catch {
    return {}
  }
}
function writePrefs(p) {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(p))
  } catch {
    /* sin storage: no se recuerda, nada más */
  }
}
const knownColIds = new Set(COLUMN_DEFS.map((c) => c.id))
const knownFieldIds = new Set(SESSION_FIELDS.map((f) => f.id))
const setFromPref = (arr, known, fallback) =>
  Array.isArray(arr) ? new Set(arr.filter((id) => known.has(id))) : fallback()

// ─────────────────────────────────────────────────────────────
// Componente principal
// Props: studentId, logs (ya filtrados por período en el padre)
//        exerciseTags, tagAssignments, selectedTag (filtro etiqueta)
// ─────────────────────────────────────────────────────────────
export default function StudentProgressTableView({
  studentId,
  logs,
  // v53 — workout_block_logs del período (aeróbico / circuito), con `block`
  // (plan_blocks) y `exercise` embebidos. Se intercalan como filas de bloque.
  blockLogs = [],
  // v54 — registros OMITIDOS del período (ejercicio y bloque). No entran en
  // ninguna métrica ni definen columnas: solo se muestran en la celda de un
  // día que sí fue sesión, con el motivo ("— Tiempo").
  skippedLogs = [],
  exerciseTags = [],
  tagAssignments = [],
  selectedTag = '',
}) {
  const { t, i18n } = useTranslation()
  const [planExercises, setPlanExercises] = useState([])
  const [planBlocks, setPlanBlocks] = useState([])
  const [plansInPeriod, setPlansInPeriod] = useState([])
  const [loadingPlan, setLoadingPlan] = useState(false)

  // Cómo se arma cada fila:
  //   'plan'     → un ejercicio de cada plan que se solape con el período
  //   'exercise' → un ejercicio del catálogo con todo su historial, cruzando planes
  const [prefs] = useState(readPrefs)
  const [rowMode, setRowMode] = useState(() => (prefs.rowMode === 'exercise' ? 'exercise' : 'plan'))

  // Visualización / filtros
  const [visibleCols, setVisibleCols] = useState(() =>
    setFromPref(prefs.visibleCols, knownColIds, defaultVisibleCols)
  )
  const [showColumnPicker, setShowColumnPicker] = useState(false)
  const [showOnlyWithLogs, setShowOnlyWithLogs] = useState(prefs.showOnlyWithLogs === true)
  const [groupBySection, setGroupBySection] = useState(prefs.groupBySection !== false)
  const [collapsedSections, setCollapsedSections] = useState(new Set())
  // v53 — Todos / Fuerza / Aeróbico / Circuito
  const [typeFilter, setTypeFilter] = useState(() =>
    ROW_TYPE_FILTERS.some((f) => f.id === prefs.typeFilter) ? prefs.typeFilter : 'all'
  )

  // Ejercicios + bloques juntos, para todo lo que es "por fecha" (columnas de
  // sesión, ventanas de plan): un día de solo aeróbico también es una sesión.
  const allLogs = useMemo(() => [...logs, ...blockLogs], [logs, blockLogs])

  // Sesiones dinámicas
  const [sessionsCount, setSessionsCount] = useState(() =>
    SESSIONS_COUNT_OPTIONS.some((o) => o.value === prefs.sessionsCount) ? prefs.sessionsCount : 3
  )
  const [sessionsCountTouched, setSessionsCountTouched] = useState(
    () => prefs.sessionsCount != null
  )
  const [sessionFields, setSessionFields] = useState(() =>
    setFromPref(prefs.sessionFields, knownFieldIds, defaultSessionFields)
  )

  useEffect(() => {
    writePrefs({
      rowMode,
      visibleCols: [...visibleCols],
      showOnlyWithLogs,
      groupBySection,
      typeFilter,
      sessionsCount: sessionsCountTouched ? sessionsCount : null,
      sessionFields: [...sessionFields],
    })
  }, [
    rowMode,
    visibleCols,
    showOnlyWithLogs,
    groupBySection,
    typeFilter,
    sessionsCount,
    sessionsCountTouched,
    sessionFields,
  ])

  // Scroll propio de la tabla: el encabezado y la fila del día quedan fijos.
  const [theadHeight, setTheadHeight] = useState(0)
  const theadObserver = useRef(null)
  const theadRef = useCallback((node) => {
    theadObserver.current?.disconnect()
    theadObserver.current = null
    if (!node) return
    setTheadHeight(node.offsetHeight)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setTheadHeight(node.offsetHeight))
    ro.observe(node)
    theadObserver.current = ro
  }, [])
  const [showFieldsPicker, setShowFieldsPicker] = useState(false)

  // Modal de notas
  const [activeNote, setActiveNote] = useState(null) // { key, log }

  // ── Planes que tocó el alumno en el período ────────────────
  // Los registros ya vienen filtrados por fecha desde el padre, así que de
  // ellos sale qué planes hay que traer. Antes esto pedía solo la asignación
  // activa y el plan anterior no tenía dónde pintarse: los registros viejos
  // llegaban y se descartaban en silencio.
  const planIdsInLogs = useMemo(() => {
    const set = new Set()
    for (const l of allLogs) if (l.plan_id) set.add(l.plan_id)
    return [...set].sort()
  }, [allLogs])
  const planIdsKey = planIdsInLogs.join(',')

  useEffect(() => {
    let cancelled = false
    async function loadPlanData() {
      setLoadingPlan(true)
      try {
        const { data: assigns, error: assignErr } = await supabase
          .from('plan_assignments')
          .select('plan_id, active, start_date, plan:plans!plan_id(duration_weeks)')
          .eq('student_id', studentId)
        if (assignErr) throw assignErr
        const activeIds = new Set((assigns || []).filter((a) => a.active).map((a) => a.plan_id))
        // El plan vigente entra aunque todavía no tenga registros, para que se
        // vea lo prescrito; los planes anteriores entran por sus registros.
        const planIds = [...new Set([...planIdsInLogs, ...activeIds])].filter(Boolean)
        if (cancelled) return

        if (planIds.length === 0) {
          setPlansInPeriod([])
          setPlanExercises([])
          setPlanBlocks([])
          return
        }

        // Se piden por id y no por la asignación: un plan cuya asignación se
        // borró igual tiene registros que hay que mostrar.
        const { data: planRows, error: planErr } = await supabase
          .from('plans')
          .select('id, title, sessions_per_week, has_activation, optional_days')
          .in('id', planIds)
        if (planErr) throw planErr
        if (cancelled) return
        setPlansInPeriod((planRows || []).map((p) => ({ ...p, active: activeIds.has(p.id) })))
        const { data: pex } = await supabase
          .from('plan_exercises')
          .select(
            `
            id, plan_id, section, block_label, order_index, block_id,
            suggested_sets, suggested_reps, suggested_weight, suggested_weights,
            suggested_pse, week_targets, rest_time, extra_notes,
            weight_mode, unilateral,
            exercise:exercises!exercise_id(id, name, muscle_group, default_weight_mode, default_unilateral)
          `
          )
          .in('plan_id', planIds)
          .order('order_index', { ascending: true })
        if (cancelled) return
        // El plan vigente muestra lo indicado para esta semana; los anteriores,
        // lo de la semana 1.
        const activeByPlan = new Map(
          (assigns || []).filter((a) => a.active).map((a) => [a.plan_id, a])
        )
        const today = format(new Date(), 'yyyy-MM-dd')
        setPlanExercises(
          (pex || []).map((ex) => {
            const a = activeByPlan.get(ex.plan_id)
            return a
              ? exerciseForDate(ex, {
                  startDate: a.start_date,
                  durationWeeks: a.plan?.duration_weeks,
                  date: today,
                })
              : ex
          })
        )

        // v53 — los bloques del plan: los de fuerza dan el orden de sus
        // ejercicios dentro de la sección; los aeróbicos y circuitos son
        // filas propias (aunque todavía no tengan registros, para ver lo
        // prescripto, igual que los ejercicios).
        const { data: pbs, error: pbErr } = await supabase
          .from('plan_blocks')
          .select(
            `
            id, plan_id, section, block_type, order_index, title,
            aerobic_format, aerobic_total_minutes, aerobic_zone, aerobic_intensity,
            aerobic_work_seconds, aerobic_rest_seconds, aerobic_rounds,
            circuit_type, circuit_total_minutes, circuit_rounds, circuit_intensity,
            circuit_work_seconds, circuit_rest_seconds,
            circuit_round_rest_seconds, circuit_round_rest_unit
          `
          )
          .in('plan_id', planIds)
          .order('order_index', { ascending: true })
        if (pbErr) throw pbErr
        if (cancelled) return
        setPlanBlocks(pbs || [])
      } catch (err) {
        console.error('[StudentProgressTableView]', err)
        if (!cancelled) {
          setPlansInPeriod([])
          setPlanExercises([])
          setPlanBlocks([])
        }
      } finally {
        if (!cancelled) setLoadingPlan(false)
      }
    }
    loadPlanData()
    return () => {
      cancelled = true
    }
    // planIdsKey y no planIdsInLogs: el array se recrea en cada render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId, planIdsKey])

  // ── Índices de logs ────────────────────────────────────────

  // pex_id → pex (para lookup de block_label)
  const pexById = useMemo(() => {
    const map = new Map()
    for (const pex of planExercises) map.set(pex.id, pex)
    return map
  }, [planExercises])

  // v53 — plan_block_id → plan_block
  const blockById = useMemo(() => {
    const map = new Map()
    for (const b of planBlocks) map.set(b.id, b)
    return map
  }, [planBlocks])

  // v53 — nombre del ejercicio de cada bloque aeróbico (0 o 1 por bloque)
  const exerciseNameByBlock = useMemo(() => {
    const map = new Map()
    for (const pex of planExercises) {
      if (!pex.block_id || map.has(pex.block_id)) continue
      if (pex.exercise?.name)
        map.set(pex.block_id, { id: pex.exercise.id, name: pex.exercise.name })
    }
    return map
  }, [planExercises])

  // v53 — plan_block_id → block logs[]  y  plan_block_id → date → log
  const blockLogsByBlock = useMemo(() => {
    const map = new Map()
    for (const bl of blockLogs) {
      if (!bl.plan_block_id) continue
      if (!map.has(bl.plan_block_id)) map.set(bl.plan_block_id, [])
      map.get(bl.plan_block_id).push(bl)
    }
    return map
  }, [blockLogs])
  const blockLogsByBlockAndDate = useMemo(() => {
    const map = new Map()
    for (const bl of blockLogs) {
      if (!bl.plan_block_id || !bl.logged_date) continue
      if (!map.has(bl.plan_block_id)) map.set(bl.plan_block_id, new Map())
      map.get(bl.plan_block_id).set(bl.logged_date, bl)
    }
    return map
  }, [blockLogs])
  // exercise_id → date → block log (modo por ejercicio; solo aeróbicos, que
  // saben su ejercicio)
  const blockLogsByExerciseAndDate = useMemo(() => {
    const map = new Map()
    for (const bl of blockLogs) {
      if (!bl.exercise_id || !bl.logged_date) continue
      if (!map.has(bl.exercise_id)) map.set(bl.exercise_id, new Map())
      map.get(bl.exercise_id).set(bl.logged_date, bl)
    }
    return map
  }, [blockLogs])

  // plan_exercise_id → logs[] ordenados por fecha asc
  const logsByPlanExercise = useMemo(() => {
    const map = new Map()
    for (const log of logs) {
      const pid = log.plan_exercise_id
      if (!pid) continue
      if (!map.has(pid)) map.set(pid, [])
      map.get(pid).push(log)
    }
    for (const arr of map.values())
      arr.sort((a, b) => (a.logged_date || '').localeCompare(b.logged_date || ''))
    return map
  }, [logs])

  // plan_exercise_id → date → log  (lookup rápido por fecha)
  const logsByExAndDate = useMemo(() => {
    const map = new Map()
    for (const log of logs) {
      if (!log.plan_exercise_id || !log.logged_date) continue
      if (!map.has(log.plan_exercise_id)) map.set(log.plan_exercise_id, new Map())
      map.get(log.plan_exercise_id).set(log.logged_date, log)
    }
    return map
  }, [logs])

  // exercise_id → date → log  (fallback)
  const logsByExerciseAndDate = useMemo(() => {
    const map = new Map()
    for (const log of logs) {
      const exId = log.exercise_id || log.plan_exercise?.exercise?.id
      if (!exId || !log.logged_date) continue
      if (!map.has(exId)) map.set(exId, new Map())
      // Mismo criterio que el índice por plan_exercise: gana el último. Si un
      // ejercicio se registró dos veces el mismo día (dos secciones, o dos
      // planes en la misma fecha) la celda avisa con "·N".
      map.get(exId).set(log.logged_date, log)
    }
    return map
  }, [logs])

  // Cuántos registros hay del mismo ejercicio en un mismo día (modo por
  // ejercicio): la celda muestra uno, pero las métricas cuentan todos.
  const logCountByExerciseAndDate = useMemo(() => {
    const map = new Map()
    for (const log of logs) {
      const exId = log.exercise_id || log.plan_exercise?.exercise?.id
      if (!exId || !log.logged_date) continue
      const key = `${exId}|${log.logged_date}`
      map.set(key, (map.get(key) || 0) + 1)
    }
    return map
  }, [logs])

  // v54 — omitidos: por plan_exercise / ejercicio / bloque → fecha → log
  const skippedIndex = useMemo(() => {
    const byPex = new Map()
    const byEx = new Map()
    const byBlock = new Map()
    const put = (map, key, date, log) => {
      if (!key || !date) return
      if (!map.has(key)) map.set(key, new Map())
      map.get(key).set(date, log)
    }
    for (const l of skippedLogs) {
      if (l.plan_block_id && !l.plan_exercise_id) {
        put(byBlock, l.plan_block_id, l.logged_date, l)
        put(byEx, l.exercise_id, l.logged_date, l)
        continue
      }
      put(byPex, l.plan_exercise_id, l.logged_date, l)
      put(byEx, l.exercise_id || l.plan_exercise?.exercise?.id, l.logged_date, l)
    }
    return { byPex, byEx, byBlock }
  }, [skippedLogs])

  // ── Fecha real de cada sesión → block_label para el header ─
  const sessionDateInfo = useMemo(() => {
    // Para cada fecha, tomamos el primer block_label disponible entre todos los logs
    const dateToBlock = new Map()
    for (const log of logs) {
      if (!log.logged_date || dateToBlock.has(log.logged_date)) continue
      const pex = pexById.get(log.plan_exercise_id)
      if (pex?.block_label) dateToBlock.set(log.logged_date, pex.block_label)
    }
    return dateToBlock
  }, [logs, pexById])

  // ── Ventanas de plan dentro del período (para agrupar y para el corte) ──
  const planWindows = useMemo(() => planWindowsFromLogs(allLogs), [allLogs])
  const multiPlan = useMemo(() => hasMultiplePlans(planWindows), [planWindows])
  const startMarks = useMemo(() => planStartMarks(planWindows), [planWindows])
  const windowByPlan = useMemo(() => {
    const m = new Map()
    for (const w of planWindows) m.set(w.planId, w)
    return m
  }, [planWindows])

  // ── Fechas de sesión únicas, ordenadas asc, limitadas a N ──
  const allSessionDates = useMemo(() => {
    const dates = new Set(allLogs.map((l) => l.logged_date).filter(Boolean))
    const sorted = [...dates].sort() // ascendente: más viejo primero → izquierda
    // Con varios planes en el período, mostrar solo las últimas 3 sesiones
    // esconde el cambio de plan (y buena parte del plan anterior): salvo que
    // la coach elija otra cosa, se muestran todas.
    const effective = !sessionsCountTouched && multiPlan ? 'all' : sessionsCount
    if (effective === 'all') return sorted
    return sorted.slice(-Number(effective)) // N más recientes
  }, [allLogs, sessionsCount, sessionsCountTouched, multiPlan])

  // ── Filas: una por plan_exercise ───────────────────────────
  const activePlanIds = useMemo(
    () => new Set(plansInPeriod.filter((p) => p.active).map((p) => p.id)),
    [plansInPeriod]
  )

  // Métricas de una fila. La usan los dos modos: por plan recibe los registros
  // de ese ejercicio del plan, por ejercicio recibe todo su historial del período.
  const buildRow = useCallback(
    (pex, exLogs, overrides = {}) => {
      const exerciseId = pex.exercise?.id
      // v53 — bloque de fuerza al que pertenece: da el orden dentro de la
      // sección y el tipo para el filtro.
      const ownBlock = pex.block_id ? blockById.get(pex.block_id) : null

      const lastLog = exLogs.length > 0 ? exLogs[exLogs.length - 1] : null
      const prevLog = exLogs.length > 1 ? exLogs[exLogs.length - 2] : null

      const maxWeight = exLogs.reduce((mx, l) => Math.max(mx, maxWeightOf(l)), 0)
      const lastWeightNum = lastLog ? maxWeightOf(lastLog) : 0
      const prevWeightNum = prevLog ? maxWeightOf(prevLog) : 0
      let trend = '—'
      if (lastLog && prevLog && prevWeightNum > 0) {
        if (lastWeightNum > prevWeightNum) trend = '↑'
        else if (lastWeightNum < prevWeightNum) trend = '↓'
        else trend = '='
      } else if (lastLog && !prevLog) {
        trend = '·'
      }

      // Volumen total — usa calculateLogVolume si tenemos el modo efectivo;
      // si no, cae al cálculo legacy series×reps×peso.
      let volume = 0
      for (const l of exLogs) {
        // El log puede no tener plan_exercise embebido (los logs del padre
        // suelen venir con menos joins). Heredamos del pex actual de la fila.
        const planEx = l.plan_exercise || pex
        const weightMode = getLoggingWeightMode(
          getEffectiveWeightMode({
            log: l,
            planExercise: planEx,
            exercise: planEx?.exercise || pex.exercise,
          })
        )
        const unilateral = getEffectiveUnilateral({
          log: l,
          planExercise: planEx,
          exercise: planEx?.exercise || pex.exercise,
        })
        // Bodyweight con peso corporal lo dejamos fuera de esta tabla
        // (la tabla no recibe weight_kg del alumno; el detalle BW va al
        // gráfico de volumen). Usamos null como body para que devuelva
        // null en BW y lo omitamos.
        const v = calculateLogVolume(l, null, { weightMode, unilateral })
        if (v !== null && v > 0) volume += v
      }

      // PSE promedio
      const pseVals = exLogs.map((l) => l.perceived_difficulty).filter((v) => v != null)
      const avgPse =
        pseVals.length > 0
          ? Math.round((pseVals.reduce((a, b) => a + b, 0) / pseVals.length) * 10) / 10
          : null

      // Progreso %: misma definición que el gráfico (promedio de la primera
      // semana vs la última — ver features/progress/progression.js). Antes era
      // primer log vs último log, frágil a un día atípico en las puntas y
      // dependiente del filtro de período. Peso si hay datos de peso; si no,
      // reps (ejercicios de peso corporal).
      const weightValues = exLogs.map((l) => maxWeightOf(l)).filter((w) => w > 0)
      const weightPts = exLogs
        .map((l) => ({ date: l.logged_date, value: maxWeightOf(l) }))
        .filter((pt) => pt.value > 0)
      let progressPct = null
      let progressColor = 'text-gray-400'
      let progressMetric = 'Peso'

      let prog = computeProgression(weightPts)
      if (!prog) {
        prog = computeProgression(
          exLogs.map((l) => ({ date: l.logged_date, value: repsMaxOfLog(l) }))
        )
        if (prog) progressMetric = 'Reps'
      }
      if (prog) {
        progressPct = prog.pct
        progressColor =
          prog.pct > 0 ? 'text-green-600' : prog.pct < 0 ? 'text-red-500' : 'text-gray-500'
      }

      const sparklineValues =
        weightValues.length >= 2 ? weightValues : exLogs.map(repsMaxOfLog).filter((r) => r > 0)

      const recentLogs = [...exLogs].reverse() // más reciente primero

      return {
        kind: 'exercise',
        blockType: ownBlock?.block_type || 'strength',
        blockOrder: ownBlock?.order_index ?? -1,
        id: pex.id,
        exerciseId,
        planId: pex.plan_id,
        section: pex.section,
        block_label: pex.block_label || '',
        exerciseName: pex.exercise?.name || t('coach.students.table.noExercise'),
        muscleGroup: pex.exercise?.muscle_group || '',
        suggested_sets: pex.suggested_sets,
        suggested_reps: pex.suggested_reps,
        suggested_weightStr: displayWeight(pex),
        suggested_pse: pex.suggested_pse,
        recentLogs,
        sparklineValues,
        maxWeight: maxWeight > 0 ? maxWeight : null,
        trend,
        count: exLogs.length,
        volume: Math.round(volume),
        avgPse,
        progressPct,
        progressColor,
        progressMetric,
        hasLogs: exLogs.length > 0,
        ...overrides,
      }
    },
    [blockById, t]
  )

  // Modo "por plan": una fila por ejercicio de cada plan del período.
  // Solo los registros de ESE ejercicio de ESE plan. Antes, si el ejercicio del
  // plan vigente no tenía registros, la fila se rellenaba con los del mismo
  // ejercicio de otro plan sin avisar (y desaparecían apenas había uno propio).
  const rows = useMemo(() => {
    // El ejercicio de un bloque aeróbico (bici, cinta) nunca registra en
    // workout_logs: su dato vive en el block log y ya sale en la fila del
    // bloque, con su nombre. Como fila propia era ruido (siempre vacía).
    const exRows = planExercises
      .filter((pex) => blockById.get(pex.block_id)?.block_type !== 'aerobic')
      .map((pex) => buildRow(pex, logsByPlanExercise.get(pex.id) || []))
    // v53 — una fila por bloque aeróbico / circuito del plan, en su sección.
    const blkRows = planBlocks
      .filter((b) => b.block_type && b.block_type !== 'strength')
      .map((b) => {
        const ex = exerciseNameByBlock.get(b.id)
        return buildBlockRow(
          { ...b, exerciseId: ex?.id || null, exerciseName: ex?.name || null },
          blockLogsByBlock.get(b.id) || [],
          {},
          t
        )
      })
    // Registros de bloques que ya no están en el plan (bloque borrado): la
    // fila sale de la foto que guarda el registro (v45), para no perderlos.
    const known = new Set(planBlocks.map((b) => b.id))
    const orphanBlocks = new Map()
    for (const bl of blockLogs) {
      if (bl.plan_block_id && known.has(bl.plan_block_id)) continue
      const key = bl.plan_block_id || `sin-bloque-${bl.block_type}-${bl.plan_id}`
      if (!orphanBlocks.has(key)) {
        orphanBlocks.set(key, {
          id: key,
          plan_id: bl.plan_id,
          section: bl.section,
          block_type: bl.block_type,
          order_index: 9999,
          title: bl.block_title
            ? `${bl.block_title} (${t('coach.students.table.blockDeleted')})`
            : null,
          exerciseName: bl.exercise?.name || null,
          exerciseId: bl.exercise_id || null,
          logs: [],
        })
      }
      orphanBlocks.get(key).logs.push(bl)
    }
    const orphanRows = [...orphanBlocks.values()].map((b) => buildBlockRow(b, b.logs, {}, t))
    return [...exRows, ...blkRows, ...orphanRows]
  }, [
    planExercises,
    planBlocks,
    blockLogs,
    blockById,
    logsByPlanExercise,
    blockLogsByBlock,
    exerciseNameByBlock,
    buildRow,
    t,
  ])

  // Modo "por ejercicio": una fila por ejercicio del catálogo, con todo su
  // historial del período aunque venga de planes distintos. Se apoya en
  // workout_logs.exercise_id (v41), que sobrevive al borrado del plan.
  const exerciseRows = useMemo(() => {
    const byExercise = new Map()
    for (const log of logs) {
      const exId = log.exercise_id || log.plan_exercise?.exercise?.id
      if (!exId) continue
      if (!byExercise.has(exId)) byExercise.set(exId, [])
      byExercise.get(exId).push(log)
    }

    // Prescripción de referencia: la del plan vigente si el ejercicio sigue ahí;
    // si no, la del plan más reciente en el que estuvo. El orden sale de las
    // ventanas de plan (fecha real de entrenamiento), no del orden en que la
    // base devolvió los plan_exercises.
    const rank = new Map(planWindows.map((w, i) => [w.planId, i]))
    const rankOf = (planId) =>
      activePlanIds.has(planId) ? Number.MAX_SAFE_INTEGER : (rank.get(planId) ?? -1)
    const pexByExercise = new Map()
    for (const pex of planExercises) {
      const exId = pex.exercise?.id
      if (!exId) continue
      const prev = pexByExercise.get(exId)
      if (!prev || rankOf(pex.plan_id) > rankOf(prev.plan_id)) pexByExercise.set(exId, pex)
    }

    const out = []
    for (const [exId, exLogs] of byExercise) {
      const sorted = [...exLogs].sort((a, b) =>
        (a.logged_date || '').localeCompare(b.logged_date || '')
      )
      const pex = pexByExercise.get(exId)
      const planIds = [...new Set(sorted.map((l) => l.plan_id).filter(Boolean))]
      const name =
        sorted.find((l) => l.exercise?.name)?.exercise?.name ||
        pex?.exercise?.name ||
        sorted.find((l) => l.plan_exercise?.exercise?.name)?.plan_exercise?.exercise?.name ||
        t('coach.students.table.exerciseRemoved')
      const base = pex || {
        id: `ex-${exId}`,
        plan_id: null,
        section: null,
        block_label: '',
        exercise: { id: exId, name },
      }
      const inCurrentPlan = pex ? activePlanIds.has(pex.plan_id) : false
      out.push(
        buildRow(base, sorted, {
          id: `ex-${exId}`,
          exerciseId: exId,
          planId: null,
          section: null,
          exerciseName: name,
          planIds,
          inCurrentPlan,
          // De qué plan sale la prescripción que muestra la fila: si el
          // ejercicio pasó por varios, decirlo en vez de mostrar un número
          // suelto sin dueño.
          prescriptionPlanId: pex?.plan_id || null,
          prescriptionIsCurrent: inCurrentPlan,
        })
      )
    }
    // v53 — aeróbicos por ejercicio (bici, cinta...), cruzando planes. Los
    // circuitos no tienen un ejercicio, así que no entran en este modo.
    const blocksByExercise = new Map()
    for (const bl of blockLogs) {
      if (!bl.exercise_id) continue
      if (!blocksByExercise.has(bl.exercise_id)) blocksByExercise.set(bl.exercise_id, [])
      blocksByExercise.get(bl.exercise_id).push(bl)
    }
    for (const [exId, bls] of blocksByExercise) {
      const sorted = [...bls].sort((a, b) =>
        (a.logged_date || '').localeCompare(b.logged_date || '')
      )
      const last = sorted[sorted.length - 1]
      const ref = last.block || {
        id: `ex-${exId}`,
        plan_id: last.plan_id,
        block_type: last.block_type || 'aerobic',
        title: last.block_title || null,
      }
      const planIds = [...new Set(sorted.map((l) => l.plan_id).filter(Boolean))]
      const name =
        sorted.find((l) => l.exercise?.name)?.exercise?.name || t('coach.students.logs.exercise')
      out.push(
        buildBlockRow(
          { ...ref, exerciseId: exId, exerciseName: name, title: null },
          sorted,
          {
            id: `exblk-${exId}`,
            exerciseId: exId,
            planId: null,
            section: null,
            planIds,
            inCurrentPlan: ref.plan_id ? activePlanIds.has(ref.plan_id) : false,
            prescriptionPlanId: ref.plan_id || null,
            prescriptionIsCurrent: ref.plan_id ? activePlanIds.has(ref.plan_id) : false,
          },
          t
        )
      )
    }
    return out.sort((a, b) => a.exerciseName.localeCompare(b.exerciseName, 'es'))
  }, [logs, blockLogs, planExercises, activePlanIds, planWindows, buildRow, t])

  // Si los ejercicios del plan fueron borrados pero los registros conservan su
  // ejercicio (v41), la vista por plan no tiene nada que mostrar: se usa la
  // otra en lugar de dejar la tabla vacía.
  const planViewUnavailable = planExercises.length === 0 && exerciseRows.length > 0
  const effectiveRowMode = planViewUnavailable ? 'exercise' : rowMode

  // ── Filtro "solo con logs" + filtro por etiqueta ──────────
  const filteredRows = useMemo(() => {
    let result = effectiveRowMode === 'exercise' ? exerciseRows : rows
    if (showOnlyWithLogs) result = result.filter((r) => r.hasLogs)
    if (typeFilter !== 'all') result = result.filter((r) => rowMatchesType(r, typeFilter))
    if (selectedTag) {
      result = result.filter(
        (r) =>
          r.exerciseId &&
          tagAssignments.some((ta) => ta.exercise_id === r.exerciseId && ta.tag_id === selectedTag)
      )
    }
    return result
  }, [
    rows,
    exerciseRows,
    effectiveRowMode,
    showOnlyWithLogs,
    typeFilter,
    selectedTag,
    tagAssignments,
  ])

  // Planes ordenados como se leen: primero el más viejo del período, y el
  // vigente sin registros al final.
  const orderedPlans = useMemo(() => {
    const order = new Map(planWindows.map((w, i) => [w.planId, i]))
    return [...plansInPeriod].sort((a, b) => {
      const ia = order.has(a.id) ? order.get(a.id) : Number.MAX_SAFE_INTEGER
      const ib = order.has(b.id) ? order.get(b.id) : Number.MAX_SAFE_INTEGER
      if (ia !== ib) return ia - ib
      return (a.title || '').localeCompare(b.title || '', 'es')
    })
  }, [plansInPeriod, planWindows])

  // ── Agrupación por sección ─────────────────────────────────
  const groupedRows = useMemo(() => {
    if (!groupBySection || effectiveRowMode === 'exercise') return null
    const groups = []
    for (const plan of orderedPlans) {
      const sections = getDynamicSections(
        plan.sessions_per_week,
        plan.has_activation,
        optionalCountOf(plan)
      )
      const win = windowByPlan.get(plan.id)
      for (const s of sections) {
        const rowsInSection = sortRowsInSection(
          filteredRows.filter((r) => r.planId === plan.id && r.section === s.id)
        )
        if (rowsInSection.length === 0) continue
        groups.push({
          key: `${plan.id}:${s.id}`,
          planTitle: plan.title,
          planActive: plan.active,
          planFrom: win?.from || null,
          planTo: win?.to || null,
          sectionLabel:
            (s.optional ? '⭐ ' : '') + t(`workout.sections.${s.id}`, { defaultValue: s.label }),
          rows: rowsInSection,
        })
      }
    }
    const known = new Set()
    for (const g of groups) for (const r of g.rows) known.add(r.id)
    const orphans = filteredRows.filter((r) => !known.has(r.id))
    if (orphans.length > 0)
      groups.push({
        key: 'orphans',
        planTitle: '',
        sectionLabel: t('coach.students.table.otherSection'),
        rows: orphans,
      })
    return groups
  }, [filteredRows, orderedPlans, windowByPlan, groupBySection, effectiveRowMode, t])

  // 2026-11-25 — agrupada por día, cada grupo usa las fechas de ESE día
  // (ver sessionSlotsLogic). Sin agrupar, o por ejercicio, siguen las
  // fechas globales de la persona.
  const slotInfo = useMemo(() => {
    if (!groupedRows) return null
    const count = !sessionsCountTouched && multiPlan ? 'all' : sessionsCount
    const skippedDatesOf = (r) => {
      const m =
        r.kind === 'block' ? skippedIndex.byBlock.get(r.blockId) : skippedIndex.byPex.get(r.id)
      return m ? [...m.keys()] : []
    }
    const dates = groupedRows.map((g) =>
      groupSessionDates(
        g.rows.map((r) => rowSessionDates(r, skippedDatesOf(r))),
        count
      )
    )
    const { slotCount, padded } = alignSlots(dates)
    const byGroup = new Map(groupedRows.map((g, i) => [g.key, padded[i]]))
    return { slotCount, byGroup, allDates: new Set(dates.flat()) }
  }, [groupedRows, sessionsCount, sessionsCountTouched, multiPlan, skippedIndex])

  const sessionColCount = slotInfo ? slotInfo.slotCount : allSessionDates.length

  const toggleCol = (colId) =>
    setVisibleCols((prev) => {
      const next = new Set(prev)
      if (next.has(colId)) next.delete(colId)
      else next.add(colId)
      return next
    })

  const toggleSection = (key) =>
    setCollapsedSections((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  // Columna donde arranca cada plan: ahí va la marca. Incluye el primero, así
  // en un período con un solo plan también se ve dónde empieza.
  const markCols = useMemo(
    () => markIndexes(allSessionDates, startMarks),
    [allSessionDates, startMarks]
  )
  const planTitleById = useMemo(() => {
    const m = new Map()
    for (const p of plansInPeriod) m.set(p.id, p.title)
    return m
  }, [plansInPeriod])
  // El borde separa dos planes; en la primera columna no hay nada que separar,
  // pero el rótulo va igual.
  const cutClass = (i) =>
    markCols.has(i) && i > 0 ? 'border-l-2 border-dashed border-amber-400' : ''

  // Un plan que arrancó antes de la primera columna visible no tiene marca: si
  // el recorte de sesiones se comió alguna, hay que avisarlo.
  // Por día no hay marcas de cambio de plan: cada grupo ya es de un solo plan.
  const marksHidden = useMemo(
    () => (slotInfo ? 0 : startMarks.length - markCols.size),
    [slotInfo, startMarks, markCols]
  )

  const isCol = (id) => visibleCols.has(id)
  const isField = (id) => sessionFields.has(id)

  // Lookup de log por fila + fecha
  // En modo por plan, cada celda muestra SOLO el registro de ese ejercicio de
  // ese plan. El cruce entre planes vive en el modo por ejercicio, donde la
  // fila lo dice.
  const getLogForDate = useCallback(
    (row, date) => {
      if (row.kind === 'block') {
        return effectiveRowMode === 'exercise'
          ? (blockLogsByExerciseAndDate.get(row.exerciseId)?.get(date) ?? null)
          : (blockLogsByBlockAndDate.get(row.blockId)?.get(date) ??
              // bloque borrado: los registros llegan sin fila en planBlocks
              row.recentLogs.find((l) => l.logged_date === date) ??
              null)
      }
      return effectiveRowMode === 'exercise'
        ? (logsByExerciseAndDate.get(row.exerciseId)?.get(date) ?? null)
        : (logsByExAndDate.get(row.id)?.get(date) ?? null)
    },
    [
      logsByExAndDate,
      logsByExerciseAndDate,
      blockLogsByBlockAndDate,
      blockLogsByExerciseAndDate,
      effectiveRowMode,
    ]
  )

  // v54 — omitido de esa fila en esa fecha (solo si no hay registro hecho)
  const getSkippedForDate = useCallback(
    (row, date) => {
      if (effectiveRowMode === 'exercise')
        return skippedIndex.byEx.get(row.exerciseId)?.get(date) ?? null
      if (row.kind === 'block') return skippedIndex.byBlock.get(row.blockId)?.get(date) ?? null
      return skippedIndex.byPex.get(row.id)?.get(date) ?? null
    },
    [skippedIndex, effectiveRowMode]
  )

  // ¿Hay algún omitido en las columnas visibles? (para la leyenda)
  const hasVisibleSkipped = useMemo(() => {
    const dates = slotInfo ? slotInfo.allDates : new Set(allSessionDates)
    return skippedLogs.some((l) => dates.has(l.logged_date))
  }, [skippedLogs, allSessionDates, slotInfo])

  // Abrir/cerrar modal de nota
  // 2026-10-04: se abre la conversación completa del registro.
  const handleNoteClick = (e, key, log) => {
    e.stopPropagation()
    setActiveNote((prev) => (prev?.key === key ? null : { key, log }))
  }

  // Estado comparando log actual con el anterior (ícono en círculo, identidad 2026-09-27)
  const getStatusEmoji = (log, prevLog, isBlock = false) => {
    if (!log || !prevLog) return null
    if (isBlock) {
      const c = blockMetricOf(log)
      const p = blockMetricOf(prevLog)
      if (!(c > 0 && p > 0)) return null
      if (c > p) return { icon: TrendingUp, segment: 'ok', label: 'up' }
      if (c < p) return { icon: TrendingDown, segment: 'bad', label: 'down' }
      return { icon: Equal, segment: 'messages', label: 'same' }
    }
    const curr = maxWeightOf(log)
    const prev = maxWeightOf(prevLog)
    if (curr > 0 && prev > 0) {
      if (curr > prev) return { icon: TrendingUp, segment: 'ok', label: 'up' }
      if (curr < prev) return { icon: TrendingDown, segment: 'bad', label: 'down' }
      return { icon: Equal, segment: 'messages', label: 'same' }
    }
    const repsMaxOfLog = (l) => {
      const arr = readLogReps(l)
        .map((r) => parseFloat(r))
        .filter((n) => !isNaN(n))
      return arr.length > 0 ? Math.max(...arr) : 0
    }
    const currR = repsMaxOfLog(log)
    const prevR = repsMaxOfLog(prevLog)
    if (currR > prevR) return { icon: TrendingUp, segment: 'ok', label: 'up' }
    if (currR < prevR) return { icon: TrendingDown, segment: 'bad', label: 'down' }
    return { icon: Equal, segment: 'messages', label: 'same' }
  }

  // ── Conteo de columnas (para colSpan) ─────────────────────
  const visibleColCount =
    1 /* ejercicio */ +
    (effectiveRowMode === 'exercise' ? 1 /* planes */ : 0) +
    COLUMN_DEFS.filter((c) => isCol(c.id) && !(effectiveRowMode === 'exercise' && c.id === 'block'))
      .length +
    sessionColCount

  // ── Header de la tabla ─────────────────────────────────────
  const renderHeader = () => (
    <tr className="text-[11px] uppercase tracking-wider text-gray-500 bg-gray-50">
      <th className="text-left font-semibold px-2 py-2 sticky left-0 bg-gray-50 z-10 min-w-[120px] sm:min-w-[140px] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.12)]">
        {t('coach.students.logs.exercise')}
      </th>
      {effectiveRowMode === 'exercise' && (
        <th className="text-left font-semibold px-2 py-2 min-w-[90px]">
          {t('coach.students.table.head.plans')}
        </th>
      )}
      {isCol('block') && effectiveRowMode !== 'exercise' && (
        <th className="text-left font-semibold px-2 py-2">
          {t('coach.students.table.columns.block')}
        </th>
      )}
      {isCol('plan_sets') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.table.head.sets')}
        </th>
      )}
      {isCol('plan_reps') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.table.head.reps')}
        </th>
      )}
      {isCol('plan_weight') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.table.head.planWeight')}
        </th>
      )}
      {isCol('plan_pse') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.table.head.planPse')}
        </th>
      )}
      {isCol('last_date') && (
        <th className="text-center font-semibold px-2 py-2">
          {t('coach.students.table.head.lastDate')}
        </th>
      )}
      {isCol('last_sets') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.table.head.lastSets')}
        </th>
      )}
      {isCol('last_reps') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.table.head.lastReps')}
        </th>
      )}
      {isCol('last_weight') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.table.head.lastWeight')}
        </th>
      )}
      {isCol('last_pse') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.table.head.lastPse')}
        </th>
      )}
      {isCol('last_notes') && (
        <th className="text-left font-semibold px-2 py-2 min-w-[140px]">
          {t('coach.students.table.head.lastNotes')}
        </th>
      )}

      {/* Por día: columnas por posición (la fecha va en cada celda) */}
      {slotInfo &&
        Array.from({ length: slotInfo.slotCount }, (_, i) => {
          const isLatest = i === slotInfo.slotCount - 1
          const lbl = slotLabel(i, slotInfo.slotCount)
          return (
            <th
              key={`slot-${i}`}
              className={`text-center font-semibold px-2 py-2 min-w-[82px] border-l border-gray-100 ${
                isLatest ? 'bg-primary-50 text-primary-700' : 'bg-gray-50'
              }`}
              title={t('coach.students.table.slots.title')}
            >
              {t(`coach.students.table.slots.${lbl.key}`, { n: lbl.n })}
            </th>
          )
        })}

      {/* Columnas dinámicas: una por fecha real de sesión */}
      {!slotInfo &&
        allSessionDates.map((date, i) => {
          const blockLabel = sessionDateInfo.get(date) || ''
          const isLatest = i === allSessionDates.length - 1
          return (
            <th
              key={`sh-${date}`}
              className={`text-center font-semibold px-2 py-2 min-w-[82px] border-l border-gray-100 ${
                isLatest ? 'bg-primary-50 text-primary-700' : ''
              } ${cutClass(i)}`}
              title={
                markCols.has(i)
                  ? t('coach.students.table.planStartsHere', {
                      plan:
                        planTitleById.get(markCols.get(i)) || t('coach.students.table.anotherPlan'),
                    })
                  : undefined
              }
            >
              <div className="flex flex-col items-center leading-none gap-[3px]">
                {markCols.has(i) && (
                  <span className="text-[8px] font-bold text-amber-600 tracking-wide">
                    ▸ {shortPlanTitle(planTitleById.get(markCols.get(i)))}
                  </span>
                )}
                <span>{format(parseISO(date), 'dd/MM')}</span>
                {blockLabel && (
                  <span
                    className={`text-[9px] font-normal tracking-wide ${isLatest ? 'text-primary-400' : 'text-gray-400'}`}
                  >
                    {blockLabel}
                  </span>
                )}
              </div>
            </th>
          )
        })}

      {isCol('max_weight') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.table.head.maxWeight')}
        </th>
      )}
      {isCol('progress') && (
        <th
          className="text-right font-semibold px-2 py-2 min-w-[96px]"
          title={t('coach.students.table.head.progressTitle')}
        >
          {t('coach.students.table.columns.progress')}
        </th>
      )}
      {isCol('trend') && (
        <th className="text-center font-semibold px-2 py-2">
          {t('coach.students.table.head.trend')}
        </th>
      )}
      {isCol('count') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.table.columns.count')}
        </th>
      )}
      {isCol('volume') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.table.head.volume')}
        </th>
      )}
      {isCol('avg_pse') && (
        <th className="text-right font-semibold px-2 py-2">
          {t('coach.students.progress.statAvgPse')}
        </th>
      )}
    </tr>
  )

  // Badge de PSE con color según nivel
  const pseBadge = (v) =>
    v == null ? null : v >= 8 ? (
      <span className="badge bg-red-100 text-red-700">{v}</span>
    ) : v >= 5 ? (
      <span className="badge bg-yellow-100 text-yellow-700">{v}</span>
    ) : (
      <span className="badge bg-green-100 text-green-700">{v}</span>
    )

  // v54 — celda de un ejercicio / bloque omitido ese día
  const renderSkippedCell = (log, highlight, extraClass = '') => {
    const bg = highlight ? 'bg-primary-50/40' : ''
    const short = SKIP_REASON_SHORT[log.skip_reason]
      ? t(`coach.students.table.skipShort.${log.skip_reason}`)
      : t('coach.students.table.skipShort.none')
    const long = SKIP_REASON_LABEL[log.skip_reason]
      ? t(`coach.students.table.skipLong.${log.skip_reason}`)
      : t('coach.students.table.skipLong.none')
    return (
      <td
        className={`px-2 py-2 text-center border-l border-gray-100 ${bg} ${extraClass}`}
        title={
          t('coach.students.table.skippedTitle', { reason: long }) +
          (log.skip_note ? ` · «${log.skip_note}»` : '')
        }
      >
        <span className="inline-block rounded-md bg-amber-100 text-amber-800 px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap">
          — {short}
        </span>
      </td>
    )
  }

  // Celda de sesión
  const renderSessionCell = (
    log,
    prevLog,
    highlight,
    noteKey,
    extraClass = '',
    sameDayCount = 0,
    isBlock = false
  ) => {
    const bg = highlight ? 'bg-primary-50/40' : ''
    if (!log) {
      return (
        <td
          className={`px-2 py-2 text-center text-gray-300 border-l border-gray-100 ${bg} ${extraClass}`}
        >
          —
        </td>
      )
    }
    const hasNotes = !!(log.notePreview || (log.notes && log.notes.trim()))
    // Ícono lleno = hay nota del otro (de la persona) para leer; tenue =
    // solo notas propias. Número = cuántas hay en la conversación.
    const notePv = log.notePreview || null
    const fromOther = notePv ? !notePv.mine : true
    const status = isField('status') ? getStatusEmoji(log, prevLog, isBlock) : null

    return (
      <td className={`px-2 py-2 text-center border-l border-gray-100 ${bg} ${extraClass}`}>
        <div className="flex flex-col items-center gap-0.5 leading-tight">
          {sameDayCount > 1 && (
            <span
              className="text-[9px] text-amber-600 font-semibold"
              title={t('coach.students.table.sameDayTitle', { count: sameDayCount })}
            >
              ·{sameDayCount}
            </span>
          )}
          {isField('date') && (
            <span className="text-[10px] text-gray-400">
              {log.logged_date ? format(parseISO(log.logged_date), 'dd/MM') : ''}
            </span>
          )}
          {/* v53 — en una fila de bloque, el lugar del peso lo ocupan los
              minutos y el de series×reps las rondas */}
          {isField('weight') && (
            <span className="text-sm font-semibold text-gray-900">
              {isBlock ? displayBlockLogMain(log, t) : displayActualWeight(log)}
            </span>
          )}
          {isField('sets_reps') && !isBlock && (
            <span className="text-[11px] text-gray-600">
              {log.actual_sets ?? '—'}×{displayActualReps(log)}
            </span>
          )}
          {isField('pse') &&
            (log.perceived_difficulty != null ? (
              pseBadge(log.perceived_difficulty)
            ) : (
              <span className="text-[10px] text-gray-300">{t('coach.students.table.pseNone')}</span>
            ))}
          {isField('status') && status && (
            <CircleIcon
              icon={status.icon}
              segment={status.segment}
              size="xs"
              title={t(`coach.students.table.status.${status.label}`)}
            />
          )}
          {isField('notes') &&
            (hasNotes ? (
              <button
                className={`inline-flex items-center gap-0.5 text-[13px] leading-none cursor-pointer transition-opacity ${
                  activeNote?.key === noteKey || fromOther
                    ? 'opacity-100'
                    : 'opacity-50 hover:opacity-100'
                }`}
                onClick={(e) => handleNoteClick(e, noteKey, log)}
                title={
                  notePv
                    ? `${noteAuthorLabel(notePv, t)}: ${notePv.body}`
                    : t('coach.students.table.seeNote')
                }
                aria-label={t('coach.students.table.seeNoteFull')}
              >
                <MessageCircle
                  size={14}
                  className={fromOther ? 'text-primary-600' : 'text-texto2'}
                />
                {notePv?.total > 1 && (
                  <span className="text-[9px] font-semibold text-primary-700">{notePv.total}</span>
                )}
              </button>
            ) : (
              <span className="text-[10px] text-gray-200">—</span>
            ))}
        </div>
      </td>
    )
  }

  const renderRow = (r, slotDates = null) => {
    // slotDates: fechas del día de la fila (con null de relleno) o, sin
    // agrupar, las fechas globales de la persona.
    const dates = slotDates || allSessionDates
    const cut = (i) => (slotDates ? '' : cutClass(i))
    const trendColor =
      r.trend === '↑'
        ? 'text-green-600'
        : r.trend === '↓'
          ? 'text-red-600'
          : r.trend === '='
            ? 'text-gray-500'
            : 'text-gray-400'

    const isBlock = r.kind === 'block'
    const last = r.recentLogs[0]

    return (
      <tr
        key={r.id}
        className={`border-t border-gray-100 text-sm hover:bg-gray-50 ${
          isBlock ? 'bg-sky-50/30' : ''
        }`}
      >
        {/* Ejercicio (sticky) */}
        <td
          className={`px-2 py-2 sticky left-0 z-[1] min-w-[120px] sm:min-w-[140px] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.12)] ${isBlock ? 'bg-sky-50' : 'bg-white'}`}
        >
          <div
            className="font-medium text-gray-900 break-words line-clamp-2 max-w-[130px] sm:max-w-[220px]"
            title={r.exerciseName}
          >
            {isBlock && (
              <span className="mr-1" aria-hidden>
                {blockTypeIcon(r.blockType)}
              </span>
            )}
            {r.exerciseName}
          </div>
          {r.muscleGroup && <div className="text-[10px] text-gray-400">{r.muscleGroup}</div>}
        </td>

        {/* En modo por ejercicio: en cuántos planes estuvo */}
        {effectiveRowMode === 'exercise' && (
          <td className="px-2 py-2">
            {r.planIds?.length > 1 ? (
              <span
                className="badge bg-amber-100 text-amber-700"
                title={t('coach.students.table.multiPlanTitle')}
              >
                {t('coach.students.table.plansCount', { count: r.planIds.length })}
              </span>
            ) : r.inCurrentPlan ? (
              <span className="badge bg-primary-100 text-primary-700">
                {t('coach.students.table.current')}
              </span>
            ) : (
              <span className="badge bg-gray-100 text-gray-500">
                {t('coach.students.table.previous')}
              </span>
            )}
          </td>
        )}

        {/* Columnas estáticas del plan */}
        {isCol('block') && effectiveRowMode !== 'exercise' && (
          <td className="px-2 py-2">
            {isBlock ? (
              <span
                className={`badge ${
                  r.blockType === 'aerobic'
                    ? 'bg-sky-100 text-sky-700'
                    : 'bg-orange-100 text-orange-700'
                }`}
              >
                {['strength', 'aerobic', 'circuit'].includes(r.blockType)
                  ? t(`workout.${r.blockType}`)
                  : blockTypeLabel(r.blockType)}
              </span>
            ) : r.block_label ? (
              <span className="badge bg-primary-100 text-primary-700">{r.block_label}</span>
            ) : (
              <span className="text-gray-300">—</span>
            )}
          </td>
        )}
        {isCol('plan_sets') && (
          <td
            className="px-2 py-2 text-right text-gray-700"
            title={isBlock ? t('coach.students.table.roundsTitle') : undefined}
          >
            {r.suggested_sets ?? '—'}
            {isBlock && r.suggested_sets != null && (
              <span className="text-[9px] text-gray-400 ml-0.5">
                {t('coach.students.table.roundsShort')}
              </span>
            )}
          </td>
        )}
        {isCol('plan_reps') && (
          <td className="px-2 py-2 text-right text-gray-700">
            {r.suggested_reps ? displayReps(r.suggested_reps) : '—'}
          </td>
        )}
        {isCol('plan_weight') && (
          <td className="px-2 py-2 text-right text-gray-700">
            {r.suggested_weightStr}
            {effectiveRowMode === 'exercise' &&
              r.planIds?.length > 1 &&
              r.suggested_weightStr !== '—' && (
                <span
                  className="text-[9px] text-amber-600 align-super ml-0.5"
                  title={
                    r.prescriptionIsCurrent
                      ? t('coach.students.table.prescriptionCurrent')
                      : t('coach.students.table.prescriptionLast')
                  }
                >
                  ●
                </span>
              )}
          </td>
        )}
        {isCol('plan_pse') && (
          <td
            className="px-2 py-2 text-right text-gray-700"
            title={isBlock ? t('coach.students.table.zoneTitle') : undefined}
          >
            {r.suggested_pse || '—'}
          </td>
        )}

        {/* Último registro */}
        {isCol('last_date') && (
          <td className="px-2 py-2 text-center text-gray-700">
            {r.recentLogs[0]?.logged_date ? (
              format(parseISO(r.recentLogs[0].logged_date), t('coach.students.formats.shortDate'))
            ) : (
              <span className="text-gray-300">—</span>
            )}
          </td>
        )}
        {isCol('last_sets') && (
          <td className="px-2 py-2 text-right text-gray-700">
            {isBlock
              ? (blockLogRounds(last) ?? <span className="text-gray-300">—</span>)
              : (last?.actual_sets ?? <span className="text-gray-300">—</span>)}
          </td>
        )}
        {isCol('last_reps') && (
          <td className="px-2 py-2 text-right text-gray-700">
            {last && !isBlock ? displayActualReps(last) : <span className="text-gray-300">—</span>}
          </td>
        )}
        {isCol('last_weight') && (
          <td className="px-2 py-2 text-right text-gray-700">
            {last ? (
              isBlock ? (
                displayBlockLogMain(last, t)
              ) : (
                displayActualWeight(last)
              )
            ) : (
              <span className="text-gray-300">—</span>
            )}
          </td>
        )}
        {isCol('last_pse') && (
          <td className="px-2 py-2 text-right">
            {r.recentLogs[0]?.perceived_difficulty != null ? (
              pseBadge(r.recentLogs[0].perceived_difficulty)
            ) : (
              <span className="text-gray-300">—</span>
            )}
          </td>
        )}
        {isCol('last_notes') && (
          <td className="px-2 py-2 text-left max-w-[200px]">
            {r.recentLogs[0]?.notes ? (
              <button
                className="text-left text-xs italic text-gray-600 hover:text-primary-600 transition-colors cursor-pointer w-full"
                onClick={(e) => handleNoteClick(e, `last-${r.id}`, r.recentLogs[0])}
              >
                <NotePreviewText
                  preview={r.recentLogs[0].notePreview}
                  fallback={r.recentLogs[0].notes}
                  className="line-clamp-2"
                />
              </button>
            ) : (
              <span className="text-gray-300 text-xs not-italic">—</span>
            )}
          </td>
        )}

        {/* Columnas dinámicas por fecha real */}
        {dates.map((date, i) => {
          const isLatest = i === dates.length - 1
          if (date == null) {
            return (
              <td
                key={`sc-${r.id}-pad-${i}`}
                className={`px-2 py-2 border-l border-gray-100 ${isLatest ? 'bg-primary-50/40' : ''}`}
              />
            )
          }
          const log = getLogForDate(r, date)
          // Log previo: la fecha anterior en la que este ejercicio fue entrenado
          const prevDate =
            i > 0
              ? dates
                  .slice(0, i)
                  .reverse()
                  .find((d) => d != null && getLogForDate(r, d) != null)
              : null
          const prevLog = prevDate ? getLogForDate(r, prevDate) : null
          const noteKey = `${r.id}-${date}`
          const skipped = log ? null : getSkippedForDate(r, date)
          if (skipped) {
            return (
              <Fragment key={`sc-${r.id}-${date}`}>
                {renderSkippedCell(skipped, isLatest, cut(i))}
              </Fragment>
            )
          }
          return (
            <Fragment key={`sc-${r.id}-${date}`}>
              {renderSessionCell(
                log,
                prevLog,
                isLatest,
                noteKey,
                cut(i),
                effectiveRowMode === 'exercise' && !isBlock
                  ? logCountByExerciseAndDate.get(`${r.exerciseId}|${date}`) || 0
                  : 0,
                isBlock
              )}
            </Fragment>
          )
        })}

        {/* Peso máx */}
        {isCol('max_weight') && (
          <td className="px-2 py-2 text-right text-primary-600 font-semibold">
            {isBlock ? (
              r.maxMinutes != null ? (
                `${r.maxMinutes} min`
              ) : (
                <span className="text-gray-300 font-normal">—</span>
              )
            ) : r.maxWeight != null ? (
              `${r.maxWeight}kg`
            ) : (
              <span className="text-gray-300 font-normal">—</span>
            )}
          </td>
        )}

        {/* Progreso % + sparkline */}
        {isCol('progress') && (
          <td className="px-2 py-2 text-right">
            {r.progressPct != null ? (
              <div className="flex flex-col items-end gap-0.5">
                <span className={`text-sm font-semibold ${r.progressColor}`}>
                  {r.progressPct > 0 ? '+' : ''}
                  {r.progressPct}%
                  <span className="text-[9px] font-normal text-gray-400 ml-0.5">
                    {t(`coach.students.table.metric.${r.progressMetric}`, {
                      defaultValue: r.progressMetric,
                    })}
                  </span>
                </span>
                <Sparkline
                  values={r.sparklineValues}
                  color={
                    r.progressPct > 0
                      ? 'rgb(var(--c-green-600))'
                      : r.progressPct < 0
                        ? 'rgb(var(--c-red-600))'
                        : 'rgb(var(--c-gray-400))'
                  }
                />
              </div>
            ) : (
              <span className="text-gray-300">—</span>
            )}
          </td>
        )}

        {isCol('trend') && (
          <td className={`px-2 py-2 text-center font-bold ${trendColor}`}>{r.trend}</td>
        )}
        {isCol('count') && <td className="px-2 py-2 text-right text-gray-700">{r.count}</td>}
        {isCol('volume') && (
          <td
            className="px-2 py-2 text-right text-gray-700"
            title={isBlock ? t('coach.students.table.totalMinutesTitle') : undefined}
          >
            {r.volume > 0
              ? `${r.volume.toLocaleString(i18n.language === 'en' ? 'en-US' : 'es-AR')}${isBlock ? ' min' : ''}`
              : '—'}
          </td>
        )}
        {isCol('avg_pse') && <td className="px-2 py-2 text-right">{pseBadge(r.avgPse) || '—'}</td>}
      </tr>
    )
  }

  // ── Loading / vacío ────────────────────────────────────────
  if (loadingPlan) {
    return (
      <div className="flex justify-center py-8">
        <div className="w-6 h-6 border-4 border-primary-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (planExercises.length === 0 && exerciseRows.length === 0 && rows.length === 0) {
    return (
      <div className="card text-center py-8 text-gray-400">
        <TableIcon className="w-8 h-8 mx-auto mb-2 opacity-50" />
        <p className="text-sm">
          {plansInPeriod.length === 0
            ? t('coach.students.table.emptyNoPlans')
            : t('coach.students.table.emptyNoExercises')}
        </p>
      </div>
    )
  }

  // ── Render ─────────────────────────────────────────────────
  return (
    <div className="space-y-3">
      {/* ── Conversación completa del registro ── */}
      {activeNote && (
        <NoteThreadModal
          thread={activeNote.log?.noteThread}
          fallback={activeNote.log?.notes}
          onClose={() => setActiveNote(null)}
        />
      )}

      {/* ── Cómo se arma cada fila ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 bg-gray-100 p-1 rounded-lg">
          {ROW_MODES.map((m) => (
            <button
              key={m.id}
              onClick={() => setRowMode(m.id)}
              disabled={planViewUnavailable && m.id === 'plan'}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-all ${
                effectiveRowMode === m.id
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-500 hover:text-gray-700'
              } ${planViewUnavailable && m.id === 'plan' ? 'opacity-40 cursor-not-allowed' : ''}`}
              title={
                planViewUnavailable && m.id === 'plan'
                  ? t('coach.students.table.planViewUnavailable')
                  : t(`coach.students.table.rowModes.${m.id}.hint`)
              }
            >
              {t(`coach.students.table.rowModes.${m.id}.label`)}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-gray-400">
          {effectiveRowMode === 'exercise'
            ? t('coach.students.table.rowModeExerciseHint')
            : t('coach.students.table.rowModePlanHint')}
        </span>
        {realPlanWindows(planWindows).length > 1 && (
          <span className="text-[11px] text-amber-600 font-medium ml-auto">
            {t('coach.students.table.plansInPeriod', {
              count: realPlanWindows(planWindows).length,
            })}
          </span>
        )}
      </div>

      {/* ── Selector de cantidad de sesiones ── */}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs text-gray-500 font-medium">
          {slotInfo
            ? t('coach.students.table.sessionsLabelPerDay')
            : t('coach.students.table.sessionsLabel')}
        </span>
        <div className="flex gap-1 bg-gray-100 p-1 rounded-lg">
          {SESSIONS_COUNT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => {
                setSessionsCount(opt.value)
                setSessionsCountTouched(true)
              }}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all ${
                (!sessionsCountTouched && multiPlan ? 'all' : sessionsCount) === opt.value
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {opt.labelKey ? t(opt.labelKey) : opt.label}
            </button>
          ))}
        </div>
        <button
          onClick={() => setShowFieldsPicker((v) => !v)}
          className="btn-secondary flex items-center gap-1.5 text-xs py-1 px-2.5"
        >
          {t('coach.students.table.showPerSession', { count: sessionFields.size })}
          {showFieldsPicker ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
      </div>

      {marksHidden > 0 && (
        <p className="text-[11px] text-amber-600">
          {t('coach.students.table.marksHidden', { count: marksHidden })}
        </p>
      )}

      {/* ── Picker de campos por celda ── */}
      {showFieldsPicker && (
        <div className="card space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-gray-900">
              {t('coach.students.table.fieldsPickerTitle')}
            </p>
            <button
              className="text-xs text-primary-600 hover:underline"
              onClick={() => setSessionFields(defaultSessionFields())}
            >
              {t('coach.students.table.defaults')}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SESSION_FIELDS.map((f) => {
              const active = isField(f.id)
              return (
                <label
                  key={f.id}
                  className={`text-xs px-2 py-1 rounded-lg cursor-pointer border transition-colors ${
                    active
                      ? 'bg-primary-50 border-primary-300 text-primary-700'
                      : 'bg-white border-gray-200 text-gray-500 hover:border-gray-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={active}
                    onChange={() =>
                      setSessionFields((prev) => {
                        const next = new Set(prev)
                        if (next.has(f.id)) next.delete(f.id)
                        else next.add(f.id)
                        return next
                      })
                    }
                  />
                  {t(`coach.students.table.sessionFields.${f.id}`)}
                </label>
              )
            })}
          </div>
        </div>
      )}

      {/* ── Controles generales de tabla ── */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => setShowColumnPicker((v) => !v)}
          className="btn-secondary flex items-center gap-1.5 text-xs py-1.5 px-3"
        >
          <Columns3 size={13} />
          {t('coach.students.table.columnsButton', { count: visibleCols.size })}
        </button>
        {/* En modo por ejercicio no aplican: las filas salen de los registros
            (todas tienen) y no hay secciones que agrupar. */}
        {effectiveRowMode !== 'exercise' && (
          <>
            <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                checked={showOnlyWithLogs}
                onChange={(e) => setShowOnlyWithLogs(e.target.checked)}
                className="rounded"
              />
              {t('coach.students.table.onlyWithLogs')}
            </label>
            <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                checked={groupBySection}
                onChange={(e) => setGroupBySection(e.target.checked)}
                className="rounded"
              />
              {t('coach.students.table.groupBySection')}
            </label>
          </>
        )}
        {/* v53 — filtro por tipo de bloque */}
        <div
          className="flex gap-0.5 bg-gray-100 p-0.5 rounded-lg"
          role="group"
          aria-label={t('coach.students.table.typeFilter')}
        >
          {ROW_TYPE_FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setTypeFilter(f.id)}
              className={`px-2 py-1 text-[11px] font-medium rounded-md transition-all ${
                typeFilter === f.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'
              }`}
            >
              {f.id === 'all' ? t(f.labelKey) : `${blockTypeIcon(f.id)} ${t(f.labelKey)}`}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 text-xs text-gray-400 ml-auto">
          <Filter size={12} />
          {t('coach.students.table.rowsCount', { count: filteredRows.length })}
          {selectedTag && (
            <span className="ml-1 text-primary-500 font-medium">
              · {exerciseTags.find((tg) => tg.id === selectedTag)?.name}
            </span>
          )}
        </div>
      </div>

      {/* ── Picker de columnas ── */}
      {showColumnPicker && (
        <div className="card space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-gray-900">
              {t('coach.students.table.visibleColumns')}
            </p>
            <div className="flex gap-1">
              <button
                className="text-xs text-primary-600 hover:underline"
                onClick={() => setVisibleCols(new Set(COLUMN_DEFS.map((c) => c.id)))}
              >
                {t('coach.students.table.sessionsAll')}
              </button>
              <span className="text-gray-300">·</span>
              <button
                className="text-xs text-primary-600 hover:underline"
                onClick={() => setVisibleCols(defaultVisibleCols())}
              >
                {t('coach.students.table.defaults')}
              </button>
              <span className="text-gray-300">·</span>
              <button
                className="text-xs text-gray-500 hover:underline"
                onClick={() => setVisibleCols(new Set())}
              >
                {t('coach.students.table.none')}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {COLUMN_GROUPS.map((group) => (
              <div key={group.id}>
                <p className="text-[11px] uppercase tracking-wider text-gray-400 font-semibold mb-1">
                  {t(`coach.students.table.columnGroups.${group.id}`)}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {COLUMN_DEFS.filter((c) => c.group === group.id).map((c) => (
                    <label
                      key={c.id}
                      className={`text-xs px-2 py-1 rounded-lg cursor-pointer border transition-colors ${
                        isCol(c.id)
                          ? 'bg-primary-50 border-primary-300 text-primary-700'
                          : 'bg-white border-gray-200 text-gray-500 hover:border-gray-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={isCol(c.id)}
                        onChange={() => toggleCol(c.id)}
                      />
                      {t(`coach.students.table.columns.${c.id}`)}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Tabla ── */}
      {/* 2026-11-25 — la tabla scrollea por dentro (alto de pantalla como
          máximo): la barra horizontal queda siempre a la vista, y el
          encabezado y la fila del día quedan fijos al bajar. */}
      <div className="card p-0 overflow-hidden">
        <div className="overflow-auto max-h-[calc(100dvh-7rem)]">
          <table className="w-full border-collapse">
            <thead ref={theadRef} className="sticky top-0 z-20">
              {renderHeader()}
            </thead>
            <tbody>
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={visibleColCount} className="text-center py-8 text-sm text-gray-400">
                    {t('coach.students.table.emptyFiltered')}
                  </td>
                </tr>
              )}
              {groupBySection && groupedRows
                ? groupedRows.map((group) => {
                    const isCollapsed = collapsedSections.has(group.key)
                    return (
                      <Fragment key={group.key}>
                        <tr className="cursor-pointer" onClick={() => toggleSection(group.key)}>
                          <td
                            colSpan={visibleColCount}
                            className="px-2 py-1.5 text-xs font-semibold text-gray-700 bg-gray-100 sticky z-10"
                            style={{ top: theadHeight }}
                          >
                            <div className="flex items-center gap-2 sticky left-2 w-max whitespace-nowrap">
                              {isCollapsed ? (
                                <ChevronDown size={14} className="text-gray-400" />
                              ) : (
                                <ChevronUp size={14} className="text-gray-400" />
                              )}
                              <span>{group.sectionLabel}</span>
                              {group.planTitle && orderedPlans.length > 1 && (
                                <span className="text-gray-400 font-normal hidden sm:inline max-w-[22rem] truncate">
                                  · {group.planTitle}
                                </span>
                              )}
                              {group.planFrom && (
                                <span className="text-[10px] text-gray-400 font-normal">
                                  {format(parseISO(group.planFrom), 'dd/MM')} –{' '}
                                  {format(parseISO(group.planTo), 'dd/MM')}
                                </span>
                              )}
                              {orderedPlans.length > 1 && (
                                <span
                                  className={`badge text-[10px] ${
                                    group.planActive
                                      ? 'bg-primary-100 text-primary-700'
                                      : 'bg-amber-100 text-amber-700'
                                  }`}
                                >
                                  {group.planActive
                                    ? t('coach.students.table.currentLower')
                                    : t('coach.students.table.previousLower')}
                                </span>
                              )}
                              <span className="ml-auto text-gray-400 font-normal">
                                {group.rows.length}
                              </span>
                            </div>
                          </td>
                        </tr>
                        {!isCollapsed &&
                          group.rows.map((row) => renderRow(row, slotInfo?.byGroup.get(group.key)))}
                      </Fragment>
                    )
                  })
                : filteredRows.map((row) => renderRow(row))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Leyenda ── */}
      {(hasVisibleSkipped || isField('status')) && (
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-400 justify-end">
          {isField('status') && (
            <span className="inline-flex items-center gap-1.5">
              <CircleIcon icon={TrendingUp} segment="ok" size="xs" />{' '}
              {t('coach.students.table.legend.up')}
              <CircleIcon icon={Equal} segment="messages" size="xs" />{' '}
              {t('coach.students.table.legend.same')}
              <CircleIcon icon={TrendingDown} segment="bad" size="xs" />{' '}
              {t('coach.students.table.legend.down')}
            </span>
          )}
          {hasVisibleSkipped && (
            <span>
              <span className="inline-block rounded-md bg-amber-100 text-amber-800 px-1 font-medium">
                — {t('coach.students.table.skipShort.time')}
              </span>{' '}
              {t('coach.students.table.legend.skipped')}
            </span>
          )}
        </div>
      )}
      {isCol('trend') && (
        <div className="flex items-center gap-3 text-[11px] text-gray-400 justify-end">
          <span>
            <span className="text-green-600 font-bold">↑</span>{' '}
            {t('coach.students.table.legend.better')}
          </span>
          <span>
            <span className="text-red-600 font-bold">↓</span>{' '}
            {t('coach.students.table.legend.worse')}
          </span>
          <span>
            <span className="text-gray-500 font-bold">=</span>{' '}
            {t('coach.students.table.legend.same')}
          </span>
          <span>
            <span className="font-bold">·</span> {t('coach.students.table.legend.noPrev')}
          </span>
        </div>
      )}
    </div>
  )
}
