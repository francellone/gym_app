// v91 — Pausa entre rondas del circuito: conversiones, guardado por tipo y
// tiempo sugerido. Lógica pura, sin red ni base.
import { describe, it, expect } from 'vitest'
import {
  roundRestValueToSeconds,
  roundRestSecondsToValue,
  formatRoundRest,
  circuitSuggestedMinutes,
  uiBlockToDB,
  dbBlockToUI,
  emptyCircuitBlock,
} from './helpers'

describe('roundRestValueToSeconds', () => {
  it('minutos (por defecto) → segundos, con coma o punto', () => {
    expect(roundRestValueToSeconds('1')).toBe(60)
    expect(roundRestValueToSeconds('1,5', 'min')).toBe(90)
    expect(roundRestValueToSeconds('1.5', 'min')).toBe(90)
  })
  it('segundos quedan como están', () => {
    expect(roundRestValueToSeconds('45', 'sec')).toBe(45)
  })
  it('0 es "sin pausa" y se guarda; vacío o basura es null', () => {
    expect(roundRestValueToSeconds('0')).toBe(0)
    expect(roundRestValueToSeconds('')).toBeNull()
    expect(roundRestValueToSeconds('abc')).toBeNull()
    expect(roundRestValueToSeconds('-1')).toBeNull()
  })
  it('respeta el tope de una hora de la base', () => {
    expect(roundRestValueToSeconds('90', 'min')).toBe(3600)
  })
})

describe('roundRestSecondsToValue (reabrir el editor como lo dejó la coach)', () => {
  it('vuelve en la unidad elegida', () => {
    expect(roundRestSecondsToValue(60, 'min')).toBe('1')
    expect(roundRestSecondsToValue(90, 'min')).toBe('1.5')
    expect(roundRestSecondsToValue(90, 'sec')).toBe('90')
    expect(roundRestSecondsToValue(null, 'min')).toBe('')
  })
})

describe('formatRoundRest', () => {
  it('texto corto según la unidad', () => {
    expect(formatRoundRest(60, 'min')).toBe('1 min')
    expect(formatRoundRest(90, 'min')).toBe('1 min 30 s')
    expect(formatRoundRest(90, 'sec')).toBe('90 s')
    expect(formatRoundRest(45, 'min')).toBe('45 s')
  })
  it('0 o null no tienen texto (quien muestra pone "sin pausa")', () => {
    expect(formatRoundRest(0, 'min')).toBeNull()
    expect(formatRoundRest(null)).toBeNull()
  })
})

describe('uiBlockToDB guarda la pausa solo en HIIT y Libre', () => {
  const base = { ...emptyCircuitBlock('day_a'), circuit_round_rest_value: '1' }

  it('HIIT: pausa en segundos + unidad', () => {
    const db = uiBlockToDB({ ...base, circuit_type: 'hiit', circuit_rounds: '4' }, 'p', 0)
    expect(db.circuit_round_rest_seconds).toBe(60)
    expect(db.circuit_round_rest_unit).toBe('min')
    expect(db.circuit_rounds).toBe(4)
  })
  it('Libre: ahora guarda rondas y pausa', () => {
    const db = uiBlockToDB(
      {
        ...base,
        circuit_type: 'free',
        circuit_rounds: '3',
        circuit_round_rest_value: '45',
        circuit_round_rest_unit: 'sec',
      },
      'p',
      0
    )
    expect(db.circuit_rounds).toBe(3)
    expect(db.circuit_round_rest_seconds).toBe(45)
    expect(db.circuit_round_rest_unit).toBe('sec')
  })
  it('AMRAP y EMOM no guardan pausa aunque haya quedado algo escrito', () => {
    for (const type of ['amrap', 'emom']) {
      const db = uiBlockToDB({ ...base, circuit_type: type }, 'p', 0)
      expect(db.circuit_round_rest_seconds).toBeNull()
      expect(db.circuit_round_rest_unit).toBeNull()
    }
  })
  it('sin pausa cargada no guarda unidad', () => {
    const db = uiBlockToDB({ ...base, circuit_type: 'hiit', circuit_round_rest_value: '' }, 'p', 0)
    expect(db.circuit_round_rest_seconds).toBeNull()
    expect(db.circuit_round_rest_unit).toBeNull()
  })
  it('ida y vuelta base → editor → base no cambia la pausa', () => {
    const fromDb = dbBlockToUI({
      id: 'b',
      block_type: 'circuit',
      circuit_type: 'free',
      circuit_rounds: 4,
      circuit_round_rest_seconds: 90,
      circuit_round_rest_unit: 'min',
    })
    expect(fromDb.circuit_round_rest_value).toBe('1.5')
    const db = uiBlockToDB(fromDb, 'p', 0)
    expect(db.circuit_round_rest_seconds).toBe(90)
    expect(db.circuit_round_rest_unit).toBe('min')
  })
  it('un bloque viejo sin unidad abre en minutos', () => {
    const ui = dbBlockToUI({ id: 'b', block_type: 'circuit', circuit_type: 'hiit' })
    expect(ui.circuit_round_rest_unit).toBe('min')
    expect(ui.circuit_round_rest_value).toBe('')
  })
})

describe('circuitSuggestedMinutes', () => {
  it('HIIT suma la pausa entre rondas (una menos que las rondas)', () => {
    // 7 ejercicios no cuentan acá: (40 + 20) × 4 = 240 s + 3 × 60 s = 420 s = 7 min
    expect(
      circuitSuggestedMinutes({
        circuit_type: 'hiit',
        circuit_rounds: 4,
        circuit_work_seconds: 40,
        circuit_rest_seconds: 20,
        circuit_round_rest_seconds: 60,
      })
    ).toBe(7)
  })
  it('sin pausa da lo mismo que antes', () => {
    expect(
      circuitSuggestedMinutes({
        circuit_type: 'hiit',
        circuit_rounds: 8,
        circuit_work_seconds: 20,
        circuit_rest_seconds: 10,
      })
    ).toBe(4)
  })
  it('si la coach cargó minutos totales, mandan esos', () => {
    expect(circuitSuggestedMinutes({ circuit_type: 'hiit', circuit_total_minutes: 3 })).toBe(3)
  })
  it('Libre sin minutos totales no sugiere nada', () => {
    expect(
      circuitSuggestedMinutes({
        circuit_type: 'free',
        circuit_rounds: 4,
        circuit_round_rest_seconds: 60,
      })
    ).toBe('')
  })
})
