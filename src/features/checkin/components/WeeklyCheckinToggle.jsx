/**
 * Ficha de la persona → Formularios: apagar o prender su check-in semanal.
 * (profiles.weekly_checkin_enabled, v83). El fin de plan no depende de esto.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { supabase } from '@/lib/supabase'

export default function WeeklyCheckinToggle({ studentId, enabled: initial = true }) {
  const { t } = useTranslation()
  const [enabled, setEnabled] = useState(initial !== false)
  const [error, setError] = useState(false)
  const [saving, setSaving] = useState(false)

  async function toggle() {
    const next = !enabled
    setSaving(true)
    setError(false)
    // .select() para detectar un rechazo silencioso de la RLS.
    const { data, error: err } = await supabase
      .from('profiles')
      .update({ weekly_checkin_enabled: next })
      .eq('id', studentId)
      .select('id')
    setSaving(false)
    if (err || !data?.length) {
      setError(true)
      return
    }
    setEnabled(next)
  }

  return (
    <div className="card flex items-center justify-between gap-3 mb-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-tinta">{t('checkin.toggle.title')}</p>
        <p className="text-xs text-texto2">
          {enabled ? t('checkin.toggle.on') : t('checkin.toggle.off')}
        </p>
        {error && (
          <p role="alert" className="text-xs text-red-600 mt-0.5">
            {t('checkin.toggle.error')}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={t('checkin.toggle.title')}
        disabled={saving}
        onClick={toggle}
        className={`relative w-11 h-6 rounded-full flex-shrink-0 transition-colors disabled:opacity-50 ${
          enabled ? 'bg-primary-600' : 'bg-gray-300'
        }`}
      >
        <span
          className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
            enabled ? 'left-[22px]' : 'left-0.5'
          }`}
        />
      </button>
    </div>
  )
}
