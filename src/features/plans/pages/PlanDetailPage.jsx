import { useEffect, useState } from 'react'
import ErrorBoundary from '@/components/errors/ErrorBoundary'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import {
  ArrowLeft,
  Edit2,
  Users,
  ExternalLink,
  Plus,
  X,
  UserPlus,
  MoreHorizontal,
  Info,
  Trash2,
  Activity,
  Dumbbell,
  Flame,
  Clock,
  Repeat,
  LayoutGrid,
  TrendingUp,
  History,
} from 'lucide-react'
import {
  displayReps,
  parseReps,
  pseShort,
  getDynamicSections,
  AEROBIC_FORMATS,
  AEROBIC_INTERVAL_FORMATS,
  AEROBIC_ZONES,
  CIRCUIT_TYPES,
  formatRoundRest,
  INTENSITY_LEVELS,
  groupExercisesIntoBlocks,
} from '../helpers'
import { weekSummaries } from '../weekTargets'
import { optionalCountOf } from '../optionalDays'
import { format } from 'date-fns'
import { dateLocale } from '@/i18n/dateLocale'
import DeletePlanModal from '../components/DeletePlanModal'
import { setPlanArchived } from '../planLifecycle'
import PlanProgressTab from './PlanProgressTab'
import PrescriptionHistoryTimeline from '../components/PrescriptionHistoryTimeline'
import { assignTemplateToStudent } from '../assignmentHelpers'
import Pct1rmEvalGapNotice from '../components/Pct1rmEvalGapNotice'
import { fetchPrescriptionHistory, groupHistoryByExercise } from '../prescriptionHistory'
import AvatarImage from '@/features/avatars/AvatarImage'

// ── Assign student modal (sin cambios visuales mayores) ─────
//
// Asignar desde la pantalla del PLAN. Si el plan es de training y el
// alumno ya tiene otro training activo, NO hacemos el insert acá (haría
// que se viole el índice único `one_active_training_per_student`).
// Le decimos a la coach que vaya al perfil del alumno y use el flujo
// completo de reemplazo (ReplacePlanModal). Esto evita exponer la misma
// UX duplicada en dos lugares y mantiene consistente la cierre de plan
// saliente con motivo, atajo a duplicar, etc.
//
// La asignación se hace siempre vía RPC `assign_template_to_student`,
// que clona la plantilla a una instancia personal del alumno. Como la
// RPC solo acepta plantillas (is_template=true), el botón "Asignar" se
// oculta cuando el plan es una instancia ya personalizada — esa visita
// no tiene sentido conceptual (no podés asignar el plan de un alumno a
// otro alumno) y además el back lo rechazaría con check_violation.
function AssignStudentModal({ planId, planType, isTemplate, onClose, onDone }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [students, setStudents] = useState([])
  const [alreadyAssigned, setAlreadyAssigned] = useState(new Set())
  const [studentsWithActiveTraining, setStudentsWithActiveTraining] = useState(new Set())
  const [search, setSearch] = useState('')
  // v40: personas inactivas ocultas por defecto en el selector
  const [showInactive, setShowInactive] = useState(false)
  const [selected, setSelected] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const isTraining = !planType || planType === 'training'

  useEffect(() => {
    const promises = [
      supabase
        .from('profiles')
        .select('id, name, avatar_url, active')
        .eq('role', 'student')
        .order('name'),
      supabase
        .from('plan_assignments')
        .select('student_id')
        .eq('plan_id', planId)
        .eq('active', true),
    ]
    if (isTraining) {
      promises.push(
        supabase
          .from('plan_assignments')
          .select('student_id')
          .eq('plan_type', 'training')
          .eq('status', 'active')
      )
    }
    Promise.all(promises).then(([studentsRes, assignRes, activeTrainingsRes]) => {
      setStudents(studentsRes.data || [])
      setAlreadyAssigned(new Set((assignRes.data || []).map((a) => a.student_id)))
      if (activeTrainingsRes) {
        setStudentsWithActiveTraining(
          new Set((activeTrainingsRes.data || []).map((a) => a.student_id))
        )
      }
    })
  }, [planId, isTraining])

  async function handleAssign() {
    if (!selected) return

    // Defensa de UX: si por algún motivo se abre el modal sobre una
    // instancia ya personalizada (is_template=false), avisar y abortar
    // antes de tocar el back. El back igualmente lo rechazaría con
    // check_violation desde la RPC.
    if (isTemplate === false) {
      setError(t('coach.plans.assign.errorPersonalInstance'))
      return
    }

    // Si es training y el alumno ya tiene activo, llevarlo al perfil
    // a usar el flujo completo (con ReplacePlanModal).
    if (isTraining && studentsWithActiveTraining.has(selected)) {
      const goProfile = window.confirm(t('coach.plans.assign.confirmHasActiveTraining'))
      if (goProfile) navigate(`/coach/students/${selected}`)
      return
    }

    setSaving(true)
    setError(null)
    try {
      // RPC: clona la plantilla a una instancia personal + crea el
      // plan_assignment apuntando al clon, todo atómico.
      await assignTemplateToStudent(supabase, {
        templateId: planId,
        studentId: selected,
        startDate: format(new Date(), 'yyyy-MM-dd'),
      })
      onDone()
    } catch (err) {
      setError(err.message || t('coach.plans.assign.errorAssign'))
    } finally {
      setSaving(false)
    }
  }

  const hasInactive = students.some((s) => s.active === false)
  const filtered = students
    .filter((s) => showInactive || s.active !== false)
    .filter((s) => s.name?.toLowerCase().includes(search.toLowerCase()))
    .filter((s) => !alreadyAssigned.has(s.id))

  return (
    <div
      className="fixed inset-0 z-50 bg-velo/40 flex items-end sm:items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl">
        <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <UserPlus size={16} className="text-primary-600" />
            <h2 className="font-bold text-gray-900 text-sm">{t('coach.plans.assign.title')}</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500">
            <X size={16} />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <input
            type="text"
            className="input"
            placeholder={t('coach.plans.assign.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoFocus
          />
          {hasInactive && (
            <label className="flex items-center gap-2 text-xs text-gray-500 cursor-pointer">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => setShowInactive(e.target.checked)}
                className="rounded"
              />
              {t('coach.plans.assign.showInactive')}
            </label>
          )}
          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-4">
                {students.length === 0
                  ? t('coach.plans.assign.noPeople')
                  : t('coach.plans.assign.allHavePlan')}
              </p>
            ) : (
              filtered.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setSelected(s.id === selected ? null : s.id)}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl text-left transition-all ${
                    selected === s.id
                      ? 'bg-primary-50 border-2 border-primary-400'
                      : 'bg-gray-50 border-2 border-transparent hover:border-gray-200'
                  }`}
                >
                  <div className="w-7 h-7 bg-primary-100 rounded-full flex items-center justify-center flex-shrink-0 overflow-hidden">
                    <AvatarImage path={s.avatar_url} alt={s.name}>
                      <span className="text-primary-700 font-semibold text-xs">
                        {s.name?.[0]?.toUpperCase()}
                      </span>
                    </AvatarImage>
                  </div>
                  <span className="text-sm font-medium text-gray-900">
                    {s.name}
                    {s.active === false && (
                      <span className="ml-1.5 text-[10px] text-gray-400 font-normal">
                        · {t('coach.plans.assign.inactive')}
                      </span>
                    )}
                  </span>
                  {selected === s.id && (
                    <div className="ml-auto w-3.5 h-3.5 bg-primary-600 rounded-full" />
                  )}
                </button>
              ))
            )}
          </div>
          {/* %RM: avisar ANTES de asignar a quién le falta la evaluación de 1RM */}
          {selected && (
            <Pct1rmEvalGapNotice
              planId={planId}
              studentId={selected}
              studentName={students.find((s) => s.id === selected)?.name || ''}
            />
          )}
          {error && <p className="text-sm text-red-600 bg-red-50 rounded-xl p-3">{error}</p>}
          <div className="flex gap-3">
            <button onClick={onClose} className="btn-secondary flex-1 text-sm">
              {t('common.cancel')}
            </button>
            <button
              onClick={handleAssign}
              disabled={!selected || saving}
              className="btn-primary flex-1 text-sm flex items-center justify-center gap-2"
            >
              {saving ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <UserPlus size={13} /> {t('coach.plans.assign.submit')}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Helper: bloque → color CSS ──────────────────────────────
function blockStyle(block) {
  if (!block)
    return {
      bg: 'rgb(var(--c-gray-100))',
      color: 'rgb(var(--c-gray-400))',
      border: 'rgb(var(--c-gray-200))',
    }
  const l = block[0]
  if (l === 'A')
    return {
      bg: 'rgb(var(--c-primary-50))',
      color: 'rgb(var(--c-primary-700))',
      border: 'rgb(var(--c-primary-200))',
    }
  if (l === 'B')
    return {
      bg: 'rgb(var(--c-niebla-100))',
      color: 'rgb(var(--c-niebla-700))',
      border: 'rgb(var(--c-niebla-200))',
    }
  if (l === 'C')
    return {
      bg: 'rgb(var(--c-gray-100))',
      color: 'rgb(var(--c-gray-700))',
      border: 'rgb(var(--c-gray-300))',
    }
  return {
    bg: 'rgb(var(--c-gray-50))',
    color: 'rgb(var(--c-gray-500))',
    border: 'rgb(var(--c-gray-200))',
  }
}

// ── Helper: PSE → color CSS ─────────────────────────────────
function pseStyle(pse) {
  if (!pse) return null
  const n = parseFloat(pseShort(pse))
  if (n >= 8) return { bg: 'rgb(var(--c-red-100))', color: 'rgb(var(--c-red-700))' }
  if (n >= 6) return { bg: 'rgb(var(--c-primary-50))', color: 'rgb(var(--c-primary-700))' }
  if (n >= 4) return { bg: 'rgb(var(--c-amber-100))', color: 'rgb(var(--c-amber-800))' }
  return { bg: 'rgb(var(--c-green-100))', color: 'rgb(var(--c-green-700))' }
}

// ── Helper: formatear peso ──────────────────────────────────
function fmtWeight(ex) {
  if (ex.suggested_weights) {
    try {
      const arr = parseReps(ex.suggested_weights).filter((w) => w !== '' && w != null)
      if (arr.length > 0) {
        const unique = [...new Set(arr)]
        return unique.length === 1 ? `${unique[0]} kg` : `${arr.join('/')} kg`
      }
    } catch {}
  }
  if (ex.suggested_weight && ex.suggested_weight !== 'None') return ex.suggested_weight
  return null
}

// ── Fila de ejercicio (tabla) ───────────────────────────────
function ExerciseRow({ ex, onDelete, history = [], durationWeeks }) {
  const { t } = useTranslation()
  const [notesOpen, setNotesOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const hasNotes = !!(ex.extra_notes || ex.exercise?.technique_notes)
  const hasHistory = history.length > 0
  const bStyle = blockStyle(ex.block_label)
  const weight = fmtWeight(ex)
  const weekChanges = weekSummaries(ex, durationWeeks)

  const repsDisplay = (() => {
    if (!ex.suggested_reps) return null
    return displayReps(ex.suggested_reps)
  })()

  return (
    <>
      <div
        className={`plan-ex-row group ${notesOpen ? 'plan-ex-row--open' : ''}`}
        onClick={() => hasNotes && setNotesOpen((o) => !o)}
      >
        {/* Bloque */}
        <div>
          <span
            className="plan-ex-block"
            style={{ background: bStyle.bg, color: bStyle.color, borderColor: bStyle.border }}
          >
            {ex.block_label || '—'}
          </span>
        </div>

        {/* Nombre */}
        <div className="plan-ex-name">
          <span className="plan-ex-name-text">
            {ex.exercise?.name || t('coach.plans.detail.noExercise')}
          </span>
          <div className="plan-ex-name-actions">
            {hasNotes && (
              <button
                className={`plan-ex-note-btn ${notesOpen ? 'plan-ex-note-btn--on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setNotesOpen((o) => !o)
                }}
                title={t('coach.plans.detail.seeTechnique')}
              >
                <Info size={9} strokeWidth={2.5} />
              </button>
            )}
            {ex.exercise?.video_url && ex.exercise.video_url.startsWith('http') && (
              <a
                href={ex.exercise.video_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="plan-ex-video-btn"
                title={t('coach.plans.detail.seeVideo')}
              >
                <ExternalLink size={11} />
              </a>
            )}
            {hasHistory && (
              <button
                className={`plan-ex-note-btn ${historyOpen ? 'plan-ex-note-btn--on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setHistoryOpen((o) => !o)
                }}
                title={t('coach.plans.detail.targetChangesCount', { count: history.length })}
              >
                <History size={9} strokeWidth={2.5} />
              </button>
            )}
          </div>
        </div>

        {/* Series */}
        <div className="plan-ex-cell plan-ex-cell--center plan-ex-mono">
          {ex.suggested_sets || '—'}
        </div>

        {/* Reps */}
        <div className="plan-ex-cell plan-ex-mono">{repsDisplay || '—'}</div>

        {/* Peso */}
        <div className="plan-ex-cell plan-ex-soft">{weight || '—'}</div>

        {/* Pausa */}
        <div className="plan-ex-cell plan-ex-cell--center plan-ex-soft">{ex.rest_time || '—'}</div>

        {/* PSE */}
        <div className="plan-ex-cell plan-ex-cell--center">
          {ex.suggested_pse ? (
            (() => {
              const s = pseStyle(ex.suggested_pse)
              return (
                <span className="plan-ex-pse" style={{ background: s.bg, color: s.color }}>
                  {ex.suggested_pse}
                </span>
              )
            })()
          ) : (
            <span className="plan-ex-dash">—</span>
          )}
        </div>

        {/* Acciones */}
        <div className="plan-ex-cell">
          <div className="relative">
            <button
              className="plan-ex-menu-btn opacity-0 group-hover:opacity-100"
              onClick={(e) => {
                e.stopPropagation()
                setMenuOpen((o) => !o)
              }}
            >
              <MoreHorizontal size={14} />
            </button>
            {menuOpen && (
              <div
                className="absolute right-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg z-20 py-1 min-w-[120px]"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  className="w-full text-left px-3 py-2 text-sm text-red-600 hover:bg-red-50 flex items-center gap-2"
                  onClick={() => {
                    onDelete(ex.id)
                    setMenuOpen(false)
                  }}
                >
                  <X size={13} /> {t('coach.plans.detail.delete')}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* v95: lo que cambia después de la semana 1 */}
      {weekChanges.length > 0 && (
        <ul
          aria-label={t('coach.plans.detail.weeksLabel')}
          className="flex flex-wrap gap-x-4 gap-y-1 px-[18px] pb-2.5 text-xs text-texto2 border-b border-gray-50"
        >
          {weekChanges.map((w) => (
            <li key={w.week}>
              <strong className="text-tinta">
                {t('coach.plans.detail.weekShort', { week: w.week })}
              </strong>{' '}
              {[
                [w.sets, w.reps].filter(Boolean).join('×'),
                w.kg
                  ? `${w.kg} kg`
                  : w.pct
                    ? `${w.pct}%`
                    : weight && ex.weight_mode !== 'pct_1rm' && t('coach.plans.detail.weekFree'),
                w.pse && `${t('coach.planEditor.exerciseRow.pse')} ${pseShort(w.pse)}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </li>
          ))}
        </ul>
      )}

      {/* Notas expandibles */}
      {notesOpen && hasNotes && (
        <div className="plan-ex-notes-row">
          <div className="plan-ex-notes-inner">
            <div className="plan-ex-notes-label">{t('coach.plans.detail.techniqueNotes')}</div>
            {ex.extra_notes || ex.exercise?.technique_notes}
          </div>
        </div>
      )}

      {/* doc 48: historial de cambios de objetivo (prescripción) */}
      {historyOpen && hasHistory && (
        <div className="plan-ex-notes-row">
          <div className="plan-ex-notes-inner">
            <div className="plan-ex-notes-label flex items-center gap-1.5">
              <History size={11} /> {t('coach.plans.detail.targetChanges')}
            </div>
            <div className="mt-1.5">
              <PrescriptionHistoryTimeline entries={history} />
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// ── Tarjeta resumen de bloque AERÓBICO ──────────────────────
function AerobicBlockSummary({ block }) {
  const { t } = useTranslation()
  const fmt = AEROBIC_FORMATS.find((f) => f.key === block.aerobic_format)
  const intensity = INTENSITY_LEVELS.find((i) => i.key === block.aerobic_intensity)
  const zone = AEROBIC_ZONES.find((z) => z.key === block.aerobic_zone)
  const showIntervals = AEROBIC_INTERVAL_FORMATS.includes(block.aerobic_format)
  const mainExercise = block.plan_exercises?.[0]?.exercise
  const exerciseName = mainExercise?.name
  const exerciseVideo = mainExercise?.video_url

  return (
    <div className="rounded-2xl border-2 border-sky-200 bg-sky-50 p-3.5 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <Activity size={16} className="text-niebla-700" />
        <span className="font-semibold text-sm text-sky-800">
          {block.title || t('workout.aerobic')}
        </span>
        {fmt && (
          <span className="text-[10px] font-semibold uppercase tracking-wide bg-sky-200/60 text-sky-800 rounded-full px-2 py-0.5">
            {t(`workout.aerobicFormats.${fmt.key}`)}
          </span>
        )}
        {zone && (
          <span className={`text-[10px] font-bold rounded-full px-2 py-0.5 border ${zone.color}`}>
            {zone.label} · {t(`workout.aerobicZones.${zone.key}.short`)}
          </span>
        )}
        {intensity && !zone && (
          <span className={`text-[10px] font-semibold rounded-full px-2 py-0.5 ${intensity.color}`}>
            {t(`workout.intensity.${intensity.key}`)}
          </span>
        )}
        {exerciseName && (
          <span className="text-xs text-sky-700/80 inline-flex items-center gap-1">
            · {exerciseName}
            {exerciseVideo && exerciseVideo.startsWith('http') && (
              <a
                href={exerciseVideo}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="plan-ex-video-btn"
                title={t('coach.plans.detail.seeVideo')}
              >
                <ExternalLink size={12} />
              </a>
            )}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-sky-800">
        {block.aerobic_total_minutes && (
          <div className="flex items-center gap-1.5 bg-white/60 rounded-lg px-2 py-1.5">
            <Clock size={12} className="text-sky-600" />
            <span>
              <strong>{block.aerobic_total_minutes}</strong> min
            </span>
          </div>
        )}
        {showIntervals && block.aerobic_work_seconds && (
          <div className="flex items-center gap-1.5 bg-white/60 rounded-lg px-2 py-1.5">
            <Activity size={12} className="text-sky-600" />
            <span>
              {t('coach.plans.detail.work')} <strong>{block.aerobic_work_seconds}s</strong>
            </span>
          </div>
        )}
        {showIntervals && block.aerobic_rest_seconds && (
          <div className="flex items-center gap-1.5 bg-white/60 rounded-lg px-2 py-1.5">
            <span className="text-sky-600 text-xs">⏸</span>
            <span>
              {t('coach.plans.detail.rest')} <strong>{block.aerobic_rest_seconds}s</strong>
            </span>
          </div>
        )}
        {showIntervals && block.aerobic_rounds && (
          <div className="flex items-center gap-1.5 bg-white/60 rounded-lg px-2 py-1.5">
            <Repeat size={12} className="text-sky-600" />
            <span>
              <strong>{block.aerobic_rounds}</strong> {t('coach.plans.detail.rounds')}
            </span>
          </div>
        )}
      </div>

      {block.aerobic_expected_sensation && (
        <div className="text-xs text-sky-700 italic bg-white/40 rounded-lg px-2.5 py-1.5">
          <span className="font-semibold not-italic">
            {t('coach.plans.detail.expectedSensation')}{' '}
          </span>
          "{block.aerobic_expected_sensation}"
        </div>
      )}

      {block.notes && (
        <div className="text-xs text-blue-700 bg-blue-100/60 rounded-lg px-2.5 py-1.5 flex gap-1.5">
          <Info size={12} className="flex-shrink-0 mt-0.5" />
          {block.notes}
        </div>
      )}
    </div>
  )
}

// ── Tarjeta resumen de bloque CIRCUITO ──────────────────────
function CircuitBlockSummary({ block }) {
  const { t } = useTranslation()
  const cType = CIRCUIT_TYPES.find((ct) => ct.key === block.circuit_type)
  const intensity = INTENSITY_LEVELS.find((i) => i.key === block.circuit_intensity)
  const exercises = (block.plan_exercises || [])
    .slice()
    .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))

  return (
    <div className="rounded-2xl border-2 border-durazno-200 bg-durazno-50 p-3.5 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <Flame size={16} className="text-primary-700" />
        <span className="font-semibold text-sm text-primary-800">
          {block.title || t('workout.circuit')}
        </span>
        {cType && (
          <span className="text-[10px] font-semibold uppercase tracking-wide bg-orange-200/60 text-orange-800 rounded-full px-2 py-0.5">
            {t(`workout.circuitTypes.${cType.key}`, { defaultValue: cType.label })}
          </span>
        )}
        {intensity && (
          <span className={`text-[10px] font-semibold rounded-full px-2 py-0.5 ${intensity.color}`}>
            {t(`workout.intensity.${intensity.key}`)}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-orange-800">
        {block.circuit_type === 'hiit' && block.circuit_work_seconds && (
          <div className="flex items-center gap-1.5 bg-white/60 rounded-lg px-2 py-1.5">
            <Flame size={12} className="text-orange-600" />
            <span>
              {t('coach.plans.detail.work')} <strong>{block.circuit_work_seconds}s</strong>
            </span>
          </div>
        )}
        {block.circuit_type === 'hiit' && block.circuit_rest_seconds && (
          <div className="flex items-center gap-1.5 bg-white/60 rounded-lg px-2 py-1.5">
            <span className="text-orange-600 text-xs">⏸</span>
            <span>
              {t('coach.plans.detail.rest')} <strong>{block.circuit_rest_seconds}s</strong>
            </span>
          </div>
        )}
        {block.circuit_rounds && (
          <div className="flex items-center gap-1.5 bg-white/60 rounded-lg px-2 py-1.5">
            <Repeat size={12} className="text-orange-600" />
            <span>
              <strong>{block.circuit_rounds}</strong> {t('coach.plans.detail.rounds')}
            </span>
          </div>
        )}
        {block.circuit_total_minutes && (
          <div className="flex items-center gap-1.5 bg-white/60 rounded-lg px-2 py-1.5">
            <Clock size={12} className="text-orange-600" />
            <span>
              <strong>{block.circuit_total_minutes}</strong> min
            </span>
          </div>
        )}
        {block.circuit_round_rest_seconds != null && (
          <div className="flex items-center gap-1.5 bg-white/60 rounded-lg px-2 py-1.5">
            <span className="text-orange-600 text-xs">⏸</span>
            <span>
              {block.circuit_round_rest_seconds > 0 ? (
                <>
                  {t('coach.plans.detail.roundRest')}{' '}
                  <strong>
                    {formatRoundRest(
                      block.circuit_round_rest_seconds,
                      block.circuit_round_rest_unit
                    )}
                  </strong>
                </>
              ) : (
                t('workout.noRoundRest')
              )}
            </span>
          </div>
        )}
      </div>

      {exercises.length > 0 && (
        <div className="space-y-1 pt-1">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-orange-700/70">
            {t('coach.plans.detail.exercises')}
          </p>
          <div className="space-y-1">
            {exercises.map((ex, i) => {
              const isTime = ex.exercise_mode === 'time'
              return (
                <div
                  key={ex.id}
                  className="flex items-center gap-2 bg-white/70 rounded-lg px-2.5 py-1.5"
                >
                  <span className="text-[11px] font-bold text-orange-600 w-4">{i + 1}.</span>
                  <span className="text-xs text-gray-800 flex-1 truncate">
                    {ex.exercise?.name || t('coach.plans.detail.noExercise')}
                  </span>
                  {ex.exercise?.video_url && ex.exercise.video_url.startsWith('http') && (
                    <a
                      href={ex.exercise.video_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="plan-ex-video-btn"
                      title={t('coach.plans.detail.seeVideo')}
                    >
                      <ExternalLink size={12} />
                    </a>
                  )}
                  <span className="text-[11px] text-gray-500 font-mono whitespace-nowrap">
                    {isTime
                      ? `${ex.duration_seconds || '—'}s`
                      : ex.suggested_reps
                        ? t('coach.plans.detail.repsValue', {
                            value: displayReps(ex.suggested_reps),
                          })
                        : '—'}
                  </span>
                  {ex.suggested_weight && ex.suggested_weight !== 'None' && (
                    <span className="text-[11px] text-gray-500 font-mono whitespace-nowrap">
                      · {ex.suggested_weight}
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {block.notes && (
        <div className="text-xs text-blue-700 bg-blue-100/60 rounded-lg px-2.5 py-1.5 flex gap-1.5">
          <Info size={12} className="flex-shrink-0 mt-0.5" />
          {block.notes}
        </div>
      )}
    </div>
  )
}

// ── Sección con tabla ────────────────────────────────────────
function ExerciseSection({ section, exercises, onDelete, historyByEx = {}, durationWeeks }) {
  const { t } = useTranslation()
  const sectionColors = {
    // Identidad (2026-09-27): sin arcoíris. Los días se distinguen por
    // su nombre; el color solo marca la sección elegida (Naranja 700) y la
    // activación va en texto secundario.
    activation: 'rgb(var(--c-gray-500))',
    day_a: 'rgb(var(--c-primary-700))',
    day_b: 'rgb(var(--c-primary-700))',
    day_c: 'rgb(var(--c-primary-700))',
    day_d: 'rgb(var(--c-primary-700))',
    day_e: 'rgb(var(--c-primary-700))',
    day_f: 'rgb(var(--c-primary-700))',
    day_g: 'rgb(var(--c-primary-700))',
  }
  const color = sectionColors[section.id] || 'rgb(var(--c-gray-500))'

  return (
    <div className="plan-ex-panel">
      {/* Franja de color */}
      <div style={{ height: 3, background: color }} />

      {/* Encabezados de columna */}
      <div className="plan-ex-col-headers">
        <div className="plan-ex-col-h">{t('coach.plans.detail.colBlock')}</div>
        <div className="plan-ex-col-h">{t('coach.plans.detail.colExercise')}</div>
        <div className="plan-ex-col-h plan-ex-col-h--center">{t('coach.plans.detail.colSets')}</div>
        <div className="plan-ex-col-h">{t('coach.plans.detail.colReps')}</div>
        <div className="plan-ex-col-h">{t('coach.plans.detail.colWeight')}</div>
        <div className="plan-ex-col-h plan-ex-col-h--center">{t('coach.plans.detail.colRest')}</div>
        <div className="plan-ex-col-h plan-ex-col-h--center">
          {t('coach.plans.detail.colSuggestedPse')}
        </div>
        <div />
      </div>

      {exercises.length === 0 ? (
        <div className="py-10 text-center text-sm text-gray-400">
          {t('coach.plans.detail.sectionNoExercises')}
        </div>
      ) : (
        exercises.map((ex) => (
          <ExerciseRow
            key={ex.id}
            ex={ex}
            onDelete={onDelete}
            history={historyByEx[ex.id] || []}
            durationWeeks={durationWeeks}
          />
        ))
      )}
    </div>
  )
}

// ── Página principal ─────────────────────────────────────────
export default function PlanDetailPage() {
  const { t } = useTranslation()
  const { id } = useParams()
  const navigate = useNavigate()
  const [plan, setPlan] = useState(null)
  const [exercises, setExercises] = useState([])
  const [planBlocks, setPlanBlocks] = useState([])
  const [loading, setLoading] = useState(true)
  const [assignments, setAssignments] = useState([])
  const [showAssignModal, setShowAssignModal] = useState(false)
  const [activeSection, setActiveSection] = useState(null)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [mainTab, setMainTab] = useState('structure') // 'structure' | 'progress'
  const [historyByEx, setHistoryByEx] = useState({}) // doc 48: cambios de objetivo

  useEffect(() => {
    fetchPlan()
  }, [id])

  async function fetchPlan() {
    try {
      const [planRes, blocksRes, assignmentsRes] = await Promise.all([
        supabase
          .from('plans')
          .select(`*, plan_exercises(*, exercise:exercises!exercise_id(*))`)
          .eq('id', id)
          .single(),
        supabase.from('plan_blocks').select('*').eq('plan_id', id).order('order_index'),
        supabase
          .from('plan_assignments')
          .select('*, student:profiles!student_id(id, name, avatar_url)')
          .eq('plan_id', id)
          .eq('active', true),
      ])
      setPlan(planRes.data)
      setExercises(planRes.data?.plan_exercises || [])
      setPlanBlocks(blocksRes.data || [])
      setAssignments(assignmentsRes.data || [])

      // doc 48: historial de cambios de objetivo (solo aplica a clones; en
      // templates la consulta vuelve vacía y no molesta).
      const histRows = await fetchPrescriptionHistory(supabase, id)
      setHistoryByEx(groupHistoryByExercise(histRows))
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  async function deleteExercise(exId) {
    await supabase.from('plan_exercises').delete().eq('id', exId)
    fetchPlan()
  }

  async function removeAssignment(assignmentId) {
    await supabase.from('plan_assignments').update({ active: false }).eq('id', assignmentId)
    fetchPlan()
  }

  // v47 (decisión D4): el modal archiva o elimina según plan_usage().
  function handlePlanDone() {
    setShowDeleteModal(false)
    navigate('/coach/plans')
  }

  async function handleUnarchive() {
    try {
      const row = await setPlanArchived(plan.id, false)
      setPlan((prev) => ({ ...prev, ...row }))
    } catch (err) {
      alert(err.message || t('coach.plans.unarchiveError'))
    }
  }

  // Secciones activas
  const activeSections = plan
    ? getDynamicSections(plan.sessions_per_week, plan.has_activation, optionalCountOf(plan))
    : []

  // Inicializar pestaña activa al cargar
  useEffect(() => {
    if (activeSections.length > 0 && !activeSection) {
      // Primera sección no-activation por defecto (o activation si es la única)
      const firstMain = activeSections.find((s) => s.id !== 'activation') || activeSections[0]
      setActiveSection(firstMain.id)
    }
  }, [activeSections.length])

  // Agrupar plan_blocks (con sus ejercicios) por sección, separando por tipo.
  // Los ejercicios de cada bloque se mantienen aislados por block_type — esto
  // es lo que evita que ejercicios de un bloque circuit/aerobic se intercalen
  // en la tabla de fuerza (bug B1 — Anto 2026-05-21).
  const blocksBySectionTyped = {}
  {
    const allGrouped = groupExercisesIntoBlocks(exercises, planBlocks)
    for (const s of activeSections) {
      const sectionBlocks = allGrouped
        .filter((b) => b.section === s.id)
        .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
      blocksBySectionTyped[s.id] = {
        strength: sectionBlocks.filter((b) => b.block_type === 'strength'),
        aerobic: sectionBlocks.filter((b) => b.block_type === 'aerobic'),
        circuit: sectionBlocks.filter((b) => b.block_type === 'circuit'),
      }
    }
  }

  // Ejercicios de FUERZA por sección: derivados de los bloques strength
  // (incluye bloques virtuales para planes viejos sin block_id, que
  // groupExercisesIntoBlocks crea como strength por default).
  const strengthExercisesBySection = {}
  for (const s of activeSections) {
    const strengthBlocks = blocksBySectionTyped[s.id]?.strength || []
    strengthExercisesBySection[s.id] = strengthBlocks
      .flatMap((b) => b.plan_exercises || [])
      .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
  }

  const totalExercises = exercises.length
  const currentSection = activeSections.find((s) => s.id === activeSection)

  const sectionColors = {
    // Identidad (2026-09-27): sin arcoíris. Los días se distinguen por
    // su nombre; el color solo marca la sección elegida (Naranja 700) y la
    // activación va en texto secundario.
    activation: 'rgb(var(--c-gray-500))',
    day_a: 'rgb(var(--c-primary-700))',
    day_b: 'rgb(var(--c-primary-700))',
    day_c: 'rgb(var(--c-primary-700))',
    day_d: 'rgb(var(--c-primary-700))',
    day_e: 'rgb(var(--c-primary-700))',
    day_f: 'rgb(var(--c-primary-700))',
    day_g: 'rgb(var(--c-primary-700))',
  }

  if (loading)
    return (
      <div className="flex justify-center py-14">
        <div className="w-8 h-8 border-4 border-primary-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )

  if (!plan)
    return (
      <div className="text-center py-14 text-gray-500 text-sm">
        {t('coach.plans.detail.notFound')}
      </div>
    )

  return (
    <>
      {showAssignModal && (
        <AssignStudentModal
          planId={id}
          planType={plan?.plan_type}
          isTemplate={plan?.is_template}
          onClose={() => setShowAssignModal(false)}
          onDone={() => {
            setShowAssignModal(false)
            fetchPlan()
          }}
        />
      )}

      {showDeleteModal && (
        <DeletePlanModal
          plan={plan}
          onClose={() => setShowDeleteModal(false)}
          onDone={handlePlanDone}
        />
      )}

      {plan.archived_at && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-gray-100 border border-gray-200 px-4 py-2.5">
          <p className="text-xs text-gray-700">
            <span className="font-semibold">{t('coach.plans.detail.archivedTitle')}</span>{' '}
            {t('coach.plans.detail.archivedBody')}
          </p>
          <button
            onClick={handleUnarchive}
            className="btn-secondary text-xs px-3 py-1.5 flex-shrink-0"
          >
            {t('coach.plans.detail.unarchive')}
          </button>
        </div>
      )}

      {/* ── Plan hero ────────────────────────────────────── */}
      <div className="plan-hero">
        {/* Fila superior */}
        <div className="plan-hero-top">
          <button onClick={() => navigate(-1)} className="plan-hero-back">
            <ArrowLeft size={15} />
          </button>
          <div className="plan-hero-info">
            <h1 className="plan-hero-title">{plan.title}</h1>
            {plan.description && <p className="plan-hero-desc">{plan.description}</p>}
            <div className="plan-hero-meta">
              <span className="plan-meta-item">
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <rect x="3" y="4" width="18" height="18" rx="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
                {t('coach.plans.detail.daysPerWeekValue', { value: plan.sessions_per_week || '—' })}
              </span>
              <span className="plan-meta-sep">·</span>
              <span className="plan-meta-item">
                {t('coach.plans.list.exercisesCount', { count: totalExercises })}
              </span>
              {plan.created_at && (
                <>
                  <span className="plan-meta-sep">·</span>
                  <span className="plan-meta-item">
                    {t('coach.plans.detail.createdOn', {
                      date: format(new Date(plan.created_at), 'dd MMM yyyy', {
                        locale: dateLocale(),
                      }),
                    })}
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="plan-hero-actions">
            <button
              onClick={() => setShowDeleteModal(true)}
              className="btn-ghost p-2 text-gray-400 hover:text-red-500"
              title={t('coach.plans.detail.deletePlanTitle')}
            >
              <Trash2 size={16} />
            </button>
            <Link
              to={`/coach/plans/${id}/edit`}
              className="btn-secondary flex items-center gap-1.5 text-sm"
            >
              <Edit2 size={13} /> {t('common.edit')}
            </Link>
            {/* B5 (24/05): se eliminó el botón "+ Agregar ejercicio" del
                header que no tenía handler (dead button). El flujo natural
                de agregar ejercicio es desde dentro de cada bloque. */}
          </div>
        </div>

        {/* Stats inline */}
        <div className="plan-stats-strip">
          <div className="plan-stat">
            <span className="plan-stat-val">{totalExercises}</span>
            <span className="plan-stat-lbl">{t('coach.plans.detail.exercises')}</span>
          </div>
          <div className="plan-stat">
            <span className="plan-stat-val">{plan.sessions_per_week || '—'}</span>
            <span className="plan-stat-lbl">{t('coach.plans.detail.statDaysPerWeek')}</span>
          </div>
          <div className="plan-stat">
            <span className="plan-stat-val">{assignments.length}</span>
            <span className="plan-stat-lbl">{t('coach.plans.detail.statPeople')}</span>
          </div>
          <div className="plan-stat">
            <span className="plan-stat-val">{activeSections.length}</span>
            <span className="plan-stat-lbl">{t('coach.plans.detail.statSections')}</span>
          </div>
        </div>
      </div>

      {/* ── Tabs principales: Estructura | Progreso ──────── */}
      <div className="flex gap-1 bg-gray-100 p-1 rounded-xl">
        <button
          onClick={() => setMainTab('structure')}
          className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
            mainTab === 'structure'
              ? 'bg-white text-gray-900 shadow-sm'
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          <LayoutGrid size={13} />
          {t('coach.plans.detail.tabStructure')}
        </button>
        <button
          onClick={() => setMainTab('progress')}
          className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
            mainTab === 'progress'
              ? 'bg-white text-gray-900 shadow-sm'
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          <TrendingUp size={13} />
          {t('coach.plans.detail.tabProgress')}
          {assignments.length > 0 && (
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                mainTab === 'progress'
                  ? 'bg-primary-100 text-primary-700'
                  : 'bg-gray-200 text-gray-500'
              }`}
            >
              {assignments.length}
            </span>
          )}
        </button>
      </div>

      {/* ── Tab: Progreso ─────────────────────────────────── */}
      {mainTab === 'progress' && (
        <ErrorBoundary variant="section" name="plan-progress" resetKey={id}>
          <PlanProgressTab planId={id} assignments={assignments} />
        </ErrorBoundary>
      )}

      {/* ── Tab: Estructura ───────────────────────────────── */}
      {mainTab === 'structure' && (
        <>
          {/* ── Alumnos asignados ─────────────────────────────── */}
          {/*
        Los botones de "Asignar / Agregar" solo se muestran cuando el plan
        es una plantilla. Las instancias personalizadas (is_template=false)
        son clones por alumno y conceptualmente no se asignan a otros: la
        RPC `assign_template_to_student` solo acepta plantillas.
      */}
          <div className="card mb-0 rounded-2xl">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-gray-700">
                <Users size={14} className="text-gray-400" />
                {t('coach.plans.detail.assignedPeople')}
              </div>
              {plan?.is_template !== false && (
                <button
                  onClick={() => setShowAssignModal(true)}
                  className="flex items-center gap-1 text-xs font-medium text-primary-600 hover:text-primary-700 transition-colors"
                >
                  <Plus size={12} /> {t('coach.plans.assign.submit')}
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {assignments.length === 0 ? (
                plan?.is_template !== false ? (
                  <button
                    onClick={() => setShowAssignModal(true)}
                    className="plan-add-student-chip"
                  >
                    <Plus size={11} /> {t('coach.plans.assign.title')}
                  </button>
                ) : (
                  <p className="text-xs text-gray-400 italic">
                    {t('coach.plans.detail.personalPlanNoAssign')}
                  </p>
                )
              ) : (
                <>
                  {assignments.map((a) => (
                    <div key={a.id} className="plan-student-chip">
                      <div className="plan-chip-avatar overflow-hidden">
                        <AvatarImage path={a.student?.avatar_url} alt={a.student?.name}>
                          {a.student?.name?.[0]?.toUpperCase()}
                        </AvatarImage>
                      </div>
                      <Link
                        to={`/coach/students/${a.student_id}`}
                        className="text-xs font-medium text-gray-700 hover:text-gray-900"
                      >
                        {a.student?.name}
                      </Link>
                      <button
                        onClick={() => removeAssignment(a.id)}
                        className="text-gray-300 hover:text-red-500 transition-colors ml-1 leading-none"
                        title={t('coach.plans.detail.unassign')}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                  {plan?.is_template !== false && (
                    <button
                      onClick={() => setShowAssignModal(true)}
                      className="plan-add-student-chip"
                    >
                      <Plus size={11} /> {t('coach.plans.detail.add')}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* ── Tabs de sección ───────────────────────────────── */}
          <div className="plan-tabs-bar">
            {activeSections.map((s) => {
              const color = sectionColors[s.id] || 'rgb(var(--c-gray-500))'
              const isActive = activeSection === s.id
              // Contar: strength = nº de ejercicios, aerobic/circuit = nº de bloques
              const typed = blocksBySectionTyped[s.id] || { strength: [], aerobic: [], circuit: [] }
              const strengthExCount = typed.strength.reduce(
                (acc, b) => acc + (b.plan_exercises?.length || 0),
                0
              )
              const count = strengthExCount + typed.aerobic.length + typed.circuit.length
              return (
                <button
                  key={s.id}
                  className={`plan-tab ${isActive ? 'plan-tab--active' : ''}`}
                  style={isActive ? { '--tab-color': color } : {}}
                  onClick={() => setActiveSection(s.id)}
                >
                  <span
                    className="plan-tab-dot"
                    style={{ background: isActive ? color : 'rgb(var(--c-gray-300))' }}
                  />
                  {s.optional && <span aria-hidden="true">⭐</span>}
                  {t(`workout.sections.${s.id}`, { defaultValue: s.label })}
                  <span
                    className={`plan-tab-count ${isActive ? 'plan-tab-count--active' : ''}`}
                    style={
                      isActive
                        ? { background: `color-mix(in srgb, ${color} 10%, transparent)`, color }
                        : {}
                    }
                  >
                    {count}
                  </span>
                </button>
              )
            })}
          </div>

          {/* ── Contenido de la sección (fuerza + aeróbico + circuito) ── */}
          {currentSection &&
            (() => {
              const typed = blocksBySectionTyped[currentSection.id] || {
                strength: [],
                aerobic: [],
                circuit: [],
              }
              const hasAerobic = typed.aerobic.length > 0
              const hasCircuit = typed.circuit.length > 0
              const strengthExercises = strengthExercisesBySection[currentSection.id] || []
              const hasStrength = strengthExercises.length > 0
              const hasAnything = hasStrength || hasAerobic || hasCircuit

              return (
                <div className="space-y-3">
                  {/* Fuerza: tabla actual */}
                  {hasStrength && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 px-1">
                        <Dumbbell size={13} className="text-gray-500" />
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                          {t('workout.strength')}
                        </span>
                      </div>
                      <ExerciseSection
                        section={currentSection}
                        exercises={strengthExercises}
                        onDelete={deleteExercise}
                        historyByEx={historyByEx}
                        durationWeeks={plan.duration_weeks}
                      />
                    </div>
                  )}

                  {/* Aeróbico: tarjetas */}
                  {hasAerobic && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 px-1">
                        <Activity size={13} className="text-niebla-700" />
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-sky-700">
                          {t('workout.aerobic')}
                        </span>
                      </div>
                      <div className="space-y-2">
                        {typed.aerobic.map((b) => (
                          <AerobicBlockSummary key={b.id} block={b} />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Circuito: tarjetas */}
                  {hasCircuit && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 px-1">
                        <Flame size={13} className="text-primary-700" />
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-primary-700">
                          {t('workout.circuit')}
                        </span>
                      </div>
                      <div className="space-y-2">
                        {typed.circuit.map((b) => (
                          <CircuitBlockSummary key={b.id} block={b} />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Vacío */}
                  {!hasAnything && (
                    <div className="plan-ex-panel py-10 text-center text-sm text-gray-400">
                      {t('coach.plans.detail.sectionEmpty')}
                    </div>
                  )}
                </div>
              )
            })()}
        </> /* fin mainTab === 'structure' */
      )}
    </>
  )
}
