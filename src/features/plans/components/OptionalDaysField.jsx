// ============================================================
// DaysPerWeekFields / OptionalDayMessageField — días opcionales (v90)
// ------------------------------------------------------------
// Pedido de la coach (2026-12-04): sumar días OPCIONALES al plan. La coach
// elige cuántos; son las letras que siguen a los días por semana. Cada uno
// lleva un mensaje de invitación (automático si no se toca).
// ============================================================
import { useTranslation } from 'react-i18next'
import { MAX_DAYS, OPTIONAL_DAY_MESSAGE_MAX } from '../optionalDays'
import { autoOptionalDayMessage, isAutoOptionalDayMessage } from '../optionalDayText'

// Días por semana y días opcionales en la misma fila (pedido de Franco
// 2026-12-04): son las dos mitades de "cuántos días tiene el plan".
export function DaysPerWeekFields({
  sessionsPerWeek,
  onSessionsChange,
  optionalCount,
  onOptionalChange,
}) {
  const { t } = useTranslation()
  const spw = Math.max(1, Math.min(MAX_DAYS, parseInt(sessionsPerWeek) || 1))
  const max = MAX_DAYS - spw
  return (
    <div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="plan-days-per-week">
            {t('coach.plans.form.daysPerWeek')}
          </label>
          <input
            id="plan-days-per-week"
            type="number"
            min="1"
            max="7"
            className="input"
            value={sessionsPerWeek}
            onChange={(e) => onSessionsChange(e.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor="plan-optional-days">
            {t('coach.planEditor.optionalDays.label')}
          </label>
          <input
            id="plan-optional-days"
            type="number"
            min="0"
            max={max}
            className="input"
            value={optionalCount ?? 0}
            disabled={max === 0}
            onChange={(e) =>
              onOptionalChange(Math.max(0, Math.min(max, parseInt(e.target.value) || 0)))
            }
          />
        </div>
      </div>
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
