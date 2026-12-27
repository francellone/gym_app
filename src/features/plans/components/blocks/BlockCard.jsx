import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Copy, Pencil, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useExerciseCatalog } from '@/features/exercises/ExerciseCatalogContext'
import { blockTypeLabel } from '../../helpers'

import StrengthBlockEditor from './StrengthBlockEditor'
import AerobicBlockEditor from './AerobicBlockEditor'
import CircuitBlockEditor from './CircuitBlockEditor'

/**
 * Card wrapper para un bloque. Header colapsable + delegación al
 * editor correspondiente según block_type.
 */
export default function BlockCard({
  block,
  number, // posición en el día
  title,
  onUpdate, // (patch) => void
  onUpdateExercises, // (nextExercises) => void
  onRemove, // () => void
  onDuplicate, // () => void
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

  const iconButton =
    'px-1.5 py-2.5 md:py-1.5 text-gray-500 hover:bg-gray-100 rounded-lg disabled:opacity-30 disabled:cursor-not-allowed'

  return (
    <div className="rounded-2xl border border-linea bg-white overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-1 pl-2.5 pr-1.5 py-1.5 bg-gray-50">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
        >
          <span
            aria-hidden="true"
            className="flex-shrink-0 w-7 h-7 rounded-full bg-durazno-100 text-primary-700 text-xs font-bold flex items-center justify-center"
          >
            {number}
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-bold text-tinta leading-snug truncate">
              {title}
            </span>
            <span className="block text-[11px] text-texto2 truncate">
              {typeLabel}
              {exCount > 0 && t('coach.planEditor.blockCard.exercisesCount', { count: exCount })}
              {!open && detail && ` · ${detail}`}
            </span>
          </span>
        </button>

        <div className="flex items-center flex-shrink-0">
          <button
            type="button"
            onClick={() => {
              setMetaOpen(!(open && metaOpen))
              setOpen(true)
            }}
            aria-expanded={open && metaOpen}
            aria-label={t('coach.planEditor.blockCard.titleAndNotes')}
            title={t('coach.planEditor.blockCard.titleAndNotes')}
            className={iconButton}
          >
            <Pencil size={14} />
          </button>
          <button
            type="button"
            onClick={onDuplicate}
            aria-label={t('coach.planEditor.blockCard.duplicate')}
            title={t('coach.planEditor.blockCard.duplicate')}
            className={iconButton}
          >
            <Copy size={14} />
          </button>
          <button
            type="button"
            onClick={() => onMove(-1)}
            disabled={!canMoveUp}
            aria-label={t('coach.planEditor.blockCard.moveUp')}
            title={t('coach.planEditor.blockCard.moveUp')}
            className={iconButton}
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={!canMoveDown}
            aria-label={t('coach.planEditor.blockCard.moveDown')}
            title={t('coach.planEditor.blockCard.moveDown')}
            className={iconButton}
          >
            <ArrowDown size={14} />
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label={t('coach.planEditor.blockCard.remove')}
            title={t('coach.planEditor.blockCard.remove')}
            className="px-1.5 py-2.5 md:py-1.5 text-red-400 hover:bg-red-50 rounded-lg"
          >
            <Trash2 size={14} />
          </button>
          <span
            aria-hidden="true"
            onClick={() => setOpen((o) => !o)}
            className="p-1.5 cursor-pointer"
          >
            {open ? (
              <ChevronUp size={16} className="text-gray-500" />
            ) : (
              <ChevronDown size={16} className="text-gray-500" />
            )}
          </span>
        </div>
      </div>

      {/* Body */}
      {open && (
        <div className="px-2.5 py-2 space-y-2">
          {metaOpen ? (
            <div className="space-y-2 pb-1">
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
          ) : (
            block.notes && <p className="text-xs text-texto2 whitespace-pre-line">{block.notes}</p>
          )}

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
        </div>
      )}
    </div>
  )
}
