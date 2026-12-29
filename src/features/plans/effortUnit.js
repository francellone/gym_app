import { createContext, useContext } from 'react'

// En qué escribe el esfuerzo la coach: PSE (RPE) o RIR. Es solo cómo se
// muestra y se elige en el armador; en la base siempre se guarda PSE.
export const EFFORT_UNITS = ['pse', 'rir']

export const EffortUnitContext = createContext('pse')
export const useEffortUnit = () => useContext(EffortUnitContext)

const KEY = 'gymcoach:effort-unit'

export function readEffortUnit() {
  try {
    return localStorage.getItem(KEY) === 'rir' ? 'rir' : 'pse'
  } catch {
    return 'pse'
  }
}

export function saveEffortUnit(unit) {
  try {
    localStorage.setItem(KEY, unit)
  } catch {
    /* sin almacenamiento: se recuerda hasta recargar */
  }
}
