import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X, Send, AlertCircle } from 'lucide-react'
import { WEIGHT_MODES_LOGGABLE } from '@/features/plans/helpers'
import { useAuth } from '@/features/auth/AuthContext'
import ExerciseImageField from '../images/ExerciseImageField'
import {
  IMAGE_KEY,
  SUGGEST_FIELDS,
  buildProposal,
  imageChangeKind,
  initialSuggestForm,
  removeImageQuietly,
  suggestExerciseChange,
  uploadSuggestedImage,
} from '../suggestions'

// ============================================================
// Sugerir un cambio sobre un ejercicio de otra biblioteca (v85).
// Mismo vocabulario que el formulario de edición, pero solo los campos que
// se pueden sugerir y con un "por qué" obligatorio. Se manda solo lo que
// cambió; volver a sugerir reemplaza la sugerencia pendiente.
// ============================================================
export default function SuggestChangeModal({ exercise, ownerName, onClose, onSent }) {
  const { t } = useTranslation()
  const { profile } = useAuth()
  const [form, setForm] = useState(() => initialSuggestForm(exercise))
  // v86: imagen sugerida (null | { blob } | 'remove'), se sube recién al enviar
  const [image, setImage] = useState(null)
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(null)

  const proposal = buildProposal(exercise, form)
  const imageKind = imageChangeKind(exercise, image)
  const changed = Object.keys(proposal).length + (imageKind ? 1 : 0)
  const canSend = changed > 0 && message.trim() !== '' && !sending

  const set = (key, value) => setForm((p) => ({ ...p, [key]: value }))

  async function send() {
    if (!canSend) return
    setSending(true)
    setError(null)
    let uploaded = null
    try {
      const full = { ...proposal }
      if (imageKind === 'upload') {
        uploaded = await uploadSuggestedImage(profile.id, exercise.id, image.blob)
        full[IMAGE_KEY] = uploaded
      } else if (imageKind === 'remove') {
        full[IMAGE_KEY] = null
      }
      await suggestExerciseChange(exercise.id, full, message.trim())
      onSent?.()
    } catch (e) {
      console.error('[SuggestChangeModal]', e)
      // La sugerencia no quedó: la imagen subida sobra.
      if (uploaded) removeImageQuietly(uploaded)
      setError(e?.message || t('coach.exercises.suggestions.sendError'))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-velo/40 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('coach.exercises.suggestions.modalTitle')}
        className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[90vh] overflow-y-auto"
      >
        <div className="sticky top-0 bg-white border-b border-gray-100 px-4 py-3 flex items-center justify-between">
          <div className="min-w-0">
            <h2 className="font-bold text-gray-900">
              {t('coach.exercises.suggestions.modalTitle')}
            </h2>
            <p className="text-xs text-texto2 break-words">
              {ownerName
                ? t('coach.exercises.suggestions.modalSubtitle', {
                    name: exercise.name,
                    owner: ownerName,
                  })
                : exercise.name}
            </p>
          </div>
          <button onClick={onClose} className="btn-ghost p-1.5" aria-label={t('common.close')}>
            <X size={18} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-xs text-texto2">{t('coach.exercises.suggestions.modalHelp')}</p>

          <div>
            <ExerciseImageField
              currentPath={exercise.image_path || null}
              value={image}
              onChange={setImage}
              disabled={sending}
            />
            {imageKind && (
              <p className="text-[11px] text-primary-700 mt-0.5">
                {t('coach.exercises.suggestions.changedMark')}
              </p>
            )}
          </div>

          {SUGGEST_FIELDS.map((f) => (
            <div key={f.key}>
              {f.type === 'bool' ? (
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary-600"
                    checked={!!form[f.key]}
                    onChange={(e) => set(f.key, e.target.checked)}
                  />
                  <span className="text-sm text-gray-700">{t(f.labelKey)}</span>
                </label>
              ) : (
                <>
                  <label className="label" htmlFor={`sugg-${f.key}`}>
                    {t(f.labelKey)}
                  </label>
                  {f.type === 'mode' ? (
                    <select
                      id={`sugg-${f.key}`}
                      className="input text-sm"
                      value={form[f.key]}
                      onChange={(e) => set(f.key, e.target.value)}
                    >
                      {WEIGHT_MODES_LOGGABLE.map((m) => (
                        <option key={m.key} value={m.key}>
                          {t(`coach.exercises.weightModes.${m.key}`)}
                        </option>
                      ))}
                    </select>
                  ) : f.type === 'longtext' ? (
                    <textarea
                      id={`sugg-${f.key}`}
                      className="input resize-none"
                      rows={3}
                      value={form[f.key]}
                      onChange={(e) => set(f.key, e.target.value)}
                    />
                  ) : (
                    <input
                      id={`sugg-${f.key}`}
                      className="input"
                      value={form[f.key]}
                      onChange={(e) => set(f.key, e.target.value)}
                    />
                  )}
                </>
              )}
              {f.key in proposal && (
                <p className="text-[11px] text-primary-700 mt-0.5">
                  {t('coach.exercises.suggestions.changedMark')}
                </p>
              )}
            </div>
          ))}

          <div>
            <label className="label" htmlFor="sugg-message">
              {t('coach.exercises.suggestions.why')}
            </label>
            <textarea
              id="sugg-message"
              className="input resize-none"
              rows={2}
              maxLength={1000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={t('coach.exercises.suggestions.whyPlaceholder')}
            />
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 text-red-600 bg-red-50 rounded-xl p-3 text-sm"
            >
              <AlertCircle size={14} />
              <span>{error}</span>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button onClick={onClose} className="btn-secondary flex-1 text-sm">
              {t('common.cancel')}
            </button>
            <button
              onClick={send}
              disabled={!canSend}
              className="btn-primary flex-1 text-sm flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Send size={14} />
              {changed > 0
                ? t('coach.exercises.suggestions.sendCount', { count: changed })
                : t('coach.exercises.suggestions.send')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
