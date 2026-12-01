import { useEffect, useState } from 'react'
import ErrorBoundary from '@/components/errors/ErrorBoundary'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'
import { savePreferredView } from '@/features/auth/viewMode'
import { useAuth } from '@/features/auth/AuthContext'
import { ArrowLeft, ClipboardEdit, FileBarChart, FileHeart, MessagesSquare } from 'lucide-react'
import { LEVEL_LABELS, MODALITY_LABELS } from '../helpers'
import { getPaymentStatus, getPlanStatus, PAYMENT_STATUS, PLAN_STATUS } from '../status'

// ── Tabs ────────────────────────────────────────────────────
import StudentInfoTab from '../tabs/StudentInfoTab'
import StudentDayTalliesCard from '../components/StudentDayTalliesCard'
import StudentPlansTab from '@/features/plans/pages/StudentPlansTab'
import StudentProgressTab from '../tabs/StudentProgressTab'
import StudentLogsTab from '../tabs/StudentLogsTab'
import StudentHistoryTab from '../tabs/StudentHistoryTab'
import StudentEvaluationsTab from '@/features/evaluations/pages/StudentEvaluationsTab'
import StudentWellbeingTab from '@/features/wellbeing/pages/StudentWellbeingTab'
import StudentActivitiesTab from '@/features/activities/pages/StudentActivitiesTab'
import StudentFormsTab from '../tabs/StudentFormsTab'
import WeeklyCheckinToggle from '@/features/checkin/components/WeeklyCheckinToggle'
import { useNoteThreadUnread } from '@/features/notes/hooks/useNoteThreadUnread'
import { fetchNoteThreads } from '@/features/notes/api'
import { attachNoteThreads } from '@/features/notes/notePreview'
import AvatarImage from '@/features/avatars/AvatarImage'

const TABS = [
  { id: 'info', labelKey: 'coach.students.detail.tabs.info' },
  { id: 'plans', labelKey: 'coach.students.detail.tabs.plans' },
  { id: 'evaluaciones', labelKey: 'coach.students.detail.tabs.evaluations' },
  { id: 'formularios', labelKey: 'coach.students.detail.tabs.forms' },
  { id: 'wellbeing', labelKey: 'coach.students.detail.tabs.wellbeing' },
  { id: 'actividad', labelKey: 'coach.students.detail.tabs.activity' },
  { id: 'progress', labelKey: 'coach.students.detail.tabs.progress' },
  { id: 'logs', labelKey: 'coach.students.detail.tabs.logs' },
  { id: 'history', labelKey: 'coach.students.detail.tabs.history' },
]

// v71: pestañas que no aplican a la ficha propia de la coach
// v75: la pestaña Notas pasó a la sección Chat (botón "Abrir chat" arriba).
const SELF_HIDDEN_TABS = new Set(['info', 'formularios'])

// ─────────────────────────────────────────────────────────────
// StudentDetailPage — orquestador
//
// Responsabilidades:
//   - Carga de datos del alumno (perfil + datos relacionados)
//   - Distribución de datos a cada tab como props
//   - Renderizado del header y nav de tabs
// ─────────────────────────────────────────────────────────────
export default function StudentDetailPage() {
  const { id } = useParams()
  const { profile } = useAuth()
  const { t } = useTranslation()
  const navigate = useNavigate()
  // ?tab=notas permite deep-linkear a una pestaña concreta (usado por la
  // campana de notificaciones al clickear una notif de nota del alumno).
  // Se valida contra TABS para evitar tabs inexistentes vía URL.
  const [searchParams] = useSearchParams()
  // v71: la ficha propia ("Yo") de la coach que también entrena no tiene
  // datos de alta, formularios ni hilo con coach: esas pestañas se ocultan.
  const isSelf = Boolean(profile?.id) && id === profile.id
  const tabs = isSelf ? TABS.filter((tb) => !SELF_HIDDEN_TABS.has(tb.id)) : TABS
  const initialTab = (() => {
    const fromUrl = searchParams.get('tab')
    if (tabs.some((tb) => tb.id === fromUrl)) return fromUrl
    return isSelf ? 'plans' : 'info'
  })()

  const [student, setStudent] = useState(null)
  const [assignments, setAssignments] = useState([])
  const [logs, setLogs] = useState([])
  const [blockLogs, setBlockLogs] = useState([])
  const [allPlans, setAllPlans] = useState([])
  const [editHistory, setEditHistory] = useState([])
  const [formAssignment, setFormAssignment] = useState(null)
  const [formSubmission, setFormSubmission] = useState(null)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState(initialTab)

  // Badge de no-leídas del botón "Abrir chat" (coach side)
  const { count: notesUnread } = useNoteThreadUnread(id, 'coach')

  // v75: los enlaces viejos a ?tab=notas abren el chat de la persona
  useEffect(() => {
    if (searchParams.get('tab') === 'notas') navigate(`/coach/chat/${id}`, { replace: true })
  }, [searchParams, id, navigate])

  useEffect(() => {
    fetchStudentData()
  }, [id])

  async function fetchStudentData() {
    try {
      const [
        studentRes,
        assignmentsRes,
        logsRes,
        blockLogsRes,
        plansRes,
        historyRes,
        formAssignmentRes,
        formSubmissionRes,
      ] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', id).single(),
        // Traemos status, plan_type denormalizado, linked_assignment_id
        // y replaced_by_assignment_id para que las pestañas Planes y
        // Evaluaciones puedan mostrar estados, vínculos y reemplazos.
        supabase
          .from('plan_assignments')
          .select('*, plan:plans!plan_id(*)')
          .eq('student_id', id)
          .order('created_at', { ascending: false }),
        supabase
          .from('workout_logs')
          .select(
            `
            *,
            plan_exercise:plan_exercises!plan_exercise_id(
              block_label, section,
              exercise:exercises!exercise_id(name, muscle_group)
            )
          `
          )
          .eq('student_id', id)
          .order('logged_date', { ascending: false })
          .limit(50),
        // v53 — los bloques aeróbicos / circuito registran en workout_block_logs;
        // la pestaña Registros los intercala por fecha con los de fuerza.
        supabase
          .from('workout_block_logs')
          .select(
            `
            *,
            exercise:exercises!exercise_id(name),
            block:plan_blocks!plan_block_id(title, block_type, aerobic_zone, aerobic_total_minutes, circuit_type, circuit_rounds, circuit_total_minutes)
          `
          )
          .eq('student_id', id)
          .order('logged_date', { ascending: false })
          .limit(50),
        // Incluimos is_template para que las pestañas Planes y Evaluaciones
        // puedan filtrar la biblioteca: el back rechaza asignar plan instancias
        // como plantillas, y al revés. Solo se asignan plantillas vía RPC
        // assign_template_to_student (ver assignmentHelpers.assignTemplateToStudent).
        supabase
          .from('plans')
          .select('id, title, plan_type, parent_plan_id, is_template')
          .is('archived_at', null) // v47: los archivados no se asignan
          .order('title'),
        supabase
          .from('student_edit_history')
          .select('*')
          .eq('student_id', id)
          .order('changed_at', { ascending: false })
          .limit(100),
        supabase
          .from('intake_form_assignments')
          .select('*')
          .eq('student_id', id)
          // Es el intake de la pestaña Info: sin este filtro, un check-in
          // semanal o un seguimiento más nuevo tapaba al intake.
          .eq('form_kind', 'intake')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('intake_form_submissions')
          .select('*')
          .eq('student_id', id)
          .order('submitted_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ])

      setStudent(studentRes.data)
      setAssignments(assignmentsRes.data || [])

      // Round 2a: traer body de notas mirror y mergear con los logs
      // para que las vistas legacy (StudentLogsTab, StudentProgressTableView)
      // sigan funcionando cuando dropeemos workout_logs.notes en round 2b.
      // Mientras tanto, prefer mirror.body sobre log.notes si existe.
      const rawLogs = logsRes.data || []
      const logIds = rawLogs.map((l) => l.id)
      const logThreads = await fetchNoteThreads({
        contextType: 'workout_log',
        contextIds: logIds,
        viewerRole: 'coach',
      })
      const logsWithMirror = attachNoteThreads(rawLogs, logThreads)
      setLogs(logsWithMirror)

      if (blockLogsRes.error) console.error('[StudentDetailPage] block logs', blockLogsRes.error)
      const rawBlockLogs = blockLogsRes.data || []
      const blockThreads = await fetchNoteThreads({
        contextType: 'workout_block_log',
        contextIds: rawBlockLogs.map((b) => b.id),
        viewerRole: 'coach',
      })
      setBlockLogs(attachNoteThreads(rawBlockLogs, blockThreads, { keepLegacy: false }))
      setAllPlans(plansRes.data || [])
      setEditHistory(historyRes.data || [])
      setFormAssignment(formAssignmentRes.data || null)
      setFormSubmission(formSubmissionRes.data || null)
    } catch (err) {
      console.error('[StudentDetailPage]', err)
    } finally {
      setLoading(false)
    }
  }

  // ── Loading ─────────────────────────────────────────────
  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <div className="w-8 h-8 border-4 border-primary-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (!student) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-500">{t('coach.students.detail.notFound')}</p>
      </div>
    )
  }

  // ── Datos derivados para el header ──────────────────────
  const initials = student.name
    ?.split(' ')
    .map((n) => n[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
  const paymentStatus = getPaymentStatus(student)
  const planStatus = getPlanStatus(assignments)
  const paymentConfig = PAYMENT_STATUS[paymentStatus]
  const planConfig = PLAN_STATUS[planStatus]

  // ── Render ──────────────────────────────────────────────
  return (
    <div className="space-y-5 max-w-2xl">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button onClick={() => navigate(-1)} className="btn-ghost p-2">
          <ArrowLeft size={20} />
        </button>
        <h1 className="text-xl font-bold text-gray-900 truncate flex-1 flex items-center gap-2">
          <span className="truncate">{student.name}</span>
          {/* v40: perfil inactivo — no aparece en lista default, calendario ni alertas */}
          {student.active === false && (
            <span className="badge bg-gray-200 text-gray-600 text-xs shrink-0">
              {t('coach.students.activeStatus.inactive')}
            </span>
          )}
        </h1>
        {/* v33 — registrar entrenamiento en nombre del alumno (modo coach).
            Queda auditado en el back: logged_by = coach, source = 'coach'. */}
        <button
          onClick={() => navigate(`/coach/students/${id}/informe`)}
          className="btn-secondary flex items-center gap-1.5 text-sm px-3 py-2 flex-shrink-0"
          title={t('coach.students.detail.reportTitle')}
        >
          <FileBarChart size={16} />
          {t('coach.students.detail.report')}
        </button>
        {!isSelf && (
          <button
            onClick={() => navigate(`/coach/students/${id}/informe-cliente`)}
            className="btn-secondary flex items-center gap-1.5 text-sm px-3 py-2 flex-shrink-0"
            title={t('coach.students.detail.clientReportTitle')}
          >
            <FileHeart size={16} />
            {t('coach.students.detail.clientReport')}
          </button>
        )}
        {!isSelf && (
          <button
            onClick={() => navigate(`/coach/chat/${id}`)}
            className="btn-secondary relative flex items-center gap-1.5 text-sm px-3 py-2 flex-shrink-0"
          >
            <MessagesSquare size={16} />
            {t('coach.chat.openChat')}
            {notesUnread > 0 && (
              <span
                className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 bg-primary-700 text-white text-[10px] font-bold rounded-full leading-none"
                title={t('coach.students.detail.unread', { count: notesUnread })}
              >
                {notesUnread > 9 ? '9+' : notesUnread}
              </span>
            )}
          </button>
        )}
        <button
          onClick={() => {
            // "Yo": se entrena desde "Mi entrenamiento", no en modo coach
            if (isSelf) {
              savePreferredView('student')
              navigate('/student/workout')
            } else navigate(`/coach/students/${id}/workout`)
          }}
          className="btn-primary flex items-center gap-1.5 text-sm px-3 py-2 flex-shrink-0"
        >
          <ClipboardEdit size={16} />
          {t('coach.students.detail.logWorkout')}
        </button>
      </div>

      {/* Tarjeta de perfil */}
      <div className="card">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 bg-durazno-100 rounded-full flex items-center justify-center flex-shrink-0 overflow-hidden">
            <AvatarImage path={student.avatar_url} alt={student.name}>
              <span className="text-primary-700 font-bold text-xl">{initials}</span>
            </AvatarImage>
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="font-bold text-gray-900 text-lg">{student.name}</h2>
            <p className="text-sm text-gray-500">{student.email}</p>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              {student.level && (
                <span className="badge bg-primary-100 text-primary-700 capitalize">
                  {LEVEL_LABELS[student.level]
                    ? t(`coach.students.levelOptions.${student.level}`)
                    : student.level}
                </span>
              )}
              {student.goal && (
                <span className="badge bg-gray-100 text-gray-600 truncate max-w-40">
                  {student.goal}
                </span>
              )}
              {/* v33: modalidad — solo se muestra si no es la default online */}
              {student.modality && student.modality !== 'online' && (
                <span className="badge bg-violet-100 text-violet-700">
                  {MODALITY_LABELS[student.modality]
                    ? t(`coach.students.modalityOptions.${student.modality}`)
                    : student.modality}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Stats rápidos */}
        <div className="grid grid-cols-3 gap-3 mt-4 pt-4 border-t border-gray-100">
          <div className="text-center">
            <p className="text-lg font-bold text-gray-900">{student.weight_kg || '—'}</p>
            <p className="text-xs text-gray-500">{t('coach.students.fields.weight_kg')}</p>
          </div>
          <div className="text-center">
            <p className="text-lg font-bold text-gray-900">{student.weekly_frequency || '—'}</p>
            <p className="text-xs text-gray-500">{t('coach.students.detail.daysPerWeek')}</p>
          </div>
          <div className="text-center">
            <p className="text-lg font-bold text-gray-900">{logs.length}</p>
            <p className="text-xs text-gray-500">{t('coach.students.detail.logsCount')}</p>
          </div>
        </div>

        {/* Badges de estado de gestión */}
        <div className="flex items-center gap-2 mt-3 pt-3 border-t border-gray-100">
          <span className={`badge text-xs flex items-center gap-1 ${planConfig.badgeClass}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${planConfig.dotClass}`} />
            {t(planConfig.labelKey)}
          </span>
          <span className={`badge text-xs flex items-center gap-1 ${paymentConfig.badgeClass}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${paymentConfig.dotClass}`} />
            {t(paymentConfig.labelKey)}
          </span>
        </div>
      </div>

      {/* Q2 — Tildes de días del plan activo (visible siempre, arriba de los tabs) */}
      <StudentDayTalliesCard
        studentId={id}
        activeAssignment={assignments.find(
          (a) =>
            a.status === 'active' && (a.plan_type || a.plan?.plan_type || 'training') === 'training'
        )}
      />

      {/* Tabs de navegación */}
      <div className="flex gap-2 flex-wrap">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`chip relative ${activeTab === tab.id ? 'chip-on' : 'hover:text-tinta'}`}
          >
            {t(tab.labelKey)}
            {tab.id === 'history' && editHistory.length > 0 && (
              <span className="ml-1 text-xs text-gray-400">({editHistory.length})</span>
            )}
          </button>
        ))}
      </div>

      {/* ── Contenido de cada tab ── */}
      {/* Si una pestaña falla, el error queda en la pestaña (ErrorBoundary). */}
      <ErrorBoundary variant="section" name="student-tab" resetKey={`${id}:${activeTab}`}>
        {activeTab === 'info' && (
          <StudentInfoTab
            student={student}
            studentId={id}
            coachId={profile.id}
            formAssignment={formAssignment}
            formSubmission={formSubmission}
            assignments={assignments}
            onRefresh={fetchStudentData}
            onOpenNotesTab={() => navigate(`/coach/chat/${id}`)}
            onOpenPlansTab={() => setActiveTab('plans')}
          />
        )}

        {activeTab === 'plans' && (
          <StudentPlansTab
            assignments={assignments}
            allPlans={allPlans}
            studentId={id}
            onRefresh={fetchStudentData}
          />
        )}

        {activeTab === 'evaluaciones' && (
          <StudentEvaluationsTab
            studentId={id}
            assignments={assignments}
            allPlans={allPlans}
            onRefresh={fetchStudentData}
          />
        )}

        {activeTab === 'formularios' && (
          <>
            <WeeklyCheckinToggle
              key={id}
              studentId={id}
              enabled={student?.weekly_checkin_enabled}
            />
            <StudentFormsTab studentId={id} />
          </>
        )}

        {activeTab === 'wellbeing' && <StudentWellbeingTab studentId={id} />}

        {activeTab === 'actividad' && <StudentActivitiesTab studentId={id} />}

        {activeTab === 'progress' && <StudentProgressTab studentId={id} />}

        {activeTab === 'logs' && <StudentLogsTab logs={logs} blockLogs={blockLogs} />}

        {activeTab === 'history' && <StudentHistoryTab editHistory={editHistory} />}
      </ErrorBoundary>
    </div>
  )
}
