import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Copy, MoreHorizontal, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

/** Menú de un bloque: duplicar, mover y borrar. Se cierra afuera o con Escape. */
export default function BlockMenu({
  title,
  onDuplicate,
  onMove,
  onRemove,
  canMoveUp,
  canMoveDown,
  buttonClass,
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)
  const triggerRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false)
    }
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const items = [
    { label: t('coach.planEditor.blockCard.duplicate'), icon: Copy, run: onDuplicate },
    {
      label: t('coach.planEditor.blockCard.moveUp'),
      icon: ArrowUp,
      run: () => onMove(-1),
      disabled: !canMoveUp,
    },
    {
      label: t('coach.planEditor.blockCard.moveDown'),
      icon: ArrowDown,
      run: () => onMove(1),
      disabled: !canMoveDown,
    },
    { label: t('coach.planEditor.blockCard.remove'), icon: Trash2, run: onRemove, danger: true },
  ]

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={t('coach.planEditor.blockCard.menu', { block: title })}
        title={t('coach.planEditor.blockCard.menuShort')}
        className={buttonClass}
      >
        <MoreHorizontal size={16} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-10 w-48 py-1 bg-white border border-linea rounded-xl shadow-flotante">
          {items.map(({ label, icon: Icon, run, disabled, danger }) => (
            <button
              key={label}
              type="button"
              disabled={disabled}
              onClick={() => {
                setOpen(false)
                run()
              }}
              className={`w-full flex items-center gap-2 px-3 py-3 md:py-2 text-sm text-left disabled:opacity-40 ${
                danger ? 'text-red-600 hover:bg-red-50' : 'text-tinta hover:bg-durazno-50'
              }`}
            >
              <Icon size={14} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
