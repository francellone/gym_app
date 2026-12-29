import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/exercises/ExerciseCatalogContext', () => ({
  useExerciseCatalog: () => ({
    exercises: [
      { id: 'e1', name: 'Hip Thrust', default_weight_mode: 'with_weight' },
      { id: 'e2', name: 'Plancha', default_weight_mode: 'bodyweight' },
    ],
    exerciseTags: [],
    tagAssignments: [],
    libraries: [],
    upsertExercise: () => {},
  }),
}))
vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'c1' } }) }))

import StrengthBlockEditor from './blocks/StrengthBlockEditor'
import { emptyPlanExercise, suggestedPseLabel } from '../helpers'

const exercise = (over) => ({ ...emptyPlanExercise('day_a'), id: 'x1', exercise_id: 'e1', ...over })

function setup(initial) {
  const latest = { current: initial }
  function Harness() {
    const [list, setList] = useState(initial)
    latest.current = list
    return (
      <StrengthBlockEditor
        block={{ section: 'day_a', exercises: list }}
        onUpdateExercises={setList}
      />
    )
  }
  render(<Harness />)
  return latest
}

const field = (label) => screen.getByLabelText(`${label} · Hip Thrust`)

describe('renglón de ejercicio del armador', () => {
  it('se edita sin abrir el detalle y el valor va a todas las series', () => {
    const latest = setup([
      exercise({
        suggested_sets: '3',
        suggested_reps_array: ['8', '8', '8'],
        suggested_weights_array: ['40', '40', '40'],
      }),
    ])
    expect(screen.queryByText('Notas técnicas')).not.toBeInTheDocument()

    fireEvent.change(field('Reps'), { target: { value: '10' } })
    fireEvent.change(field('Peso (kg)'), { target: { value: '45' } })
    fireEvent.change(field('Series'), { target: { value: '4' } })
    fireEvent.change(field('Descanso'), { target: { value: '2m' } })
    fireEvent.change(field('PSE sugerida'), { target: { value: 'Muy duro (7-9)' } })

    expect(latest.current[0]).toMatchObject({
      suggested_sets: '4',
      suggested_reps_array: ['10', '10', '10', '10'],
      suggested_weights_array: ['45', '45', '45', '45'],
      rest_time: '2m',
      suggested_pse: 'Muy duro (7-9)',
    })
  })

  it('con valores distintos por serie muestra el resumen y no los pisa', () => {
    const latest = setup([
      exercise({
        suggested_sets: '3',
        suggested_reps_array: ['10', '8', '6'],
        suggested_weights_array: ['40', '45', '50'],
      }),
    ])
    expect(screen.queryByLabelText('Reps · Hip Thrust')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Editar valores por serie: 10/8/6' }))
    fireEvent.change(screen.getByDisplayValue('6'), { target: { value: '5' } })
    expect(latest.current[0].suggested_reps_array).toEqual(['10', '8', '5'])
    expect(latest.current[0].suggested_weights_array).toEqual(['40', '45', '50'])
  })

  it('en % del máximo la carga del renglón edita el porcentaje', () => {
    const latest = setup([exercise({ weight_mode: 'pct_1rm', pct_1rm: '70' })])
    fireEvent.change(field('% del máximo'), { target: { value: '75' } })
    expect(latest.current[0].pct_1rm).toBe('75')
    expect(screen.queryByLabelText('Peso (kg) · Hip Thrust')).not.toBeInTheDocument()
  })

  it('un ejercicio nuevo abre el selector y se pliega al elegir', () => {
    setup([])
    fireEvent.click(screen.getByRole('button', { name: 'Agregar ejercicio' }))
    expect(screen.getByText('Notas técnicas')).toBeInTheDocument()
    fireEvent.change(screen.getByDisplayValue(/Seleccionar/i), { target: { value: 'e2' } })
    expect(screen.queryByText('Notas técnicas')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Plancha' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Peso (kg) · Plancha')).not.toBeInTheDocument()
  })

  it('acepta un esfuerzo puntual y conserva los rangos y el texto viejo', () => {
    const latest = setup([exercise({ suggested_pse: 'duro - muy duro' })])
    expect(field('PSE sugerida')).toHaveValue('duro - muy duro')
    fireEvent.change(field('PSE sugerida'), { target: { value: '8' } })
    expect(latest.current[0].suggested_pse).toBe('8')
    fireEvent.change(field('PSE sugerida'), { target: { value: 'Muy duro (7-9)' } })
    expect(latest.current[0].suggested_pse).toBe('Muy duro (7-9)')
    expect(suggestedPseLabel('8', (k) => k)).toBe('8 · workout.pseShort.8')
    expect(suggestedPseLabel('duro', (k) => k)).toBe('duro')
  })
})
