import { useTranslation } from 'react-i18next'
import { PSE_OPTIONS, PSE_POINTS, pseShort, pseToRir, suggestedPseLabel } from '../helpers'
import { useEffortUnit } from '../effortUnit'

/**
 * Esfuerzo indicado, en la unidad que eligió la coach (PSE o RIR). Siempre
 * recibe y devuelve PSE. La columna es angosta: se ve solo el número, y la
 * lista nativa (invisible, encima) muestra cada opción con su equivalencia.
 *
 * `inherited`: valor de la semana 1, que se muestra en gris si no hay propio.
 * `withEquivalence`: agrega abajo el valor en la otra unidad.
 */
export default function EffortSelect({
  value,
  onChange,
  label,
  className,
  inherited,
  emptyLabel = '–',
  placeholder = '–',
  withEquivalence = false,
}) {
  const { t } = useTranslation()
  const unit = useEffortUnit()
  const shown = value || inherited || ''
  const rir = pseToRir(shown)
  const short = pseShort(shown)
  // En RIR, un esfuerzo sin equivalencia (PSE 4 o menos) se aclara como PSE.
  const main = !shown
    ? placeholder
    : unit === 'pse'
      ? short
      : rir || t('coach.planEditor.effort.asPse', { pse: short })
  const other = !rir
    ? ''
    : unit === 'pse'
      ? t('coach.planEditor.effort.asRir', { rir })
      : t('coach.planEditor.effort.asPse', { pse: short })

  const optionLabel = (p) => {
    const pse = suggestedPseLabel(p, t)
    const r = pseToRir(p)
    if (!r) return unit === 'pse' ? pse : t('coach.planEditor.effort.asPse', { pse })
    return unit === 'pse'
      ? t('coach.planEditor.exerciseRow.pseWithRir', { pse, rir: r })
      : t('coach.planEditor.effort.rirWithPse', { pse, rir: r })
  }
  const known = !value || PSE_OPTIONS.includes(value) || PSE_POINTS.includes(value)

  return (
    <div className="min-w-0">
      <div
        className={`${className} relative focus-within:ring-2 focus-within:ring-primary-300`}
        title={shown ? optionLabel(shown) : undefined}
      >
        <span
          aria-hidden="true"
          className={`block truncate ${!value && inherited ? 'text-gray-400 font-normal' : ''}`}
        >
          {main}
        </span>
        <select
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          aria-label={label}
          value={value || ''}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">{emptyLabel}</option>
          {!known && <option value={value}>{value}</option>}
          <optgroup label={t('coach.planEditor.exerciseRow.psePoint')}>
            {PSE_POINTS.map((p) => (
              <option key={p} value={p}>
                {optionLabel(p)}
              </option>
            ))}
          </optgroup>
          <optgroup label={t('coach.planEditor.exerciseRow.pseRange')}>
            {PSE_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {optionLabel(p)}
              </option>
            ))}
          </optgroup>
        </select>
      </div>
      {withEquivalence && (
        <span className="block h-3.5 text-center text-[10px] leading-[0.875rem] text-gray-500 whitespace-nowrap">
          {other}
        </span>
      )}
    </div>
  )
}
