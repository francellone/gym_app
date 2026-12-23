/**
 * Dashboard → "Check-ins de la semana": cuántas personas respondieron y qué
 * conviene mirar, con un botón a la tabla completa en Seguimiento.
 * Muestra la última semana que tuvo envíos (el check-in sale los sábados).
 */

import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import useCheckinWeek from '../hooks/useCheckinWeek'
import { weekRangeLabel } from './CheckinWeekGrid'

const firstNames = (rows, max = 3) => {
  const names = rows.slice(0, max).map((r) => String(r.name || '').split(' ')[0])
  const rest = rows.length - names.length
  return rest > 0 ? `${names.join(', ')} +${rest}` : names.join(', ')
}

export default function CheckinWeekCard({ coachId }) {
  const { t, i18n } = useTranslation()
  const { loading, error, week, summary } = useCheckinWeek(
    coachId,
    null,
    i18n.language?.slice(0, 2)
  )

  // Sin envíos (coach que no usa el check-in) la tarjeta no ocupa lugar.
  if (error || (!loading && summary.total === 0)) return null

  const pct = summary.total ? Math.round((summary.answered / summary.total) * 100) : 0

  return (
    <section className="card space-y-3" aria-labelledby="checkin-card-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="checkin-card-title" className="section-title">
          {t('checkin.card.title')}
        </h2>
        {!loading && <span className="text-[13px] text-texto2">{weekRangeLabel(week, t)}</span>}
      </div>

      {loading ? (
        <p className="text-sm text-texto3 py-2">{t('common.loading')}</p>
      ) : (
        <>
          <p className="flex items-baseline gap-2">
            <span className="text-[28px] leading-none font-bold text-primary-700 tabular-nums">
              {t('checkin.grid.answeredOf', { done: summary.answered, total: summary.total })}
            </span>
            <span className="text-texto2">{t('checkin.grid.statAnswered')}</span>
          </p>
          <div
            role="img"
            aria-label={t('checkin.card.progressLabel', {
              done: summary.answered,
              total: summary.total,
            })}
            className="h-2.5 rounded-full bg-gray-100 overflow-hidden"
          >
            <div className="h-full rounded-full bg-primary-600" style={{ width: `${pct}%` }} />
          </div>

          <ul className="space-y-1.5 text-sm">
            {summary.pain.length > 0 && (
              <Line
                cls="bg-red-100 text-red-700"
                head={t('checkin.card.pain', { count: summary.pain.length })}
                body={firstNames(summary.pain)}
              />
            )}
            {summary.lowFeeling.length > 0 && (
              <Line
                cls="bg-amber-100 text-amber-800"
                head={t('checkin.card.lowFeeling', { count: summary.lowFeeling.length })}
                body={firstNames(summary.lowFeeling)}
              />
            )}
            {summary.unanswered > 0 && (
              <Line
                cls="bg-gray-100 text-gray-700"
                head={t('checkin.card.unanswered', { count: summary.unanswered })}
                body={
                  summary.longUnanswered.length > 0
                    ? t('checkin.card.longUnanswered', {
                        names: firstNames(summary.longUnanswered),
                      })
                    : ''
                }
              />
            )}
          </ul>

          <Link to="/coach/follow-up-forms" className="btn-primary block text-center text-sm">
            {t('checkin.card.open')}
          </Link>
        </>
      )}
    </section>
  )
}

function Line({ cls, head, body }) {
  return (
    <li className={`flex flex-wrap gap-x-2 rounded-recuadro px-3 py-2 ${cls}`}>
      <span className="font-bold">{head}</span>
      {body && <span>{body}</span>}
    </li>
  )
}
