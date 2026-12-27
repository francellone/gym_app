import { describe, expect, it } from 'vitest'
import { addBlockTo, copyDayTo, duplicateBlockIn, withLibraryExercise } from './builder'
import { emptyPlanExercise, uiBlockToDB, uiExToDBEx } from './helpers'

const ex = (id, letter, number, over = {}) => ({
  ...emptyPlanExercise('day_a'),
  id,
  exercise_id: `cat-${id}`,
  block_letter: letter,
  block_number: number,
  suggested_reps_array: ['8', '8'],
  ...over,
})
const block = (id, exercises, over = {}) => ({
  id,
  section: 'day_a',
  block_type: 'strength',
  order_index: 0,
  title: id,
  exercises,
  ...over,
})

describe('armador: copiar', () => {
  it('duplicar un bloque lo pone al lado, sin ids y sin compartir valores', () => {
    const plan = { day_a: [block('b1', [ex('x1', 'A', '1')]), block('b2', [])] }
    const next = duplicateBlockIn(plan, 'day_a', 0)
    expect(next.day_a.map((b) => [b.id, b.title, b.order_index])).toEqual([
      ['b1', 'b1', 0],
      [null, 'b1', 1],
      ['b2', 'b2', 2],
    ])
    const copy = next.day_a[1]
    expect(copy.exercises[0]).toMatchObject({ id: null, exercise_id: 'cat-x1' })
    copy.exercises[0].suggested_reps_array[0] = '99'
    expect(plan.day_a[0].exercises[0].suggested_reps_array[0]).toBe('8')
  })

  it('copiar un día suma al final del otro y no toca ninguno de los originales', () => {
    const plan = { day_a: [block('b1', [ex('x1', 'A', '1')])], day_b: [block('b9', [])] }
    const next = copyDayTo(plan, 'day_a', 'day_b')
    expect(next.day_a).toBe(plan.day_a)
    expect(next.day_b.map((b) => [b.id, b.section, b.order_index])).toEqual([
      ['b9', 'day_a', 0],
      [null, 'day_b', 1],
    ])
    expect(copyDayTo(plan, 'day_a', 'day_a')).toBe(plan)
  })

  it('lo interno del armador no llega a la base', () => {
    const plan = duplicateBlockIn({ day_a: [block('b1', [ex('x1', 'A', '1')])] }, 'day_a', 0)
    const copy = plan.day_a[1]
    expect(uiBlockToDB(copy, 'p', 1)).not.toHaveProperty('_key')
    expect(uiExToDBEx(copy.exercises[0], 'p', 'day_a', 0, 'b')).not.toHaveProperty('_key')
  })
})

describe('armador: agregar desde la biblioteca', () => {
  it('en fuerza sigue la última letra y hereda series y descanso', () => {
    const b = block('b1', [
      ex('x1', 'A', '1'),
      ex('x2', 'B', '1', { suggested_sets: '4', rest_time: '90s' }),
    ])
    expect(withLibraryExercise(b, 'nuevo')[2]).toMatchObject({
      exercise_id: 'nuevo',
      block_letter: 'B',
      block_number: '2',
      suggested_sets: '4',
      rest_time: '90s',
    })
  })
  it('en circuito agrega un ejercicio de circuito', () => {
    const b = block('c', [], { block_type: 'circuit' })
    expect(withLibraryExercise(b, 'nuevo')[0]).toMatchObject({
      exercise_id: 'nuevo',
      exercise_mode: 'reps',
      block_letter: '',
    })
  })
  it('en un día vacío crea el bloque con el ejercicio adentro', () => {
    const next = addBlockTo({}, 'day_a', 'strength', 'nuevo')
    expect(next.day_a[0].exercises[0].exercise_id).toBe('nuevo')
  })
})
