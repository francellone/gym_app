import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthContext'
import { saveMyLibrarySettings } from '../libraries'

// ============================================================
// Mi biblioteca (v84) — arriba de Ejercicios, solo coaches.
// Dos interruptores: compartir con otros coaches (y con quien entrena sin
// coach) y aceptar sugerencias. El segundo exige el primero; apagar
// compartir apaga sugerencias (también lo fuerza un trigger en la base).
// ============================================================
export default function MyLibraryCard({ onChanged }) {
  const { t } = useTranslation()
  const { profile, refreshProfile } = useAuth()
  const [shared, setShared] = useState(!!profile?.library_shared)
  const [accepts, setAccepts] = useState(!!profile?.library_accepts_suggestions)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)

  if (!profile?.id || profile.role !== 'coach') return null

  async function save(next) {
    setSaving(true)
    setError(false)
    try {
      const row = await saveMyLibrarySettings(profile.id, next)
      setShared(!!row.library_shared)
      setAccepts(!!row.library_accepts_suggestions)
      refreshProfile?.()
      onChanged?.()
    } catch (e) {
      console.error('[MyLibraryCard]', e)
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="card space-y-3">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-primary-100 flex items-center justify-center flex-shrink-0">
          <BookOpen size={18} className="text-primary-600" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="font-semibold text-tinta text-sm">{t('coach.exercises.myLibrary.title')}</p>
          <p className="text-xs text-texto2 mt-0.5">
            {shared
              ? t('coach.exercises.myLibrary.sharedSummary')
              : t('coach.exercises.myLibrary.privateSummary')}
          </p>
        </div>
      </div>

      <SwitchRow
        label={t('coach.exercises.myLibrary.shareLabel')}
        help={t('coach.exercises.myLibrary.shareHelp')}
        checked={shared}
        disabled={saving}
        onToggle={() => save({ shared: !shared, acceptsSuggestions: shared ? false : accepts })}
      />
      <SwitchRow
        label={t('coach.exercises.myLibrary.suggestionsLabel')}
        help={
          shared
            ? t('coach.exercises.myLibrary.suggestionsHelp')
            : t('coach.exercises.myLibrary.suggestionsNeedShare')
        }
        checked={shared && accepts}
        disabled={saving || !shared}
        onToggle={() => save({ shared, acceptsSuggestions: !accepts })}
      />

      {error && (
        <p role="alert" className="text-xs text-red-600">
          {t('coach.exercises.myLibrary.error')}
        </p>
      )}
    </div>
  )
}

function SwitchRow({ label, help, checked, disabled, onToggle }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-gray-100 pt-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-tinta">{label}</p>
        <p className="text-xs text-texto2">{help}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={onToggle}
        className={`relative w-11 h-6 rounded-full flex-shrink-0 transition-colors disabled:opacity-50 ${
          checked ? 'bg-primary-600' : 'bg-gray-300'
        }`}
      >
        <span
          className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
            checked ? 'left-[22px]' : 'left-0.5'
          }`}
        />
      </button>
    </div>
  )
}
