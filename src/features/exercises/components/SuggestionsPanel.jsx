import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lightbulb, Check, X, AlertTriangle, Undo2 } from 'lucide-react'
import ExerciseThumb from '../images/ExerciseThumb'
import {
  IMAGE_KEY,
  PENDING,
  comparisonRows,
  copySuggestedImage,
  fetchExerciseReach,
  removeImageQuietly,
  decideSuggestion,
  defaultSelection,
  displayValue,
  fetchSuggestions,
  fieldLabelKey,
  withdrawSuggestion,
} from '../suggestions'

// ============================================================
// Sugerencias (v85) — arriba de Ejercicios.
// "Para revisar": las que me hicieron sobre mis ejercicios; apruebo todo,
// una parte o nada. "Enviadas": las mías, con su estado.
// No se muestra si no hay ninguna de ningún lado.
// initialTab: 'received' | 'sent' (desde la campanita).
// onApplied: se aprobó algo → la biblioteca recarga.
// ============================================================
export default function SuggestionsPanel({ initialTab = null, refreshKey = 0, onApplied }) {
  const { t } = useTranslation()
  const [received, setReceived] = useState(null)
  const [sent, setSent] = useState(null)
  const [tab, setTab] = useState(initialTab)
  const [loadError, setLoadError] = useState(false)
  const ref = useRef(null)

  const load = useCallback(async () => {
    try {
      const [r, s] = await Promise.all([fetchSuggestions('owner'), fetchSuggestions('author')])
      setReceived(r)
      setSent(s)
      setLoadError(false)
    } catch (e) {
      console.error('[SuggestionsPanel]', e)
      setLoadError(true)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load, refreshKey])

  useEffect(() => {
    if (initialTab && received && ref.current?.scrollIntoView) {
      ref.current.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }
  }, [initialTab, received])

  if (loadError || !received || !sent) return null
  if (received.length === 0 && sent.length === 0) return null

  const pendingReceived = received.filter((s) => s.status === PENDING).length
  const pendingSent = sent.filter((s) => s.status === PENDING).length
  const activeTab = tab || (received.length > 0 ? 'received' : 'sent')
  const list = activeTab === 'received' ? received : sent

  return (
    <div ref={ref} className="card space-y-3" id="sugerencias">
      <div className="flex items-center gap-2">
        <Lightbulb size={18} className="text-primary-600" aria-hidden="true" />
        <p className="font-semibold text-tinta text-sm">{t('coach.exercises.suggestions.title')}</p>
      </div>
      <div className="flex gap-2" role="tablist">
        {received.length > 0 && (
          <TabButton active={activeTab === 'received'} onClick={() => setTab('received')}>
            {t('coach.exercises.suggestions.tabReceived', { count: pendingReceived })}
          </TabButton>
        )}
        {sent.length > 0 && (
          <TabButton active={activeTab === 'sent'} onClick={() => setTab('sent')}>
            {t('coach.exercises.suggestions.tabSent', { count: pendingSent })}
          </TabButton>
        )}
      </div>

      <div className="space-y-3">
        {list.map((s) =>
          activeTab === 'received' ? (
            <ReceivedCard
              key={s.id}
              suggestion={s}
              onDone={(applied) => {
                load()
                if (applied) onApplied?.()
              }}
            />
          ) : (
            <SentCard key={s.id} suggestion={s} onDone={load} />
          )
        )}
      </div>
    </div>
  )
}

function TabButton({ active, onClick, children }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
        active
          ? 'bg-durazno-50 border-durazno-200 text-primary-700'
          : 'bg-white border-gray-200 text-gray-500 hover:bg-gray-50'
      }`}
    >
      {children}
    </button>
  )
}

function StatusBadge({ status }) {
  const { t } = useTranslation()
  const tone = {
    pending: 'bg-amber-100 text-amber-700',
    approved: 'bg-green-100 text-green-700',
    partially_approved: 'bg-green-100 text-green-700',
    rejected: 'bg-gray-200 text-gray-700',
    withdrawn: 'bg-gray-100 text-gray-500',
  }[status]
  return (
    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${tone}`}>
      {t(`coach.exercises.suggestions.status.${status}`)}
    </span>
  )
}

// v86: la imagen se muestra como miniatura (o "(vacío)" si no hay)
function FieldValue({ field, value }) {
  const { t } = useTranslation()
  if (field === IMAGE_KEY) {
    return value ? (
      <span className="inline-block align-middle mt-1">
        <ExerciseThumb path={value} name="" size={56} />
      </span>
    ) : (
      <>{t('coach.exercises.suggestions.empty')}</>
    )
  }
  return <>{displayValue(field, value, t)}</>
}

function ReceivedCard({ suggestion: s, onDone }) {
  const { t } = useTranslation()
  const rows = comparisonRows(s)
  const [selected, setSelected] = useState(() => defaultSelection(s))
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const pending = s.status === PENDING
  // v87: alcance del cambio de nombre (se pide una vez, al tildar el nombre)
  const nameSelected = pending && selected.includes('name')
  const [reach, setReach] = useState(undefined)
  useEffect(() => {
    if (!nameSelected || reach !== undefined) return
    let alive = true
    fetchExerciseReach(s.exercise_id)
      .then((r) => alive && setReach(r))
      .catch(() => alive && setReach(null))
    return () => {
      alive = false
    }
  }, [nameSelected, reach, s.exercise_id])

  const toggle = (key) =>
    setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))

  async function decide(fields) {
    setBusy(true)
    setError(false)
    const suggestedImage = s.proposed?.[IMAGE_KEY] || null
    const approvingImage = fields.includes(IMAGE_KEY)
    let copied = null
    try {
      // v86: la imagen aprobada se copia primero a la carpeta del ejercicio.
      if (approvingImage && suggestedImage) {
        copied = await copySuggestedImage(suggestedImage, s.exercise_id)
      }
      await decideSuggestion(s.id, fields, note.trim(), copied)
      // Limpieza: la original sugerida ya no hace falta; la imagen anterior del
      // ejercicio tampoco si se reemplazó o se quitó.
      if (suggestedImage) removeImageQuietly(suggestedImage)
      if (approvingImage) removeImageQuietly(s.current_values?.[IMAGE_KEY] || null)
      onDone(fields.length > 0)
    } catch (e) {
      console.error('[SuggestionsPanel] decide', e)
      if (copied) removeImageQuietly(copied)
      setError(true)
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-gray-200 p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-tinta break-words">{s.exercise_name}</p>
          <p className="text-xs text-texto2">
            {t('coach.exercises.suggestions.fromAuthor', {
              name: s.author_name || t('coach.exercises.suggestions.someone'),
            })}
          </p>
        </div>
        <StatusBadge status={s.status} />
      </div>
      <p className="text-xs text-gray-700 bg-gray-50 rounded-lg px-2 py-1.5 break-words">
        «{s.message}»
      </p>

      <ul className="space-y-2">
        {rows.map((r) => {
          const applied = (s.applied_fields || []).includes(r.key)
          return (
            <li key={r.key} className="text-xs">
              <label className={`flex items-start gap-2 ${pending ? 'cursor-pointer' : ''}`}>
                {pending ? (
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-primary-600 flex-shrink-0"
                    checked={selected.includes(r.key)}
                    onChange={() => toggle(r.key)}
                    aria-label={t(fieldLabelKey(r.key) || r.key)}
                  />
                ) : (
                  <span className="mt-0.5 w-4 flex-shrink-0" aria-hidden="true">
                    {applied ? <Check size={14} className="text-green-600" /> : null}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-tinta">{t(fieldLabelKey(r.key) || r.key)}</span>
                  {r.conflict && (
                    <span className="ml-1.5 inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700">
                      <AlertTriangle size={10} aria-hidden="true" />
                      {t('coach.exercises.suggestions.conflict')}
                    </span>
                  )}
                  <span className="block text-texto2 break-words">
                    {t('coach.exercises.suggestions.now')}:{' '}
                    <FieldValue field={r.key} value={r.current} />
                  </span>
                  {r.conflict && (
                    <span className="block text-texto3 break-words">
                      {t('coach.exercises.suggestions.whenSuggested')}:{' '}
                      <FieldValue field={r.key} value={r.before} />
                    </span>
                  )}
                  <span className="block text-primary-700 break-words">
                    {t('coach.exercises.suggestions.proposed')}:{' '}
                    <FieldValue field={r.key} value={r.proposed} />
                  </span>
                </span>
              </label>
            </li>
          )
        })}
      </ul>

      {nameSelected && (
        <p className="text-[11px] text-amber-700 bg-amber-50 rounded-lg px-2 py-1.5">
          {t('coach.exercises.suggestions.nameWarning')}
          {reach && (
            <span className="block mt-0.5 font-medium">
              {t('coach.exercises.suggestions.reach', {
                people: t('coach.exercises.suggestions.reachPeople', { count: reach.people }),
                plans: t('coach.exercises.suggestions.reachPlans', { count: reach.plans }),
              })}
              {reach.other_coaches > 0 &&
                ' ' +
                  t('coach.exercises.suggestions.reachOtherCoaches', {
                    count: reach.other_coaches,
                  })}
            </span>
          )}
        </p>
      )}

      {pending ? (
        <>
          <textarea
            className="input resize-none text-xs"
            rows={2}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('coach.exercises.suggestions.notePlaceholder')}
            aria-label={t('coach.exercises.suggestions.notePlaceholder')}
          />
          {error && (
            <p role="alert" className="text-xs text-red-600">
              {t('coach.exercises.suggestions.decideError')}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => decide([])}
              disabled={busy}
              className="btn-secondary flex-1 text-xs flex items-center justify-center gap-1"
            >
              <X size={13} /> {t('coach.exercises.suggestions.reject')}
            </button>
            <button
              type="button"
              onClick={() => decide(selected)}
              disabled={busy || selected.length === 0}
              className="btn-primary flex-1 text-xs flex items-center justify-center gap-1 disabled:opacity-50"
            >
              <Check size={13} />
              {t('coach.exercises.suggestions.approveCount', { count: selected.length })}
            </button>
          </div>
        </>
      ) : (
        s.decision_note && (
          <p className="text-xs text-texto2 break-words">
            {t('coach.exercises.suggestions.yourNote')}: {s.decision_note}
          </p>
        )
      )}
    </div>
  )
}

function SentCard({ suggestion: s, onDone }) {
  const { t } = useTranslation()
  const rows = comparisonRows(s)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const pending = s.status === PENDING

  async function withdraw() {
    setBusy(true)
    setError(false)
    try {
      await withdrawSuggestion(s.id)
      removeImageQuietly(s.proposed?.[IMAGE_KEY] || null)
      onDone()
    } catch (e) {
      console.error('[SuggestionsPanel] withdraw', e)
      setError(true)
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-gray-200 p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-tinta break-words">{s.exercise_name}</p>
          <p className="text-xs text-texto2">
            {t('coach.exercises.suggestions.toOwner', { name: s.owner_name || '' })}
          </p>
        </div>
        <StatusBadge status={s.status} />
      </div>
      <ul className="space-y-1">
        {rows.map((r) => {
          const applied = (s.applied_fields || []).includes(r.key)
          return (
            <li key={r.key} className="text-xs flex items-start gap-1.5">
              <span className="mt-0.5 w-3.5 flex-shrink-0" aria-hidden="true">
                {applied ? <Check size={12} className="text-green-600" /> : null}
              </span>
              <span className="min-w-0 break-words">
                <span className="font-medium text-tinta">{t(fieldLabelKey(r.key) || r.key)}</span>:{' '}
                <FieldValue field={r.key} value={r.proposed} />
              </span>
            </li>
          )
        })}
      </ul>
      {s.decision_note && (
        <p className="text-xs text-texto2 break-words">
          {t('coach.exercises.suggestions.ownerNote')}: {s.decision_note}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {t('coach.exercises.suggestions.withdrawError')}
        </p>
      )}
      {pending && (
        <button
          type="button"
          onClick={withdraw}
          disabled={busy}
          className="btn-ghost text-xs flex items-center gap-1 text-texto2"
        >
          <Undo2 size={13} /> {t('coach.exercises.suggestions.withdraw')}
        </button>
      )}
    </div>
  )
}
