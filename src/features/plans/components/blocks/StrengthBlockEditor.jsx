import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import PlanExerciseRow, { PlanExerciseHeader } from '../PlanExerciseRow'
import { newStrengthExercise } from '../../builder'
import { inheritFromFirstBlockmate } from '../../helpers'

/**
 * Editor del bloque de FUERZA.
 * Mantiene el formato clásico: ejercicios con series, reps y peso por serie.
 */
export default function StrengthBlockEditor({ block, onUpdateExercises }) {
  const { t } = useTranslation()
  const list = block.exercises || []

  function addExercise() {
    onUpdateExercises([...list, newStrengthExercise(list, block.section)])
  }

  function updateExercise(index, field, value) {
    const next = list.map((ex, i) => (i === index ? { ...ex, [field]: value } : ex))
    onUpdateExercises(next)
  }

  // Versión multi-campo: aplica varios campos a la vez en un solo render,
  // evitando que llamadas sucesivas lean un `list` desactualizado del closure.
  function updateExerciseMulti(index, patches) {
    const next = list.map((ex, i) => (i === index ? { ...ex, ...patches } : ex))
    onUpdateExercises(next)
  }

  function removeExercise(index) {
    onUpdateExercises(list.filter((_, i) => i !== index))
  }

  // Q7: Cambio de letra → si ya hay otro ejercicio con esa letra, auto-numerar
  // (A2, A3...) y heredar series/descanso del primero. Si es la primera vez
  // que se usa esa letra, se setea número 1.
  function handleLetterChange(index, newLetter) {
    const patches = inheritFromFirstBlockmate({
      list,
      currentIndex: index,
      letter: newLetter,
    })
    updateExerciseMulti(index, patches)
  }

  return (
    <div>
      {list.length === 0 && (
        <p className="text-xs text-gray-400 text-center py-2">
          {t('coach.planEditor.strengthBlock.empty')}
        </p>
      )}

      {list.length > 0 && <PlanExerciseHeader />}

      {list.map((ex, i) => (
        <PlanExerciseRow
          key={ex.id || ex._key || `new-${i}`}
          ex={ex}
          index={i}
          onUpdate={updateExercise}
          onUpdateMulti={updateExerciseMulti}
          onLetterChange={handleLetterChange}
          onRemove={removeExercise}
        />
      ))}

      <button
        onClick={addExercise}
        className="inline-flex items-center gap-1.5 py-2 md:py-1 text-sm font-medium text-primary-700 hover:underline"
      >
        <Plus size={16} />
        {t('coach.planEditor.strengthBlock.addExercise')}
      </button>
    </div>
  )
}
