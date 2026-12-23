/**
 * Seguimiento → Respuestas: todos los check-ins de una semana en una tabla.
 *
 * Una fila por persona, una columna por pregunta cerrada. Arriba queda lo que
 * necesita atención. Al tocar una fila se abren sus respuestas escritas.
 * La lógica vive en ../checkinGrid.js; los datos, en useCheckinWeek.
 */

import { Fragment, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { format } from 'date-fns'
import { ChevronLeft, ChevronRight, ChevronDown, Lock } from 'lucide-react'
import { dateLocale } from '@/i18n/dateLocale'
import AvatarImage from '@/features/avatars/AvatarImage'
import useCheckinWeek from '../hooks/useCheckinWeek'
import CheckinPrivateNote from './CheckinPrivateNote'
import { filterRows, fromYMD, isYes, shiftWeek, weekEndOf, weekStartOf } from '../checkinGrid'

const PILL = { good: 'pill-ok', warn: 'pill-warn', bad: 'pill-bad', neutral: 'pill-neutral' }
const FILTERS = ['all', 'pain', 'unanswered']

function initials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '·'
}

export function weekRangeLabel(week, t) {
  const start = fromYMD(week)
  const end = fromYMD(weekEndOf(week))
  const locale = dateLocale()
  const sameMonth = start.getMonth() === end.getMonth()
  return t('checkin.grid.weekRange', {
    from: format(start, sameMonth ? 'd' : t('dates.dayMonthLong'), { locale }),
    to: format(end, t('dates.dayMonthLong'), { locale }),
  })
}

export default function CheckinWeekGrid({ coachId }) {
  const { i18n } = useTranslation()
  const [week, setWeek] = useState(null) // null = la última semana con envíos
  const data = useCheckinWeek(coachId, week, i18n.language?.slice(0, 2))
  return <CheckinWeekGridView {...data} coachId={coachId} onWeekChange={setWeek} />
}

export function CheckinWeekGridView({
  loading,
  error,
  week,
  columns,
  rows,
  summary,
  coachId,
  setNote,
  onWeekChange,
}) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState('all')
  const [openId, setOpenId] = useState(null)
  const thisWeek = weekStartOf()
  // Ancho visible de la tabla: el detalle de una fila lo usa para leerse
  // entero aunque la tabla sea más ancha y se deslice de costado.
  const scrollRef = useRef(null)
  const [visibleWidth, setVisibleWidth] = useState(null)
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => setVisibleWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [loading, rows.length])
  const shown = filterRows(rows, filter)

  return (
    <section className="space-y-4" aria-labelledby="checkin-grid-title">
      <div className="flex flex-wrap items-stretch gap-3">
        <div className="card flex items-center justify-between gap-3 flex-1 min-w-[260px] py-3">
          <button
            type="button"
            className="btn-secondary !p-2.5"
            aria-label={t('checkin.grid.prevWeek')}
            onClick={() => onWeekChange(shiftWeek(week, -1))}
          >
            <ChevronLeft size={18} />
          </button>
          <div className="text-center min-w-0">
            <h2 id="checkin-grid-title" className="font-bold text-tinta">
              {weekRangeLabel(week, t)}
            </h2>
            <p className="text-[13px] text-texto2">
              {week === thisWeek ? t('checkin.grid.currentWeek') : t('checkin.grid.pastWeek')}
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary !p-2.5 disabled:opacity-40"
            aria-label={t('checkin.grid.nextWeek')}
            disabled={week >= thisWeek}
            onClick={() => onWeekChange(shiftWeek(week, 1))}
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <Stat
          value={t('checkin.grid.answeredOf', { done: summary.answered, total: summary.total })}
          label={t('checkin.grid.statAnswered')}
          cls="bg-durazno-50 text-primary-700"
        />
        <Stat
          value={summary.pain.length}
          label={t('checkin.grid.statPain')}
          cls="bg-red-100 text-red-700"
        />
        <Stat
          value={summary.unanswered}
          label={t('checkin.grid.statUnanswered')}
          cls="bg-amber-100 text-amber-800"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`chip ${filter === f ? 'chip-on' : 'hover:text-tinta'}`}
          >
            {t(`checkin.grid.filter.${f}`)}
          </button>
        ))}
        <span className="text-[13px] text-texto2 ml-1">{t('checkin.grid.sortHint')}</span>
      </div>

      {loading ? (
        <p className="text-sm text-texto3 py-6">{t('common.loading')}</p>
      ) : error ? (
        <p role="alert" className="text-sm text-red-700 py-6">
          {t('checkin.grid.loadError')}
        </p>
      ) : rows.length === 0 ? (
        <div className="card text-center text-texto2 py-8">
          <p className="font-medium text-tinta">{t('checkin.grid.emptyTitle')}</p>
          <p className="text-sm mt-1">{t('checkin.grid.emptyBody')}</p>
        </div>
      ) : shown.length === 0 ? (
        <p className="text-sm text-texto2 py-6">{t('checkin.grid.emptyFilter')}</p>
      ) : (
        <div ref={scrollRef} className="card !p-0 overflow-x-auto relative">
          {/* relative: los textos solo para lectores de pantalla (sr-only) son
              absolutos; sin esto se escapan del scroll y ensanchan toda la página. */}
          {/* Ancho según la cantidad de preguntas: en el celular la tabla se
              desliza de costado en vez de apretar las columnas. */}
          <table className="w-full text-sm" style={{ minWidth: 360 + columns.length * 132 }}>
            <thead>
              <tr className="text-left text-xs text-texto2">
                <th scope="col" className="font-medium px-4 py-3 sticky left-0 z-[1] bg-white">
                  {t('checkin.grid.colPerson')}
                </th>
                <th scope="col" className="font-medium px-3 py-3">
                  {t('checkin.grid.colState')}
                </th>
                {columns.map((c) => (
                  <th key={c.id} scope="col" className="font-medium px-3 py-3 max-w-[180px]">
                    <span className="line-clamp-2" title={c.label}>
                      {c.label}
                    </span>
                  </th>
                ))}
                <th scope="col" className="px-2 py-3">
                  <span className="sr-only">{t('checkin.grid.colDetail')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const open = openId === r.assignmentId
                return (
                  <Fragment key={r.assignmentId}>
                    <tr className={`border-t border-linea ${open ? 'bg-durazno-50' : ''}`}>
                      <th
                        scope="row"
                        className={`px-4 py-3 text-left font-bold text-tinta sticky left-0 z-[1] ${open ? 'bg-durazno-50' : 'bg-white'}`}
                      >
                        <span className="flex items-center gap-2.5">
                          <span className="w-8 h-8 rounded-full bg-durazno-100 text-primary-700 text-xs font-bold grid place-items-center flex-shrink-0 overflow-hidden">
                            <AvatarImage path={r.avatarUrl} alt="">
                              {initials(r.name)}
                            </AvatarImage>
                          </span>
                          <span className="break-words">{r.name || t('checkin.grid.noName')}</span>
                          {r.privateNote && (
                            <Lock
                              size={13}
                              className="text-amber-800 flex-shrink-0"
                              role="img"
                              aria-label={t('checkin.grid.note.has')}
                            />
                          )}
                        </span>
                      </th>
                      <td className="px-3 py-3">
                        <StateBadge row={r} />
                      </td>
                      {columns.map((c) => (
                        <td key={c.id} className="px-3 py-3">
                          <Cell col={c} cell={r.cells[c.id]} row={r} />
                        </td>
                      ))}
                      <td className="px-2 py-3 text-right">
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label={t('checkin.grid.toggleDetail', { name: r.name })}
                          onClick={() => setOpenId(open ? null : r.assignmentId)}
                          className="btn-ghost !p-2"
                        >
                          <ChevronDown
                            size={18}
                            className={`transition-transform ${open ? 'rotate-180' : ''}`}
                          />
                        </button>
                      </td>
                    </tr>
                    {open && (
                      <tr className="bg-durazno-50">
                        <td colSpan={columns.length + 3} className="px-4 pb-4">
                          <Detail
                            row={r}
                            coachId={coachId}
                            onNoteSaved={setNote}
                            width={visibleWidth}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Stat({ value, label, cls }) {
  return (
    <div
      className={`rounded-recuadro px-4 py-3 text-center min-w-[120px] flex-1 sm:flex-none ${cls}`}
    >
      <span className="block text-[22px] leading-tight font-bold tabular-nums">{value}</span>
      <span className="text-xs">{label}</span>
    </div>
  )
}

function StateBadge({ row }) {
  const { t } = useTranslation()
  if (row.state === 'answered') {
    return (
      <span className="badge pill-ok whitespace-nowrap">
        {row.isPlanEnd ? t('checkin.grid.state.answeredPlanEnd') : t('checkin.grid.state.answered')}
      </span>
    )
  }
  if (row.streak >= 2) {
    return (
      <span className="badge pill-bad whitespace-nowrap">
        {t('checkin.grid.state.streak', { count: row.streak })}
      </span>
    )
  }
  return (
    <span className="badge pill-neutral whitespace-nowrap">
      {row.state === 'expired' ? t('checkin.grid.state.expired') : t('checkin.grid.state.pending')}
    </span>
  )
}

function Cell({ col, cell, row }) {
  const { t } = useTranslation()
  if (row.state !== 'answered' || !cell?.asked) {
    return <span className="text-texto2">{t('checkin.grid.noData')}</span>
  }
  const { value, tone } = cell
  if (value === undefined || value === null || value === '') {
    return <span className="text-texto2">{t('checkin.grid.noData')}</span>
  }
  if (col.type === 'boolean') {
    const yes = isYes(value)
    if (tone === 'bad') {
      return (
        <span className="badge pill-bad font-bold !rounded-lg">
          {row.painDetail
            ? t('checkin.grid.yesWith', { detail: row.painDetail.slice(0, 40) })
            : t('common.yes')}
        </span>
      )
    }
    return <span className="text-texto2">{yes ? t('common.yes') : t('common.no')}</span>
  }
  if (col.type === 'scale') {
    return (
      <span className={`badge ${PILL[tone]} font-bold tabular-nums whitespace-nowrap`}>
        {t('checkin.grid.scaleOf', { value, max: col.question?.max ?? 5 })}
      </span>
    )
  }
  const text = Array.isArray(value) ? value.join(', ') : String(value)
  return <span className={`badge ${PILL[tone]} !rounded-lg`}>{text}</span>
}

function Detail({ row, coachId, onNoteSaved, width }) {
  const { t, i18n } = useTranslation()
  return (
    // Pegado a la izquierda y del ancho visible: la tabla se desliza de
    // costado, pero el detalle se lee sin deslizar.
    <div className="sticky left-4 space-y-3" style={{ width: width ? width - 32 : '100%' }}>
      {row.state !== 'answered' ? null : row.texts.length === 0 ? (
        <p className="text-sm text-texto2">{t('checkin.grid.noTexts')}</p>
      ) : (
        <dl className="grid gap-2.5 sm:grid-cols-2">
          {row.texts.map((x) => (
            <div key={x.id} className="bg-white rounded-recuadro px-3.5 py-2.5">
              <dt className="text-xs text-texto2">{x.label}</dt>
              <dd className="text-sm text-tinta mt-0.5 whitespace-pre-wrap break-words">
                {x.text}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <CheckinPrivateNote coachId={coachId} row={row} onSaved={onNoteSaved} />
      <div className="flex flex-wrap items-center gap-2">
        <Link to={`/coach/chat/${row.studentId}`} className="btn-primary text-sm !py-2">
          {t('checkin.grid.openChat')}
        </Link>
        <Link
          to={`/coach/students/${row.studentId}?tab=formularios`}
          className="btn-secondary text-sm !py-2"
        >
          {t('checkin.grid.openProfile')}
        </Link>
        {row.answeredAt && (
          <span className="text-xs text-texto2">
            {t('checkin.grid.answeredOn', {
              date: new Date(row.answeredAt).toLocaleString(i18n.language, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }),
            })}
          </span>
        )}
      </div>
    </div>
  )
}
