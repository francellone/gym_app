import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import '@/i18n'
import i18n from '@/i18n'
import { ExerciseCatalogProvider } from '@/features/exercises/ExerciseCatalogContext'
import PlanWeekGrid from './PlanWeekGrid'
import { EffortUnitContext } from '../effortUnit'
import { emptyPlanExercise } from '../helpers'

const catalog = {
  exercises: [{ id: 'e1', name: 'Hip Thrust', default_weight_mode: 'with_weight' }],
  exerciseTags: [],
  tagAssignments: [],
}
let latest

function Harness({ unit = 'pse', onWeekEffort = () => {} }) {
  const [exercises, setExercises] = useState([
    {
      ...emptyPlanExercise('day_a'),
      exercise_id: 'e1',
      suggested_sets: '4',
      suggested_reps_array: ['3', '3', '3', '3'],
      suggested_weights_array: ['70', '70', '70', '70'],
      suggested_pse: '6',
    },
  ])
  latest = exercises[0]
  return (
    <ExerciseCatalogProvider catalog={catalog}>
      <EffortUnitContext.Provider value={unit}>
        <PlanWeekGrid
          blocks={[{ id: 'b', block_type: 'strength', exercises }]}
          titles={['Fuerza']}
          durationWeeks={3}
          onDurationWeeksChange={() => {}}
          onUpdateExercises={(_, next) => setExercises(next)}
          onWeekEffort={onWeekEffort}
          multipleDays
        />
      </EffortUnitContext.Provider>
    </ExerciseCatalogProvider>
  )
}

beforeEach(() => i18n.changeLanguage('es'))

it('guarda solo lo que cambia y deja los kilos a elección', () => {
  render(<Harness />)
  const kg = screen.getByLabelText('Peso (kg) · Hip Thrust · Semana 2')
  expect(kg.placeholder).toBe('70')
  fireEvent.change(screen.getByLabelText('Reps · Hip Thrust · Semana 2'), {
    target: { value: '5' },
  })
  expect(latest.week_targets).toEqual({ 2: { reps: '5' } })
  expect(kg.placeholder).toBe('a elegir')
  expect(latest.suggested_reps_array).toEqual(['3', '3', '3', '3'])
})

it('la semana 1 edita los valores del plan', () => {
  render(<Harness />)
  fireEvent.change(screen.getByLabelText('Series · Hip Thrust · Semana 1'), {
    target: { value: '5' },
  })
  expect(latest.suggested_sets).toBe('5')
  expect(latest.suggested_reps_array).toHaveLength(5)
  expect(latest.week_targets).toEqual({})
})

it('en RIR muestra la equivalencia y aplica el esfuerzo a toda la semana en PSE', () => {
  const onWeekEffort = vi.fn()
  render(<Harness unit="rir" onWeekEffort={onWeekEffort} />)
  expect(screen.getAllByText('PSE 6')).toHaveLength(3)
  const all = screen.getByLabelText('RIR para todos los ejercicios de la semana 2')
  fireEvent.change(all, { target: { value: '8' } })
  expect(onWeekEffort).toHaveBeenCalledWith(2, '8', true)
})
