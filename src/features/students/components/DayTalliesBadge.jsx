import { useTranslation } from 'react-i18next'
import { formatTallyForDisplay } from '../dayTalliesLogic'

// ============================================================
// DayTalliesBadge
// ------------------------------------------------------------
// Q2 — Muestra cuántas veces se hizo cada día del plan, distinguiendo
// sesiones enteras (✓) de parciales (◐). Pedido literal de Anto
// (doc 13 §Q2): "Día A ✓✓✓ = 3 veces, Día B ✓✓ = 2".
//
// Convenciones de display (decididas con Franco 2026-05-23):
//   - total < 5 → tildes literales (entero=✓, parcial=◐)
//   - total ≥ 5 → "×N (M◐)" colapsado
//   - Día sin registros → no se renderiza el pill
//   - Tallies vacío → render del placeholder
//
// Props:
//   tallies    Record<section, SectionTally>  (output de computeDayTallies)
//   sections   string[]  Orden a renderizar (default day_a..day_d)
//   dayLabels  Record<section, string>  Override de labels
//   variant    'default' | 'compact'    'compact' es para inline en TodayWorkoutPage
//   showLegend boolean   Si true, suma leyenda chica al final
//   className  string
//   emptyText  string    Texto cuando tallies vacío
//   optionalIds string[] (v90) días opcionales: llevan ⭐, borde punteado y
//                        entrada en la leyenda.
// ============================================================

const DEFAULT_SECTIONS = ['day_a', 'day_b', 'day_c', 'day_d', 'day_e', 'day_f', 'day_g']

export default function DayTalliesBadge({
  tallies,
  sections = DEFAULT_SECTIONS,
  dayLabels = null,
  variant = 'default',
  showLegend = false,
  className = '',
  emptyText = null,
  optionalIds = [],
}) {
  // i18n (doc 46): defaults traducidos. El coach siempre está en 'es', así
  // que su vista no cambia; las props siguen permitiendo override.
  const { t } = useTranslation()
  const resolvedDayLabels = dayLabels || {
    day_a: t('tallies.dayA'),
    day_b: t('tallies.dayB'),
    day_c: t('tallies.dayC'),
    day_d: t('tallies.dayD'),
  }
  const resolvedEmptyText = emptyText ?? t('tallies.empty')
  const safeTallies = tallies || {}
  const optional = new Set(optionalIds || [])
  const labelOf = (section) =>
    resolvedDayLabels[section] ||
    t('tallies.dayN', { letter: String(section).split('_')[1]?.toUpperCase() || section })

  // Filtramos secciones que efectivamente tienen registros.
  const visibleSections = sections.filter((s) => {
    const tally = safeTallies[s]
    return tally && (tally.entero > 0 || tally.parcial > 0)
  })

  if (visibleSections.length === 0) {
    return (
      <p className={`text-xs text-gray-400 italic ${className}`} role="status">
        {resolvedEmptyText}
      </p>
    )
  }

  const anyOptional = visibleSections.some((s) => optional.has(s))
  const isCompact = variant === 'compact'
  const containerClasses = isCompact
    ? `inline-flex flex-wrap items-center gap-x-2 gap-y-1 ${className}`
    : `flex flex-wrap items-center gap-2 ${className}`

  return (
    <div className={containerClasses}>
      {visibleSections.map((section) => {
        const tally = safeTallies[section]
        const isOptional = optional.has(section)
        const label = `${isOptional ? '⭐ ' : ''}${labelOf(section)}`
        const display = formatTallyForDisplay(tally)
        const hasParcial = tally.parcial > 0

        if (isCompact) {
          return (
            <span
              key={section}
              className="text-xs font-medium text-gray-700 whitespace-nowrap"
              title={`${label}: ${t('tallies.full', { count: tally.entero })}${
                hasParcial ? `, ${t('tallies.partial', { count: tally.parcial })}` : ''
              }`}
            >
              <span className="text-gray-500">{label}</span>{' '}
              <span className="text-primary-700">{display}</span>
            </span>
          )
        }

        return (
          <span
            key={section}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-primary-50 text-sm ${
              isOptional ? 'border border-dashed border-primary-300' : 'border border-primary-100'
            }`}
            title={`${label}: ${t('tallies.full', { count: tally.entero })}${
              hasParcial ? `, ${t('tallies.partial', { count: tally.parcial })}` : ''
            }`}
          >
            <span className="font-semibold text-primary-700">{label}</span>
            <span
              className={`tracking-wider ${hasParcial ? 'text-amber-700' : 'text-primary-600'}`}
            >
              {display}
            </span>
          </span>
        )
      })}

      {showLegend && (
        <span className="text-[11px] text-gray-400 ml-1">
          <span className="text-primary-600">✓</span> {t('tallies.legendFull')} ·{' '}
          <span className="text-amber-700">◐</span> {t('tallies.legendPartial')}
          {anyOptional && <> · ⭐ {t('tallies.legendOptional')}</>}
        </span>
      )}
    </div>
  )
}
