/**
 * FORMULARIO DE INGRESO – VISTA ESTUDIANTE
 *
 * Renderiza el formulario completo asignado por el coach.
 * Gestiona:
 *   - Navegación paso a paso por módulos
 *   - Lógica condicional (muestra/oculta preguntas automáticamente)
 *   - Validación antes de avanzar al siguiente módulo
 *   - Guardado de progreso (draft) para retomar luego
 *   - Envío final al backend
 *
 * Props:
 *   - assignment: objeto { id, form_snapshot } de Supabase
 *   - studentId: string
 *   - onSubmit: fn(responses) → guarda en Supabase
 *   - onSaveDraft: fn(responses) → guarda borrador (debe tirar error si falla)
 *   - initialResponses: respuestas de un borrador guardado en la base
 *
 * 2026-10-14 (reporte "Finalizar no hace nada", Diana): el avance se guarda
 * solo en el dispositivo y en la base al pasar de página; al volver se
 * recupera; al enviar con algo incompleto se baja hasta la pregunta y se
 * avisa cuántas faltan.
 */

import { useState, useCallback, useMemo, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import QuestionField from './QuestionField'
import {
  getVisibleQuestions,
  validateModule,
  validateForm,
  cleanHiddenResponses,
  isQuestionRequired,
} from '../shared/conditionalLogic.js'
import { resolveFormForLanguage, resolveTemplateName } from '../../schema/resolve-form-language.js'
import {
  readLocalDraft,
  writeLocalDraft,
  clearLocalDraft,
  pickInitialResponses,
} from '../shared/draftStorage.js'

export default function FormRenderer({
  assignment,
  studentId: _studentId,
  onSubmit,
  onSaveDraft,
  initialResponses = null,
  onFinish, // fn() opcional → botón "Ir al inicio" en pantalla de éxito
  previewLanguage, // opcional: fuerza el idioma (preview del coach en modo bilingüe)
}) {
  const { t, i18n } = useTranslation()

  // Plantillas bilingües: el snapshot se resuelve al idioma del alumno
  // (i18n.language = profiles.language, ver src/i18n/index.js). El resolver
  // traduce lo que se MUESTRA, filtra preguntas hidden_for ANTES de la
  // validación (una required oculta no puede bloquear el envío) y elimina
  // módulos que quedan vacíos. Las respuestas guardan valores canónicos.
  const lang = previewLanguage || i18n.language
  const config = useMemo(
    () => resolveFormForLanguage(assignment?.form_snapshot, lang),
    [assignment?.form_snapshot, lang]
  )
  const isFollowUp = assignment?.form_kind === 'follow_up' || config?.kind === 'follow_up'

  const allModules = useMemo(() => {
    if (!config) return []
    return [
      ...(config.modules || []).filter((m) => m.enabled).sort((a, b) => a.order - b.order),
      config.consent,
    ].filter(Boolean)
  }, [config])

  // Un formulario puede quedarse SIN NINGÚN PASO: módulos deshabilitados, o
  // (el caso real que rompió) todas las preguntas marcadas "solo para alumnos
  // en el otro idioma" → el resolver las filtra y no queda nada. Antes eso
  // dejaba el botón "¡Empezar!" sin destino: el alumno lo apretaba y no pasaba
  // nada, sin ningún cartel. Ahora se dice explícitamente.
  const hasSteps = allModules.length > 0

  // v83: el check-in semanal es una sola pantalla, sin la intro de "¡Empezar!".
  const firstStep = config?.skip_intro && hasSteps ? 1 : 0
  const [currentStep, setCurrentStep] = useState(firstStep) // 0 = intro
  const assignmentId = assignment?.id || null
  const [responses, setResponses] = useState(() =>
    pickInitialResponses(readLocalDraft(assignmentId), initialResponses)
  )
  const [errors, setErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  // 'idle' | 'saving' | 'saved' | 'error' — feedback del botón "Guardar borrador"
  const [draftState, setDraftState] = useState('idle')
  // Pedido de bajar hasta la primera pregunta con error DESPUÉS de renderizar
  // (al enviar, el paso cambia y las preguntas todavía no están en pantalla).
  const [scrollToError, setScrollToError] = useState(false)

  // Respaldo local en cada cambio (el preview del coach no tiene asignación).
  useEffect(() => {
    if (!submitted) writeLocalDraft(assignmentId, responses)
  }, [assignmentId, responses, submitted])

  useEffect(() => {
    if (!scrollToError) return
    const id = requestAnimationFrame(() => {
      const firstError = document.querySelector('[data-error="true"]')
      firstError?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
      setScrollToError(false)
    })
    return () => cancelAnimationFrame(id)
  }, [scrollToError, currentStep, errors])

  const totalSteps = allModules.length + 1 // +1 por intro
  const isIntro = currentStep === 0
  const isLastStep = currentStep === totalSteps - 1
  const currentModule = isIntro ? null : allModules[currentStep - 1]

  // ──────────────────────────────────────────────────────────
  // Respuestas
  // ──────────────────────────────────────────────────────────

  const handleAnswer = useCallback((questionId, value) => {
    setResponses((prev) => ({ ...prev, [questionId]: value }))
    setDraftState('idle')
    // Limpiar error de esa pregunta al responder
    setErrors((prev) => {
      const next = { ...prev }
      delete next[questionId]
      return next
    })
  }, [])

  // ──────────────────────────────────────────────────────────
  // Navegación
  // ──────────────────────────────────────────────────────────

  const validateCurrentModule = useCallback(() => {
    if (!currentModule) return true
    const visible = getVisibleQuestions(currentModule.questions, responses)
    const { valid, missing } = validateModule(visible, responses)

    if (!valid) {
      const newErrors = {}
      missing.forEach((id) => {
        const q = visible.find((qq) => qq.id === id)
        newErrors[id] = q?.displayRequiredMessage || q?.requiredMessage || t('forms.requiredField')
      })
      setErrors(newErrors)
      return false
    }

    setErrors({})
    return true
  }, [currentModule, responses, t])

  const handleNext = () => {
    if (!validateCurrentModule()) {
      setScrollToError(true)
      return
    }
    if (currentStep < totalSteps - 1) {
      // Al dejar una página con respuestas, borrador en la base sin molestar:
      // si falla, el respaldo local sigue estando.
      if (!isIntro) saveDraftQuietly()
      setCurrentStep((s) => s + 1)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  const cleanedResponses = () =>
    cleanHiddenResponses(
      allModules.flatMap((m) => m.questions),
      responses
    )

  const saveDraftQuietly = () => {
    if (!onSaveDraft) return
    Promise.resolve()
      .then(() => onSaveDraft(cleanedResponses()))
      .catch((err) => console.warn('Borrador no guardado en la base:', err))
  }

  const handleBack = () => {
    if (currentStep > firstStep) {
      setCurrentStep((s) => s - 1)
      setErrors({})
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  const handleSaveDraft = async () => {
    if (!onSaveDraft) return
    setDraftState('saving')
    try {
      await onSaveDraft(cleanedResponses())
      setDraftState('saved')
    } catch (err) {
      console.error('Draft save failed:', err)
      setDraftState('error')
    }
  }

  // ──────────────────────────────────────────────────────────
  // Envío final
  // ──────────────────────────────────────────────────────────

  const handleSubmit = async () => {
    // Validar todos los módulos antes de enviar
    const { valid, errorsByModule } = validateForm(allModules, responses)
    if (!valid) {
      // Ir al primer módulo con errores
      const firstErrorModuleIdx = allModules.findIndex((m) => errorsByModule[m.id])
      if (firstErrorModuleIdx >= 0) {
        const errorModule = allModules[firstErrorModuleIdx]
        setCurrentStep(firstErrorModuleIdx + 1)
        const newErrors = {}
        errorsByModule[errorModule.id].forEach((id) => {
          const q = (errorModule.questions || []).find((qq) => qq.id === id)
          newErrors[id] =
            q?.displayRequiredMessage || q?.requiredMessage || t('forms.requiredField')
        })
        setErrors(newErrors)
        setScrollToError(true)
      }
      return
    }

    setSubmitting(true)
    try {
      const cleaned = cleanHiddenResponses(
        allModules.flatMap((m) => m.questions),
        responses
      )
      // Backward-compat: assignments viejos generados antes de 2026-05-15
      // tienen el snapshot con id='lesiones_detalle'. El back ahora lee
      // 'descripcion_lesiones' del JSON (process_intake_submission). Si
      // existe el id viejo y no el nuevo, copiamos el valor para que la
      // función del back pueda leerlo y satisfacer el CHECK.
      if (cleaned.lesiones_detalle && !cleaned.descripcion_lesiones) {
        cleaned.descripcion_lesiones = cleaned.lesiones_detalle
      }
      await onSubmit?.(cleaned)
      clearLocalDraft(assignmentId)
      setSubmitted(true)
    } catch (err) {
      // El caller (IntakeFormPage / FollowUpFormPage) ya muestra el error en
      // pantalla via su propio estado. Acá sólo prevenimos que escale como
      // unhandled rejection y que el form quede en estado "enviado" mentiroso.
      console.error('Form submit failed:', err)
    } finally {
      setSubmitting(false)
    }
  }

  // ──────────────────────────────────────────────────────────
  // Pantalla de éxito
  // ──────────────────────────────────────────────────────────

  if (submitted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="text-center space-y-4 max-w-sm">
          <div className="text-6xl">🎉</div>
          <h1 className="text-2xl font-bold text-gray-900">{t('forms.successTitle')}</h1>
          <p className="text-gray-500">{t('forms.successBody')}</p>
          {onFinish && (
            <button
              onClick={onFinish}
              className="mt-2 px-6 py-3 bg-blue-600 text-white rounded-xl font-medium hover:bg-blue-700 active:scale-95 transition-all shadow-sm"
            >
              {t('forms.goHome')}
            </button>
          )}
        </div>
      </div>
    )
  }

  if (!config) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-gray-400">{t('forms.noFormAvailable')}</p>
      </div>
    )
  }

  // Formulario sin pasos → cartel claro, nunca un botón que no hace nada.
  if (!hasSteps) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="text-center space-y-3 max-w-sm">
          <div className="text-5xl">📭</div>
          <h1 className="text-xl font-bold text-gray-900">{t('forms.emptyFormTitle')}</h1>
          <p className="text-sm text-gray-500">{t('forms.emptyFormBody')}</p>
          {onFinish && (
            <button
              onClick={onFinish}
              className="mt-2 text-sm text-blue-600 hover:underline"
              type="button"
            >
              {t('forms.backHome')}
            </button>
          )}
        </div>
      </div>
    )
  }

  // ──────────────────────────────────────────────────────────
  // Render principal
  // ──────────────────────────────────────────────────────────

  // Barra de progreso
  const progressPct = totalSteps > 1 ? Math.round((currentStep / (totalSteps - 1)) * 100) : 0

  // Preguntas visibles del módulo actual
  const visibleQuestions = currentModule
    ? getVisibleQuestions(currentModule.questions, responses)
    : []

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Barra de progreso */}
      <div className="fixed top-0 left-0 right-0 z-10 bg-white shadow-sm">
        <div className="max-w-xl mx-auto px-4 py-3 flex items-center gap-3">
          <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-500 rounded-full transition-all duration-500"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span className="text-xs text-gray-400 flex-shrink-0">
            {currentStep === 0 ? t('forms.progressStart') : `${currentStep} / ${totalSteps - 1}`}
          </span>
        </div>
      </div>

      {/* Contenido */}
      <div className="max-w-xl mx-auto px-4 pt-16 pb-32">
        {/* ── INTRO ─────────────────────────────────────── */}
        {isIntro && (
          <div className="py-8 space-y-6">
            <div className="text-center space-y-2">
              <div className="text-5xl">{isFollowUp ? '📝' : '📋'}</div>
              <h1 className="text-2xl font-bold text-gray-900">
                {isFollowUp
                  ? resolveTemplateName(assignment?.template_name, config, lang) ||
                    t('forms.followUpDefaultName')
                  : t('forms.intakeDefaultName')}
              </h1>
            </div>
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
              <div className="prose prose-sm text-gray-700 whitespace-pre-wrap leading-relaxed">
                {config.intro?.displayContent ?? (config.intro?.content || '')}
              </div>
            </div>
            {/* Botón empezar inline — visible sin depender del nav fijo */}
            <button
              onClick={handleNext}
              className="w-full py-4 bg-blue-600 text-white text-base font-semibold rounded-2xl hover:bg-blue-700 active:scale-95 transition-all shadow-md"
            >
              {t('forms.startButton')}
            </button>
          </div>
        )}

        {/* ── MÓDULO ────────────────────────────────────── */}
        {!isIntro && currentModule && (
          <div className="py-8 space-y-6">
            <div className="text-center space-y-1">
              <span className="text-3xl">{currentModule.emoji}</span>
              <h2 className="text-xl font-bold text-gray-900">
                {currentModule.displayTitle ?? currentModule.title}
              </h2>
            </div>

            <div className="space-y-6">
              {visibleQuestions.map((question) => (
                <div
                  key={question.id}
                  data-error={!!errors[question.id]}
                  className={`bg-white rounded-xl border p-4 space-y-3 transition-all ${
                    errors[question.id] ? 'border-red-300 shadow-sm' : 'border-gray-100 shadow-sm'
                  }`}
                >
                  <label className="block">
                    <span className="text-sm font-medium text-gray-800 leading-snug">
                      {question.displayLabel ?? question.label}
                      {isQuestionRequired(question, responses) && (
                        <span className="text-red-500 ml-1" title={t('forms.required')}>
                          *
                        </span>
                      )}
                    </span>
                  </label>

                  <QuestionField
                    question={question}
                    value={responses[question.id]}
                    onChange={handleAnswer}
                    error={!!errors[question.id]}
                  />

                  {errors[question.id] && (
                    <p className="text-xs text-red-500 flex items-center gap-1">
                      ⚠ {errors[question.id]}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── NAVEGACIÓN FIJA (solo para módulos, no para intro) ── */}
      {!isIntro && (
        <div
          className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-100 shadow-lg"
          style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          {Object.keys(errors).length > 0 && (
            <p role="alert" className="max-w-xl mx-auto px-4 pt-3 text-xs text-red-600">
              {t('forms.missingRequired', { count: Object.keys(errors).length })}
            </p>
          )}
          <div className="max-w-xl mx-auto px-4 py-4 flex items-center gap-3">
            {currentStep > firstStep && (
              <button
                onClick={handleBack}
                className="px-5 py-3 text-sm text-gray-600 border border-gray-300 rounded-xl hover:bg-gray-50 transition-colors"
              >
                {t('forms.back')}
              </button>
            )}

            {!isLastStep ? (
              <button
                onClick={handleNext}
                className="flex-1 py-3 bg-blue-600 text-white text-sm font-medium rounded-xl hover:bg-blue-700 active:scale-95 transition-all shadow-sm"
              >
                {t('forms.continue')}
              </button>
            ) : (
              <button
                onClick={handleSubmit}
                disabled={submitting}
                className="flex-1 py-3 bg-green-600 text-white text-sm font-medium rounded-xl hover:bg-green-700 disabled:opacity-50 active:scale-95 transition-all shadow-sm"
              >
                {submitting ? t('forms.submitting') : t('forms.submit')}
              </button>
            )}

            {!isLastStep && onSaveDraft && (
              <button
                onClick={handleSaveDraft}
                disabled={draftState === 'saving'}
                className={`text-xs whitespace-nowrap ${
                  draftState === 'error'
                    ? 'text-red-600'
                    : draftState === 'saved'
                      ? 'text-green-600'
                      : 'text-gray-400 hover:text-gray-600'
                }`}
              >
                {draftState === 'saved'
                  ? t('forms.draftSaved')
                  : draftState === 'error'
                    ? t('forms.draftSaveError')
                    : t('forms.saveDraft')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
