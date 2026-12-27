import { AlertCircle, ArrowLeft, Save } from 'lucide-react'
import { useTranslation } from 'react-i18next'

/** Barra fija del armador: volver, qué plan es, y Guardar siempre a mano. */
export default function PlanEditorHeader({
  eyebrow,
  title,
  saveLabel,
  saving,
  error,
  onBack,
  onSave,
  topClass,
}) {
  const { t } = useTranslation()
  return (
    <div className={`sticky ${topClass} z-20 -mx-4 px-4 py-2 bg-fondo border-b border-linea`}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label={t('common.back')}
          className="btn-ghost p-2 flex-shrink-0"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="flex-1 min-w-0">
          <p className="text-xs text-texto2">{eyebrow}</p>
          <h1 className="text-lg font-bold text-tinta leading-tight truncate">{title}</h1>
        </div>
        <button
          type="button"
          onClick={onSave}
          disabled={saving}
          className="btn-primary text-base py-2.5 flex items-center justify-center gap-2 flex-shrink-0"
        >
          {saving ? (
            <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
          ) : (
            <Save size={16} aria-hidden="true" />
          )}
          {saveLabel}
        </button>
      </div>
      {error && (
        <div
          role="alert"
          className="mt-2 flex items-center gap-2 text-red-700 bg-red-50 rounded-xl p-3 text-sm"
        >
          <AlertCircle size={16} className="flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  )
}
