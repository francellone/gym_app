/**
 * Botón del check-in al cerrar el último día de la semana en Entrenar.
 *
 * Le pide a la base el check-in (que lo genera si la semana está completa)
 * y, si hay uno pendiente, muestra el acceso. Si no hay nada, no muestra
 * nada: el cartel de formularios pendientes sigue siendo la otra puerta.
 */

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ClipboardCheck } from 'lucide-react'
import { requestMyCheckin } from '../checkin'

export default function WeeklyCheckinCta({ enabled }) {
  const { t } = useTranslation()
  const [pending, setPending] = useState(null)

  useEffect(() => {
    if (!enabled) return undefined
    let alive = true
    requestMyCheckin().then((row) => {
      if (alive) setPending(row)
    })
    return () => {
      alive = false
    }
  }, [enabled])

  if (!enabled || !pending) return null
  const isPlanEnd = pending.trigger_type === 'auto_plan_end'

  return (
    <Link
      to={`/student/form/${pending.assignment_id}`}
      className="mt-3 inline-flex items-center justify-center gap-2 bg-primary-600 hover:bg-primary-700 text-white text-sm font-bold px-4 py-2.5 rounded-xl transition"
    >
      <ClipboardCheck size={16} aria-hidden="true" />
      {isPlanEnd ? t('checkin.cta.planEnd') : t('checkin.cta.weekly')}
    </Link>
  )
}
