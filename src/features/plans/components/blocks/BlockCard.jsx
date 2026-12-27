import { useState } from 'react'
import { ChevronDown, ChevronUp, Trash2, ArrowUp, ArrowDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useExerciseCatalog } from '@/features/exercises/ExerciseCatalogContext'
import { blockDisplayTitle, blockTypeIcon, blockTypeLabel } from '../../helpers'

import StrengthBlockEditor from './StrengthBlockEditor'
import AerobicBlockEditor from './AerobicBlockEditor'
import CircuitBlockEditor from './CircuitBlockEditor'

/**
 * Card wrapper para un bloque. Header colapsable + delegación al
 * editor correspondiente según block_type.
 */
export default function BlockCard({
  block,
  strengthIndexInSection, // índice cuántico entre bloques de fuerza en la sección
  onUpdate, // (patch) => void
  onUpdateExercises, // (nextExercises) => void
  onRemove, // () => void
  onMove, // (direction: -1 | 1) => void
  canMoveUp,
  canMoveDown,
}) {
  const { t } = useTranslation()
  const { exercises } = useExerciseCatalog()
  // Fuerza arranca abierto: con un renglón por ejercicio se ve el día entero.
  // Circuito y aeróbico tienen más configuración: los ya guardados arrancan
  // plegados con su resumen, los nuevos abiertos para completarlos.
  const [open, setOpen] = useState((block.block_type || 'strength') === 'strength' || !block.id)
  const [metaOpen, setMetaOpen] = useState(false)
  const typeLabel = blockTypeLabel(block.block_type || 'strength', t)
  const title = blockDisplayTitle(block, strengthIndexInSection, t)

  const exCount = block.exercises?.length || 0
  const exNames = (block.exercises || [])
    .map((e) => exercises.find((x) => x.id === e.exercise_id)?.name)
    .filter(Boolean)
    .join(', ')
  const detail =
    block.block_type === 'aerobic'
      ? [
          block.aerobic_format && t(`workout.aerobicFormats.${block.aerobic_format}`),
          block.aerobic_total_minutes && `${block.aerobic_total_minutes} min`,
          block.aerobic_zone,
          exNames,
        ]
          .filter(Boolean)
          .join(' · ')
      : exNames

  return (
    <div className="rounded-2xl border-2 border-gray-200 bg-white overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-2.5 bg-gray-50 border-b border-gray-100">
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex-1 flex items-center gap-2 text-left"
        >
          <span className="text-lg flex-shrink-0">{blockTypeIcon(block.block_type)}</span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-gray-900 truncate">{title}</p>
            <p className="text-[11px] text-gray-400">
              {typeLabel}
              {exCount > 0 && t('coach.planEditor.blockCard.exercisesCount', { count: exCount })}
            </p>
            {!open && detail && <p className="text-xs text-gray-500 truncate">{detail}</p>}
          </div>
          {open ? (
            <ChevronUp size={16} className="text-gray-400 flex-shrink-0" />
          ) : (
            <ChevronDown size={16} className="text-gray-400 flex-shrink-0" />
          )}
        </button>

        {/* Reorder */}
        <div className="flex items-center gap-0.5 flex-shrink-0">
          <button
            onClick={() => onMove(-1)}
            disabled={!canMoveUp}
            className="p-1 text-gray-400 hover:bg-gray-100 rounded disabled:opacity-30 disabled:cursor-not-allowed"
            title={t('coach.planEditor.blockCard.moveUp')}
          >
            <ArrowUp size={14} />
          </button>
          <button
            onClick={() => onMove(1)}
            disabled={!canMoveDown}
            className="p-1 text-gray-400 hover:bg-gray-100 rounded disabled:opacity-30 disabled:cursor-not-allowed"
            title={t('coach.planEditor.blockCard.moveDown')}
          >
            <ArrowDown size={14} />
          </button>
          <button
            onClick={onRemove}
            className="p-1 text-red-400 hover:bg-red-50 rounded"
            title={t('coach.planEditor.blockCard.remove')}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {/* Body */}
      {open && (
        <div className="p-3 space-y-3">
          {block.block_type === 'strength' && (
            <StrengthBlockEditor
              block={block}
              onUpdate={onUpdate}
              onUpdateExercises={onUpdateExercises}
            />
          )}

          {block.block_type === 'aerobic' && (
            <AerobicBlockEditor
              block={block}
              onUpdate={onUpdate}
              onUpdateExercises={onUpdateExercises}
            />
          )}

          {block.block_type === 'circuit' && (
            <CircuitBlockEditor
              block={block}
              onUpdate={onUpdate}
              onUpdateExercises={onUpdateExercises}
            />
          )}

          {/* Título y notas: se tocan poco, van plegados con la nota a la vista */}
          <button
            type="button"
            onClick={() => setMetaOpen((o) => !o)}
            aria-expanded={metaOpen}
            className="w-full flex items-center gap-1.5 py-1 text-xs text-gray-500 text-left"
          >
            {metaOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            <span className="flex-shrink-0 font-medium">
              {t('coach.planEditor.blockCard.titleAndNotes')}
            </span>
            {!metaOpen && block.notes && <span className="truncate">· {block.notes}</span>}
          </button>
          {metaOpen && (
            <div className="space-y-3">
              {/* Título opcional del bloque */}
              <div>
                <label className="text-xs text-gray-500 mb-1 block">
                  {t('coach.planEditor.blockCard.titleLabel')}
                </label>
                <input
                  className="input text-sm"
                  placeholder={t('coach.planEditor.blockCard.titlePlaceholder', {
                    type: typeLabel,
                  })}
                  value={block.title || ''}
                  onChange={(e) => onUpdate({ title: e.target.value })}
                />
              </div>

              {/* Notas técnicas del bloque */}
              <div>
                <label className="text-xs text-gray-500 mb-1 block">
                  {t('coach.planEditor.blockCard.notesLabel')}
                </label>
                <textarea
                  className="input text-sm resize-none"
                  rows={2}
                  placeholder={t('coach.planEditor.blockCard.notesPlaceholder')}
                  value={block.notes || ''}
                  onChange={(e) => onUpdate({ notes: e.target.value })}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
