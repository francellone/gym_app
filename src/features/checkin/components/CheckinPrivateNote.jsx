/**
 * Nota privada de la coach sobre un check-in (v93).
 *
 * Es una nota 'coach_private' como las del chat, enlazada al envío: la
 * persona nunca la ve. Una por check-in: se edita en el lugar y, si se deja
 * vacía, se borra.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import {
  createNote,
  getOrCreateThreadForStudent,
  softDeleteNote,
  updateNote,
} from '@/features/notes/api'

export async function savePrivateNote({ coachId, studentId, assignmentId, existing, body }) {
  const clean = String(body || '').trim()
  if (existing?.id) {
    if (!clean) {
      const { error } = await softDeleteNote(existing.id)
      return { note: null, error }
    }
    const { data, error } = await updateNote(existing.id, { body: clean })
    return { note: error ? existing : { ...existing, ...(data || {}), body: clean }, error }
  }
  if (!clean) return { note: null, error: null }
  const thread = await getOrCreateThreadForStudent(studentId, coachId)
  if (thread.error || !thread.data) return { note: null, error: thread.error || true }
  const { data, error } = await createNote({
    threadId: thread.data,
    body: clean,
    visibility: 'coach_private',
    contextType: 'form_assignment',
    contextId: assignmentId,
    authorId: coachId,
    authorRole: 'coach',
  })
  return { note: data || null, error }
}

export default function CheckinPrivateNote({ coachId, row, onSaved }) {
  const { t } = useTranslation()
  const existing = row.privateNote
  const [draft, setDraft] = useState(existing?.body || '')
  const [status, setStatus] = useState('idle') // idle | saving | saved | error
  const inputId = `checkin-note-${row.assignmentId}`
  const dirty = draft.trim() !== (existing?.body || '').trim()

  async function save() {
    setStatus('saving')
    const { note, error } = await savePrivateNote({
      coachId,
      studentId: row.studentId,
      assignmentId: row.assignmentId,
      existing,
      body: draft,
    })
    if (error) {
      setStatus('error')
      return
    }
    onSaved?.(row.assignmentId, note)
    setStatus('saved')
  }

  return (
    <div className="bg-amber-100 rounded-recuadro px-3.5 py-3 space-y-2">
      <label
        htmlFor={inputId}
        className="flex items-center gap-1.5 text-sm font-bold text-amber-800"
      >
        <Lock size={14} aria-hidden="true" />
        {t('checkin.grid.note.title')}
      </label>
      <textarea
        id={inputId}
        rows={2}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value)
          setStatus('idle')
        }}
        placeholder={t('checkin.grid.note.placeholder')}
        className="input"
      />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={!dirty || status === 'saving' || !coachId}
          className="btn-secondary text-sm !py-2 disabled:opacity-50"
        >
          {status === 'saving' ? t('checkin.grid.note.saving') : t('checkin.grid.note.save')}
        </button>
        <span
          className={`text-xs ${status === 'error' ? 'text-red-700' : 'text-amber-800'}`}
          role={status === 'error' ? 'alert' : 'status'}
        >
          {status === 'saved' && t('checkin.grid.note.saved')}
          {status === 'error' && t('checkin.grid.note.error')}
          {status !== 'saved' && status !== 'error' && t('checkin.grid.note.hint')}
        </span>
      </div>
    </div>
  )
}
