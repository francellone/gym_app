// v90 — el día opcional se marca con ⭐ y aparece en la leyenda.
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import DayTalliesBadge from './DayTalliesBadge'

const tallies = {
  day_a: { entero: 2, parcial: 0, total: 2, days: new Set() },
  day_c: { entero: 1, parcial: 0, total: 1, days: new Set() },
}

describe('DayTalliesBadge con días opcionales', () => {
  it('marca el opcional con estrella y lo explica en la leyenda', () => {
    render(<DayTalliesBadge tallies={tallies} showLegend optionalIds={['day_c']} />)
    expect(screen.getByText('⭐ Día C')).toBeTruthy()
    expect(screen.getByText('Día A')).toBeTruthy()
    expect(screen.getByText(/opcional/)).toBeTruthy()
  })

  it('sin opcionales no cambia nada', () => {
    render(<DayTalliesBadge tallies={tallies} showLegend />)
    expect(screen.queryByText(/⭐/)).toBeNull()
    expect(screen.queryByText(/opcional/)).toBeNull()
  })

  it('muestra días más allá del D (antes quedaban ocultos)', () => {
    render(
      <DayTalliesBadge
        tallies={{ day_e: { entero: 1, parcial: 0, total: 1, days: new Set() } }}
        optionalIds={['day_e']}
      />
    )
    expect(screen.getByText('⭐ Día E')).toBeTruthy()
  })
})
