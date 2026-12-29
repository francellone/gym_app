// ============================================================
// Operaciones del armador que comparten "Nuevo plan" y "Editar plan":
// agregar desde la biblioteca, duplicar bloques y copiar días.
// Todo lo que se copia nace SIN id: al guardar se inserta como nuevo y el
// original no se toca.
// ============================================================
import {
  emptyBlock,
  emptyCircuitExercise,
  emptyPlanExercise,
  inheritFromFirstBlockmate,
} from './helpers'

// Identidad para React de lo que todavía no tiene id de base. No se guarda
// (uiBlockToDB y uiExToDBEx arman la fila campo por campo).
let keySeq = 0
export function nextUiKey() {
  keySeq += 1
  return `ui-${keySeq}`
}

/**
 * Ejercicio nuevo al final de un bloque de fuerza. Sigue la última letra usada
 * (A1 + B1 + agregar → B2) y hereda series y descanso del primero de esa letra.
 */
export function newStrengthExercise(list, section, exerciseId = '') {
  const ex = { ...emptyPlanExercise(section), _key: nextUiKey(), exercise_id: exerciseId }
  ex.order_index = list.length
  const lastLetter = [...list].reverse().find((e) => e?.block_letter)?.block_letter
  if (lastLetter) ex.block_letter = lastLetter
  if (ex.block_letter) {
    Object.assign(
      ex,
      inheritFromFirstBlockmate({
        list: [...list, ex],
        currentIndex: list.length,
        letter: ex.block_letter,
      })
    )
  }
  return ex
}

/** El aeróbico lleva un solo ejercicio, que se elige adentro del bloque. */
export function acceptsLibraryExercise(block) {
  return !!block && block.block_type !== 'aerobic'
}

export function withLibraryExercise(block, exerciseId) {
  const list = block.exercises || []
  const ex =
    block.block_type === 'circuit'
      ? {
          ...emptyCircuitExercise(),
          _key: nextUiKey(),
          exercise_id: exerciseId,
          order_index: list.length,
        }
      : newStrengthExercise(list, block.section, exerciseId)
  return [...list, ex]
}

export function cloneBlock(block, section = block.section) {
  return {
    ...block,
    id: null,
    _key: nextUiKey(),
    section,
    exercises: (block.exercises || []).map((ex) => ({
      ...ex,
      id: null,
      _key: nextUiKey(),
      suggested_reps_array: [...(ex.suggested_reps_array || [])],
      suggested_weights_array: [...(ex.suggested_weights_array || [])],
    })),
  }
}

/** Cambia la cantidad de series y ajusta reps y kilos: las nuevas repiten la última. */
export function resizeSets(ex, value) {
  const n = parseInt(value) || 0
  const fit = (arr) => {
    const list = arr || []
    if (n === 0) return ['']
    if (n <= list.length) return list.slice(0, n)
    return [...list, ...Array(n - list.length).fill(list[list.length - 1] || '')]
  }
  return {
    suggested_sets: value,
    suggested_reps_array: fit(ex.suggested_reps_array),
    suggested_weights_array: fit(ex.suggested_weights_array),
  }
}

const reindex = (blocks) => blocks.map((b, i) => ({ ...b, order_index: i }))

export function addBlockTo(planBlocks, section, type, exerciseId = null) {
  const current = planBlocks[section] || []
  const block = { ...emptyBlock(type, section, current.length), _key: nextUiKey() }
  if (exerciseId) block.exercises = withLibraryExercise(block, exerciseId)
  return { ...planBlocks, [section]: [...current, block] }
}

export function duplicateBlockIn(planBlocks, section, index) {
  const current = planBlocks[section] || []
  if (!current[index]) return planBlocks
  const next = [...current]
  next.splice(index + 1, 0, cloneBlock(current[index]))
  return { ...planBlocks, [section]: reindex(next) }
}

/** Suma los bloques de un día al final de otro. No reemplaza lo que ya haya. */
export function copyDayTo(planBlocks, from, to) {
  if (from === to) return planBlocks
  const copies = (planBlocks[from] || []).map((b) => cloneBlock(b, to))
  return { ...planBlocks, [to]: reindex([...(planBlocks[to] || []), ...copies]) }
}
