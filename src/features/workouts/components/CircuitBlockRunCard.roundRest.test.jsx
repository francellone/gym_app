/**
 * v91 — La persona ve la pausa entre rondas del circuito (HIIT y Libre).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CircuitBlockRunCard from './CircuitBlockRunCard'

const BURPEES = { id: 'ex-burpees', name: 'Burpees', default_weight_mode: 'bodyweight' }

function block(overrides = {}) {
  return {
    id: 'blk-circ',
    block_type: 'circuit',
    title: 'CIRCUITO',
    circuit_type: 'free',
    plan_exercises: [
      {
        id: 'pe-1',
        exercise_id: BURPEES.id,
        exercise: BURPEES,
        exercise_mode: 'reps',
        suggested_reps: '10',
        suggested_sets: 1,
      },
    ],
    ...overrides,
  }
}

function renderCard(b) {
  render(
    <CircuitBlockRunCard
      block={b}
      blockLog={null}
      exerciseLogs={{}}
      onSaveBlockLog={vi.fn().mockResolvedValue(undefined)}
      onSaveExerciseLog={vi.fn().mockResolvedValue(undefined)}
      onDeleteBlockLog={vi.fn()}
      loggedDate="2026-12-10"
    />
  )
}

beforeEach(() => {
  window.localStorage.clear()
})

describe('pausa entre rondas en la tarjeta del circuito', () => {
  it('Libre: muestra rondas y la pausa en minutos', async () => {
    const user = userEvent.setup()
    renderCard(
      block({ circuit_rounds: 4, circuit_round_rest_seconds: 60, circuit_round_rest_unit: 'min' })
    )
    await user.click(screen.getByText('CIRCUITO'))
    expect(screen.getByText(/pausa entre rondas: 1 min/i)).toBeInTheDocument()
  })

  it('HIIT: la pausa en segundos se muestra como la cargó la coach', async () => {
    const user = userEvent.setup()
    renderCard(
      block({
        circuit_type: 'hiit',
        circuit_rounds: 3,
        circuit_work_seconds: 40,
        circuit_rest_seconds: 20,
        circuit_round_rest_seconds: 90,
        circuit_round_rest_unit: 'sec',
      })
    )
    await user.click(screen.getByText('CIRCUITO'))
    expect(screen.getByText(/pausa entre rondas: 90 s/i)).toBeInTheDocument()
  })

  it('0 se lee como "sin pausa entre rondas"', async () => {
    const user = userEvent.setup()
    renderCard(
      block({ circuit_type: 'hiit', circuit_round_rest_seconds: 0, circuit_round_rest_unit: 'min' })
    )
    await user.click(screen.getByText('CIRCUITO'))
    expect(screen.getByText(/sin pausa entre rondas/i)).toBeInTheDocument()
  })

  it('sin pausa cargada no aparece la línea', async () => {
    const user = userEvent.setup()
    renderCard(block({ circuit_rounds: 4 }))
    await user.click(screen.getByText('CIRCUITO'))
    expect(screen.queryByText(/entre rondas/i)).not.toBeInTheDocument()
  })
})
