// ============================================================
// OptionalDaysField / OptionalDayMessageField — días opcionales (v90)
// ------------------------------------------------------------
// Pedido de la coach (2026-12-04): sumar días OPCIONALES al plan. La coach
// elige cuántos; son las letras que siguen a los días por semana. Cada uno
// lleva un mensaje de invitación (automático si no se toca).
// ============================================================
import { useTranslation } from 'react-i18next'
import { MAX_DAYS, OPTIONAL_DAY_MESSAGE_MAX } from '../optionalDays'
import { autoOptionalDayMessage, isAutoOptionalDayMessage } from '../optionalDayText'

export function OptionalDaysField({ sessionsPerWeek, value, onChange, id = 'plan-optional-days' }) {
  const { t } = useTranslation()
  const spw = Math.max(1, Math.min(MAX_DAYS, parseInt(sessionsPerWeek) || 1))
  const max = MAX_DAYS - spw
  return (
    <div>
      <label className="label" htmlFor={id}>
        {t('coach.planEditor.optionalDays.label')}
      </label>
      <input
        id={id}
        type="number"
        min="0"
        max={max}
        className="input"
        value={value ?? 0}
        disabled={max === 0}
        onChange={(e) => {
          const n = Math.max(0, Math.min(max, parseInt(e.target.value) || 0))
          onChange(n)
        }}
      />
      <p className="mt-1 text-xs text-gray-500">{t('coach.planEditor.optionalDays.hint')}</p>
    </div>
  )
}

export function OptionalDayMessageField({ dayLetter, value, onChange, id }) {
  const { t, i18n } = useTranslation()
  const shown = value ?? autoOptionalDayMessage(i18n.language)
  const isAuto = isAutoOptionalDayMessage(shown)
  const fieldId = id || `optional-day-message-${dayLetter}`
  return (
    <div className="rounded-2xl border-2 border-dashed border-primary-300 bg-primary-50/50 p-3">
      <p className="text-sm font-semibold text-primary-700">
        <span aria-hidden="true">⭐ </span>
        {t('coach.planEditor.optionalDays.dayTitle', { letter: dayLetter })}
      </p>
      <p className="mt-0.5 text-xs text-gray-600">{t('coach.planEditor.optionalDays.dayHint')}</p>
      <label className="label mt-2" htmlFor={fieldId}>
        {t('coach.planEditor.optionalDays.messageLabel')}
      </label>
      <textarea
        id={fieldId}
        className="input resize-none"
        rows={2}
        maxLength={OPTIONAL_DAY_MESSAGE_MAX}
        value={shown}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className="mt-1 text-xs text-gray-500">
        {isAuto
          ? t('coach.planEditor.optionalDays.autoHint')
          : t('coach.planEditor.optionalDays.customHint')}
        {!isAuto && (
          <>
            {' '}
            <button
              type="button"
              className="font-semibold text-primary-700"
              onClick={() => onChange(null)}
            >
              {t('coach.planEditor.completionMessage.backToAuto')}
            </button>
          </>
        )}
      </p>
    </div>
  )
}
