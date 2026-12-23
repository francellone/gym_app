// Un mensaje del chat. Menú corto (2026-10-22): responder, listo, editar,
// copiar y borrar. La etiqueta del ejercicio filtra la conversación por él.
// Las copias guardadas antes en el plan se siguen viendo como etiquetas.

import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  MoreVertical,
  Lock,
  Pin,
  Dumbbell,
  CalendarDays,
  Pencil,
  Copy,
  Reply,
  X,
  CornerDownRight,
  CornerUpLeft,
  CheckCheck,
  Undo2,
  PartyPopper,
  ClipboardCheck,
  Trash2,
} from 'lucide-react'
import { linkKindOf } from '../chatModel'
import { linkLabel, contextLabel } from '../chatText'

const LINK_ICON = { private: Lock, exercise: Dumbbell, plan_exercise: Pin, plan_day: CalendarDays }
const LINK_CLS = {
  private: 'bg-white border border-dashed border-texto3 text-texto2',
  exercise: 'bg-gray-100 border border-gray-300 text-gray-700',
  plan_exercise: 'bg-durazno-50 border border-durazno-200 text-primary-700',
  plan_day: 'bg-durazno-50 border border-durazno-200 text-primary-700',
}

export default function ChatMessage({
  item,
  viewerRole,
  labels,
  parent,
  timeLabel,
  fmtDate,
  canManage,
  onAction,
  onUnlink,
  onEdit,
  pending = false,
  picking = false,
  onPick,
  onFilterExercise,
}) {
  const { t } = useTranslation()
  const note = item.note
  const mine = note.author_role === viewerRole
  const isPrivate = note.visibility === 'coach_private'
  const [menu, setMenu] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(note.body)
  const [saving, setSaving] = useState(false)
  const menuRef = useRef(null)

  useEffect(() => {
    if (!menu) return undefined
    const close = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenu(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menu])

  const ctx = contextLabel(t, note, labels, fmtDate)
  // v78: el ícono de la etiqueta dice sobre qué es (día, evento o ejercicio)
  const CtxIcon =
    note.context_type === 'session_day'
      ? CalendarDays
      : note.context_type === 'chat_event'
        ? PartyPopper
        : note.context_type === 'form_assignment'
          ? ClipboardCheck
          : Dumbbell
  const visibleLinks = item.links.filter(
    (l) => viewerRole === 'coach' || linkKindOf(l) !== 'private'
  )
  const ownCoachMsg = canManage && mine && viewerRole === 'coach' && !item.fromCopy
  const canReply = !mine && !isPrivate && !item.fromCopy
  const canDelete = mine && !item.fromCopy
  const planLinks = item.links.filter((l) => linkKindOf(l) !== 'private')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const canDismiss =
    viewerRole === 'coach' &&
    !mine &&
    note.author_role === 'student' &&
    (pending || note.reply_dismissed_at)
  const edited =
    note.updated_at &&
    Math.abs((Date.parse(note.updated_at) || 0) - (Date.parse(note.created_at) || 0)) > 2000

  // Deslizar a la derecha = responder; mantener apretado = menú (celular).
  // No arranca desde el borde izquierdo para no chocar con "volver" de Android.
  const gesture = useRef(null)
  const [dx, setDx] = useState(0)
  function onPointerDown(e) {
    if (e.pointerType !== 'touch' || picking) return
    const startX = e.clientX
    gesture.current = {
      x: startX,
      y: e.clientY,
      edge: startX < 28,
      moved: false,
      timer: setTimeout(() => {
        if (gesture.current && !gesture.current.moved) setMenu(true)
      }, 500),
    }
  }
  function onPointerMove(e) {
    const g = gesture.current
    if (!g) return
    const mx = e.clientX - g.x
    const my = e.clientY - g.y
    if (Math.abs(mx) > 8 || Math.abs(my) > 8) {
      g.moved = true
      clearTimeout(g.timer)
    }
    if (!g.edge && canReply && mx > 0 && Math.abs(my) < 30) setDx(Math.min(mx, 72))
  }
  function onPointerEnd() {
    const g = gesture.current
    if (g) clearTimeout(g.timer)
    if (g && !g.edge && canReply && dx > 56) onAction?.('reply', note)
    gesture.current = null
    setDx(0)
  }

  let bubble = 'bg-white border border-gray-300 rounded-bl-md'
  if (mine) bubble = 'bg-durazno-100 rounded-br-md'
  if (isPrivate) bubble = 'bg-white border-[1.5px] border-dashed border-texto3 rounded-br-md'

  async function saveEdit() {
    const body = draft.trim()
    if (!body || body === note.body) {
      setEditing(false)
      return
    }
    setSaving(true)
    const ok = await onEdit?.(note, body)
    setSaving(false)
    if (ok !== false) setEditing(false)
  }

  function act(kind) {
    setMenu(false)
    if (kind === 'edit') {
      setDraft(note.body)
      setEditing(true)
      return
    }
    if (kind === 'delete') {
      setConfirmDelete(true)
      return
    }
    if (kind === 'copy') {
      try {
        navigator.clipboard?.writeText(note.body)
      } catch {
        /* sin portapapeles */
      }
      return
    }
    onAction?.(kind, note)
  }

  return (
    <div className={`flex flex-col gap-1 ${mine ? 'items-end' : 'items-start'}`}>
      <div
        className={`relative group max-w-[85%] sm:max-w-md flex items-start gap-1 ${mine ? 'flex-row-reverse' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        style={
          dx ? { transform: `translateX(${dx}px)`, touchAction: 'pan-y' } : { touchAction: 'pan-y' }
        }
      >
        {dx > 0 && (
          <CornerUpLeft
            size={16}
            className={`absolute -left-6 top-3 ${dx > 56 ? 'text-primary-700' : 'text-texto3'}`}
            aria-hidden="true"
          />
        )}
        <div
          className={`relative rounded-2xl px-3 py-2 text-sm text-tinta min-w-0 ${bubble} ${
            picking && !isPrivate && !item.fromCopy
              ? 'cursor-pointer ring-2 ring-primary-300 hover:ring-primary-600'
              : ''
          }`}
          onClick={picking && !isPrivate && !item.fromCopy ? () => onPick?.(note) : undefined}
          role={picking && !isPrivate && !item.fromCopy ? 'button' : undefined}
        >
          {pending && (
            <span
              className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-primary-600 ring-2 ring-white"
              title={t('chat.pendingDot')}
              aria-label={t('chat.pendingDot')}
            />
          )}
          {isPrivate && (
            <p className="text-[11px] font-bold text-texto2 flex items-center gap-1 mb-0.5">
              <Lock size={11} aria-hidden="true" />
              {item.fromCopy ? t('chat.privateFromMessage') : t('chat.privateNote')}
            </p>
          )}
          {ctx &&
            (note.exercise_id && onFilterExercise && !picking ? (
              <button
                type="button"
                onClick={() => onFilterExercise(note.exercise_id)}
                className="text-[11px] font-medium text-primary-700 flex items-center gap-1 mb-0.5 break-words text-left hover:underline"
                title={t('chat.filter.byExerciseHint')}
              >
                <Dumbbell size={11} aria-hidden="true" />
                {ctx}
              </button>
            ) : (
              <p className="text-[11px] font-medium text-primary-700 flex items-center gap-1 mb-0.5 break-words">
                <CtxIcon size={11} aria-hidden="true" />
                {ctx}
              </p>
            ))}
          {parent && (
            <p className="text-xs text-texto2 border-l-2 border-gray-300 pl-2 mb-1 line-clamp-2 break-words">
              <CornerDownRight size={11} className="inline mr-1" aria-hidden="true" />
              {parent.body}
            </p>
          )}
          {editing ? (
            <div className="flex flex-col gap-1.5 w-64 max-w-full">
              <textarea
                id={`chat-edit-${note.id}`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={3}
                className="input text-sm"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  className="btn-secondary text-xs px-2 py-1"
                  onClick={() => setEditing(false)}
                >
                  {t('chat.cancel')}
                </button>
                <button
                  type="button"
                  className="btn-primary text-xs px-2 py-1"
                  disabled={saving}
                  onClick={saveEdit}
                >
                  {t('chat.save')}
                </button>
              </div>
            </div>
          ) : (
            <p className="whitespace-pre-wrap break-words">
              {/* v78: las observaciones del día viejas traen "[Día A] " adelante;
                  ahora el día va en la etiqueta. */}
              {note.context_type === 'session_day'
                ? note.body.replace(/^\[[^\]]+\]\s*/, '')
                : note.body}
            </p>
          )}
          {timeLabel && (
            <p className="text-[10.5px] text-texto3 mt-0.5 text-right">
              {timeLabel}
              {edited && !isPrivate ? ` · ${t('chat.edited')}` : ''}
            </p>
          )}
        </div>

        {canReply && !editing && !picking && (
          <button
            type="button"
            onClick={() => onAction?.('reply', note)}
            className="hidden [@media(hover:hover)]:group-hover:flex p-1 rounded-full text-texto3 hover:text-primary-700 hover:bg-durazno-50"
            aria-label={t('chat.menu.reply')}
            title={t('chat.menu.reply')}
          >
            <CornerUpLeft size={15} />
          </button>
        )}
        {(ownCoachMsg || canReply || canDelete || canDismiss) && !editing && !picking && (
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenu((v) => !v)}
              className="p-1 rounded-full text-texto3 hover:text-tinta hover:bg-gray-100"
              aria-label={t('chat.moreActions')}
              aria-expanded={menu}
            >
              <MoreVertical size={16} />
            </button>
            {menu && (
              <div
                className={`absolute z-20 top-7 ${mine ? 'right-0' : 'left-0'} w-72 bg-white border border-gray-300 rounded-xl shadow-lg p-1.5`}
              >
                {!mine && (
                  <MenuItem
                    Icon={Reply}
                    title={t('chat.menu.reply')}
                    onClick={() => act('reply')}
                  />
                )}
                {canDismiss &&
                  (note.reply_dismissed_at ? (
                    <MenuItem
                      Icon={Undo2}
                      title={t('chat.menu.undismiss')}
                      onClick={() => act('undismiss')}
                    />
                  ) : (
                    <MenuItem
                      Icon={CheckCheck}
                      title={t('chat.menu.dismiss')}
                      hint={t('chat.menu.dismissHint')}
                      onClick={() => act('dismiss')}
                    />
                  ))}
                {ownCoachMsg && (
                  <MenuItem Icon={Pencil} title={t('chat.menu.edit')} onClick={() => act('edit')} />
                )}
                <MenuItem Icon={Copy} title={t('chat.menu.copy')} onClick={() => act('copy')} />
                {canDelete && (
                  <MenuItem
                    Icon={Trash2}
                    title={t('chat.menu.delete')}
                    onClick={() => act('delete')}
                  />
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pendiente: las dos acciones a la vista, sin abrir el menú (celular). */}
      {pending && canDismiss && !note.reply_dismissed_at && !editing && !picking && (
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => onAction?.('reply', note)}
            className="inline-flex items-center gap-1 rounded-full border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-texto2 min-h-[32px]"
          >
            <CornerUpLeft size={13} aria-hidden="true" />
            {t('chat.menu.reply')}
          </button>
          <button
            type="button"
            onClick={() => onAction?.('dismiss', note)}
            className="inline-flex items-center gap-1 rounded-full border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-texto2 min-h-[32px]"
            title={t('chat.menu.dismiss')}
          >
            <CheckCheck size={13} aria-hidden="true" />
            {t('chat.listo')}
          </button>
        </div>
      )}

      {confirmDelete && (
        <div
          className={`flex flex-wrap items-center gap-1.5 text-xs max-w-[90%] ${mine ? 'justify-end' : ''}`}
          role="alertdialog"
          aria-label={t('chat.delete.question')}
        >
          <span className="text-tinta font-medium">{t('chat.delete.question')}</span>
          <button
            type="button"
            className="btn-secondary text-xs px-2 py-1"
            onClick={() => setConfirmDelete(false)}
          >
            {t('chat.cancel')}
          </button>
          {planLinks.length > 0 ? (
            <>
              <button
                type="button"
                className="btn-secondary text-xs px-2 py-1"
                onClick={() => {
                  setConfirmDelete(false)
                  onAction?.('delete', note, { withCopies: false })
                }}
              >
                {t('chat.delete.onlyChat')}
              </button>
              <button
                type="button"
                className="text-xs px-2 py-1 rounded-boton bg-red-700 text-white font-bold"
                onClick={() => {
                  setConfirmDelete(false)
                  onAction?.('delete', note, { withCopies: true })
                }}
              >
                {t('chat.delete.alsoPlan')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="text-xs px-2 py-1 rounded-boton bg-red-700 text-white font-bold"
              onClick={() => {
                setConfirmDelete(false)
                onAction?.('delete', note, { withCopies: true })
              }}
            >
              {t('chat.delete.confirm')}
            </button>
          )}
        </div>
      )}

      {visibleLinks.length > 0 && (
        <div
          className={`flex flex-wrap gap-1.5 max-w-[90%] ${mine ? 'justify-end' : 'justify-start'}`}
        >
          {visibleLinks.map((l) => {
            const kind = linkKindOf(l)
            const Icon = LINK_ICON[kind] || Pin
            return (
              <span
                key={l.id}
                className={`inline-flex items-center gap-1 text-[11px] font-medium rounded-lg px-2 py-0.5 ${LINK_CLS[kind] || ''}`}
              >
                <Icon size={11} aria-hidden="true" />
                <span className="break-words">{linkLabel(t, l, labels, viewerRole)}</span>
                {viewerRole === 'coach' && canManage && (
                  <button
                    type="button"
                    onClick={() => onUnlink?.(l)}
                    className="ml-0.5 rounded hover:bg-black/5"
                    aria-label={t('chat.link.remove')}
                    title={t('chat.link.remove')}
                  >
                    <X size={11} />
                  </button>
                )}
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

function MenuItem({ Icon, title, hint, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-start gap-2.5 text-left px-2.5 py-2 rounded-lg hover:bg-durazno-50"
    >
      <Icon size={15} className="mt-0.5 text-texto2 flex-shrink-0" aria-hidden="true" />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-tinta">{title}</span>
        {hint && <span className="block text-[11.5px] text-texto2">{hint}</span>}
      </span>
    </button>
  )
}
