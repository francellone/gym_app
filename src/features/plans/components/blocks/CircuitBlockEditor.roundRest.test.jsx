/**
 * v91 — Pausa entre rondas en el armador del circuito.
 * Render con props a mano: sin red (supabase mockeado por las dudas).
 */
import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createSupabaseMock } from '@/test/mocks/supabase'

vi.mock('@/lib/supabase', () => ({ supabase: createSupabaseMock() }))

import CircuitBlockEditor from './CircuitBlockEditor'
import { emptyCircuitBlock, uiBlockToDB } from '../../helpers'

function Harness({ initial, onChange }) {
  const [block, setBlock] = useState(initial)
  return (
    <CircuitBlockEditor
      block={block}
      onUpdate={(patch) =>
        setBlock((b) => {
          const next = { ...b, ...patch }
          onChange?.(next)
          return next
        })
      }
      onUpdateExercises={() => {}}
    />
  )
}

describe('armador: pausa entre rondas', () => {
  it('HIIT y Libre la ofrecen; AMRAP y EMOM no', () => {
    for (const [type, shown] of [
      ['hiit', true],
      ['free', true],
      ['amrap', false],
      ['emom', false],
    ]) {
      const { unmount } = render(
        <Harness initial={{ ...emptyCircuitBlock('day_a'), circuit_type: type }} />
      )
      expect(!!screen.queryByText(/pausa entre rondas/i)).toBe(shown)
      unmount()
    }
  })

  it('el descanso de HIIT ahora dice que es entre ejercicios', () => {
    render(<Harness initial={{ ...emptyCircuitBlock('day_a'), circuit_type: 'hiit' }} />)
    expect(screen.getByText(/descanso entre ejercicios/i)).toBeInTheDocument()
  })

  it('arranca en minutos y al pasar a segundos convierte el número', async () => {
    const user = userEvent.setup()
    let last
    render(
      <Harness
        initial={{ ...emptyCircuitBlock('day_a'), circuit_type: 'free' }}
        onChange={(b) => (last = b)}
      />
    )
    const unit = screen.getByRole('combobox', { name: /unidad de la pausa/i })
    expect(unit).toHaveValue('min')
    await user.type(screen.getByPlaceholderText('1'), '1.5')
    await user.selectOptions(unit, 'sec')
    expect(screen.getByDisplayValue('90')).toBeInTheDocument()
    expect(uiBlockToDB(last, 'p', 0).circuit_round_rest_seconds).toBe(90)
    expect(uiBlockToDB(last, 'p', 0).circuit_round_rest_unit).toBe('sec')
  })
})
