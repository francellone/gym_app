import { useEffect } from 'react'
import { syncMyTimezone } from './checkin'

/**
 * Una vez por sesión de la app: guarda la zona horaria del celular en el
 * perfil, para que el check-in del sábado salga a las 17 h de cada persona.
 */
export function useSyncTimezone(userId) {
  useEffect(() => {
    if (!userId) return
    syncMyTimezone()
  }, [userId])
}
