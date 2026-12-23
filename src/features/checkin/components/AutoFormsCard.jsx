/**
 * Seguimiento → "Formularios automáticos" (v83).
 *
 * La coach elige una vez:
 *   - el check-in semanal: solo la pregunta fija, una plantilla suya, o
 *     apagado;
 *   - el formulario de fin de plan: una plantilla suya, o ninguno.
 * La base arma y manda los envíos sola (generate_auto_forms).
 */

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock, Lock } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { countTemplateQuestions, exceedsWeeklyLimit, WEEKLY_MAX_EXTRA_QUESTIONS } from '../checkin'

const ANCHOR_ONLY = 'anchor'
const OFF = 'off'
const NONE = 'none'

export function weeklyValueOf(cfg) {
  if (cfg && cfg.weekly_enabled === false) return OFF
  return cfg?.weekly_template_id || ANCHOR_ONLY
}

export function rowFromChoice(coachId, weeklyValue, planEndValue) {
  return {
    coach_id: coachId,
    weekly_enabled: weeklyValue !== OFF,
    weekly_template_id: weeklyValue === OFF || weeklyValue === ANCHOR_ONLY ? null : weeklyValue,
    plan_end_template_id: planEndValue === NONE ? null : planEndValue,
    updated_at: new Date().toISOString(),
  }
}

export default function AutoFormsCard({ coachId, templates = [] }) {
  const { t } = useTranslation()
  const [weekly, setWeekly] = useState(ANCHOR_ONLY)
  const [planEnd, setPlanEnd] = useState(NONE)
  const [state, setState] = useState('loading') // loading | idle | saving | saved | error
  // v92: plantilla que se quiso elegir y no entra en el límite del check-in.
  const [rejected, setRejected] = useState(null)

  useEffect(() => {
    if (!coachId) return undefined
    let alive = true
    supabase
      .from('coach_auto_forms')
      .select('weekly_enabled, weekly_template_id, plan_end_template_id')
      .eq('coach_id', coachId)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive) return
        setWeekly(weeklyValueOf(data))
        setPlanEnd(data?.plan_end_template_id || NONE)
        setState('idle')
      })
    return () => {
      alive = false
    }
  }, [coachId])

  async function save(nextWeekly, nextPlanEnd) {
    setWeekly(nextWeekly)
    setPlanEnd(nextPlanEnd)
    setState('saving')
    const { error } = await supabase
      .from('coach_auto_forms')
      .upsert(rowFromChoice(coachId, nextWeekly, nextPlanEnd), { onConflict: 'coach_id' })
    setState(error ? 'error' : 'saved')
  }

  // v92: el límite es firme. Una plantilla que lo pasa no se guarda como
  // check-in: se le dice a la coach cuántas preguntas tiene y queda lo anterior.
  function chooseWeekly(value) {
    const tpl = templates.find((x) => x.id === value)
    if (tpl && exceedsWeeklyLimit(tpl.config)) {
      setRejected({ count: countTemplateQuestions(tpl.config) })
      return
    }
    setRejected(null)
    save(value, planEnd)
  }

  const weeklyTemplate = templates.find((tpl) => tpl.id === weekly)
  const extra = weeklyTemplate ? countTemplateQuestions(weeklyTemplate.config) : 0
  const disabled = state === 'loading' || state === 'saving'

  return (
    <section className="card space-y-4" aria-labelledby="auto-forms-title">
      <div className="flex items-start gap-3">
        <CalendarClock size={20} className="text-primary-700 mt-0.5 flex-shrink-0" />
        <div className="min-w-0">
          <h2 id="auto-forms-title" className="font-bold text-tinta">
            {t('checkin.config.title')}
          </h2>
          <p className="text-sm text-texto2 mt-0.5">{t('checkin.config.subtitle')}</p>
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="auto-forms-weekly" className="block text-sm font-medium text-tinta">
          {t('checkin.config.weeklyLabel')}
        </label>
        <select
          id="auto-forms-weekly"
          className="input"
          value={weekly}
          disabled={disabled}
          onChange={(e) => chooseWeekly(e.target.value)}
        >
          <option value={ANCHOR_ONLY}>{t('checkin.config.anchorOnly')}</option>
          {templates.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>
              {tpl.name}
            </option>
          ))}
          <option value={OFF}>{t('checkin.config.weeklyOff')}</option>
        </select>
        <p className="text-xs text-texto2">{t('checkin.config.weeklyHint')}</p>
        {weekly !== OFF && (
          <p className="text-xs text-texto2 flex items-center gap-1.5">
            <Lock size={12} aria-hidden="true" className="flex-shrink-0" />
            {t('checkin.config.anchorNote')}
          </p>
        )}
        {weekly !== OFF && (
          <p className="text-xs text-texto2">
            {t('checkin.config.limitHint', { max: WEEKLY_MAX_EXTRA_QUESTIONS })}
          </p>
        )}
        {rejected && (
          <p role="alert" className="text-xs text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5">
            {t('checkin.config.tooMany', {
              count: rejected.count,
              max: WEEKLY_MAX_EXTRA_QUESTIONS,
            })}
          </p>
        )}
        {!rejected && weeklyTemplate && extra > WEEKLY_MAX_EXTRA_QUESTIONS && (
          <p role="status" className="text-xs text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5">
            {t('checkin.config.tooMany', { count: extra, max: WEEKLY_MAX_EXTRA_QUESTIONS })}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <label htmlFor="auto-forms-plan-end" className="block text-sm font-medium text-tinta">
          {t('checkin.config.planEndLabel')}
        </label>
        <select
          id="auto-forms-plan-end"
          className="input"
          value={planEnd}
          disabled={disabled}
          onChange={(e) => save(weekly, e.target.value)}
        >
          <option value={NONE}>{t('checkin.config.planEndNone')}</option>
          {templates.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>
              {tpl.name}
            </option>
          ))}
        </select>
        <p className="text-xs text-texto2">{t('checkin.config.planEndHint')}</p>
      </div>

      <p
        className={`text-xs ${state === 'error' ? 'text-red-600' : 'text-texto3'}`}
        role={state === 'error' ? 'alert' : undefined}
      >
        {state === 'saving' && t('checkin.config.saving')}
        {state === 'saved' && t('checkin.config.saved')}
        {state === 'error' && t('checkin.config.saveError')}
      </p>
    </section>
  )
}
