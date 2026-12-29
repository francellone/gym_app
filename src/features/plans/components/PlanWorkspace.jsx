import { useState } from 'react'
import { CalendarDays, Copy, CopyPlus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import BlockCard from './blocks/BlockCard'
import AddBlockMenu from './blocks/AddBlockMenu'
import DayBlocksOrderWarning from './blocks/DayBlocksOrderWarning'
import ExerciseLibraryPanel from './ExerciseLibraryPanel'
import PlanWeekGrid from './PlanWeekGrid'
import { EFFORT_UNITS, EffortUnitContext, readEffortUnit, saveEffortUnit } from '../effortUnit'
import { hasWeekTargets } from '../weekTargets'
import { OptionalDayMessageField } from './OptionalDaysField'
import { acceptsLibraryExercise, withLibraryExercise } from '../builder'
import { blockDisplayTitle } from '../helpers'

/**
 * Mesa de trabajo del armador, la misma para plan nuevo y edición.
 *   - izquierda: los días del plan (en pantallas chicas, pestañas)
 *   - centro: los bloques del día elegido
 *   - derecha: biblioteca y acciones rápidas (solo pantallas anchas)
 * Un plan tiene un solo juego de días. Lo que cambia de una semana a otra se
 * carga en la vista "Semanas" (PlanWeekGrid), que ocupa también la derecha.
 *
 * `actions` son los cambios sobre planBlocks, que viven en cada página.
 */
export default function PlanWorkspace({
  sections,
  planBlocks,
  activeSection,
  onSelectSection,
  durationWeeks,
  onDurationWeeksChange,
  optionalMessages,
  onOptionalMessageChange,
  orderWarningDismissed,
  actions,
  narrow = false,
}) {
  const { t } = useTranslation()
  // Bloque que recibe lo que se agrega desde la biblioteca: el último tocado.
  const [focused, setFocused] = useState({ section: null, index: 0 })
  const [view, setView] = useState('session')
  const [savedUnit, setSavedUnit] = useState(readEffortUnit)
  // El armador de quien entrena sin coach sigue como siempre: sin semanas ni RIR.
  const effortUnit = narrow ? 'pse' : savedUnit
  const weeksView = !narrow && view === 'weeks'
  const changesByWeek = Object.values(planBlocks).some((list) =>
    (list || []).some((b) =>
      (b.exercises || []).some((ex) => hasWeekTargets(ex.week_targets, durationWeeks))
    )
  )

  function chooseUnit(unit) {
    setSavedUnit(unit)
    saveEffortUnit(unit)
  }

  const blocks = planBlocks[activeSection] || []
  const sectionName = (s) => t(`workout.sections.${s.id}`, { defaultValue: s.label })
  const active = sections.find((s) => s.id === activeSection)

  let strengthCount = 0
  const titles = blocks.map((b) =>
    blockDisplayTitle(b, b.block_type === 'strength' ? strengthCount++ : 0, t)
  )

  const touched = focused.section === activeSection ? focused.index : -1
  const targetIndex = acceptsLibraryExercise(blocks[touched])
    ? touched
    : blocks.findLastIndex(acceptsLibraryExercise)
  const quickIndex = blocks[touched] ? touched : blocks.length - 1

  function addFromLibrary(exerciseId) {
    if (targetIndex < 0) {
      actions.addBlock(activeSection, 'strength', exerciseId)
      return
    }
    actions.updateExercises(
      activeSection,
      targetIndex,
      withLibraryExercise(blocks[targetIndex], exerciseId)
    )
  }

  function copyDay(to) {
    actions.copyDay(activeSection, to)
    onSelectSection(to)
  }

  const summary = (s) => {
    const list = planBlocks[s.id] || []
    if (list.length === 0) return t('coach.planEditor.workspace.emptyDay')
    const n = list.reduce(
      (acc, b) => acc + (b.exercises || []).filter((e) => e.exercise_id).length,
      0
    )
    return `${t('coach.planEditor.workspace.blocks', { count: list.length })} · ${t('coach.planEditor.workspace.exercises', { count: n })}`
  }

  const copyDayControl =
    sections.length > 1 && blocks.length > 0 ? (
      <label className="relative inline-flex items-center gap-1.5 text-xs font-medium text-texto2 rounded-xl border border-linea bg-white px-2.5 py-2 hover:bg-durazno-50 focus-within:ring-2 focus-within:ring-primary-300">
        <CopyPlus size={14} aria-hidden="true" />
        {t('coach.planEditor.workspace.copyDay')}
        {/* El select nativo cubre el botón: menú accesible sin componente nuevo */}
        <select
          className="absolute inset-0 w-full opacity-0 cursor-pointer"
          aria-label={t('coach.planEditor.workspace.copyDayAria', { day: sectionName(active) })}
          value=""
          onChange={(e) => e.target.value && copyDay(e.target.value)}
        >
          <option value="">{t('coach.planEditor.workspace.copyDayHint')}</option>
          {sections
            .filter((s) => s.id !== activeSection)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {sectionName(s)}
              </option>
            ))}
        </select>
      </label>
    ) : null

  return (
    <EffortUnitContext.Provider value={effortUnit}>
      <div
        className={
          narrow
            ? 'space-y-3'
            : `space-y-3 xl:space-y-0 xl:grid xl:items-start xl:gap-3 xl:grid-cols-[11.5rem_minmax(0,1fr)] ${
                weeksView ? '' : 'min-[1360px]:grid-cols-[11.5rem_minmax(0,1fr)_15.5rem]'
              }`
        }
      >
        {/* Días: pestañas en pantallas chicas */}
        <div
          className={`flex gap-1 bg-gray-100 p-1 rounded-xl overflow-x-auto ${narrow ? '' : 'xl:hidden'}`}
        >
          {sections.map((s) => {
            const count = (planBlocks[s.id] || []).length
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onSelectSection(s.id)}
                aria-pressed={activeSection === s.id}
                className={`flex-shrink-0 py-2 px-3 text-xs font-medium rounded-lg transition-all whitespace-nowrap ${
                  activeSection === s.id
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {s.optional && <span aria-hidden="true">⭐ </span>}
                {sectionName(s)}
                {count > 0 && (
                  <span className="ml-1 bg-primary-100 text-primary-700 rounded-full px-1.5 text-xs">
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Días: columna en pantallas anchas */}
        {!narrow && (
          <nav
            aria-label={t('coach.planEditor.workspace.structure')}
            className="hidden xl:block card p-3 sticky top-20"
          >
            <h2 className="text-sm font-bold text-tinta mb-2">
              {t('coach.planEditor.workspace.structure')}
            </h2>
            <ul className="space-y-1">
              {sections.map((s) => {
                const on = s.id === activeSection
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => onSelectSection(s.id)}
                      aria-current={on ? 'true' : undefined}
                      className={`w-full flex items-start gap-2 rounded-xl px-2 py-2 text-left transition-colors ${
                        on ? 'bg-durazno-50 text-primary-700' : 'text-tinta hover:bg-gray-50'
                      }`}
                    >
                      <CalendarDays size={15} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium leading-snug">
                          {s.optional && <span aria-hidden="true">⭐ </span>}
                          {sectionName(s)}
                        </span>
                        <span className="block text-[11px] text-texto2">{summary(s)}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {Number(durationWeeks) > 1 && (
              <p className="mt-2 pt-2 border-t border-linea text-[11px] text-texto2 leading-snug">
                {changesByWeek
                  ? t('coach.planEditor.workspace.changesByWeek', { count: Number(durationWeeks) })
                  : t('coach.planEditor.workspace.repeats', { count: Number(durationWeeks) })}
              </p>
            )}
          </nav>
        )}

        {/* Bloques del día */}
        <div className="card p-3 md:py-2 space-y-2 min-w-0">
          <div className="flex items-center justify-between gap-2 min-h-[2.25rem]">
            <h2 className="text-lg font-bold text-tinta truncate">
              {active && sectionName(active)}
            </h2>
            {!weeksView && (
              <div className={narrow ? '' : 'min-[1360px]:hidden'}>{copyDayControl}</div>
            )}
          </div>

          {!narrow && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Segmented
                label={t('coach.planEditor.weekGrid.view')}
                options={[
                  ['session', t('coach.planEditor.weekGrid.viewSession')],
                  ['weeks', t('coach.planEditor.weekGrid.viewWeeks')],
                ]}
                value={view}
                onChange={setView}
              />
              <div className="flex items-center gap-2 text-xs text-texto2">
                <span aria-hidden="true">{t('coach.planEditor.effort.writeIn')}</span>
                <Segmented
                  label={t('coach.planEditor.effort.writeIn')}
                  options={EFFORT_UNITS.map((u) => [u, t(`coach.planEditor.effort.${u}`)])}
                  value={effortUnit}
                  onChange={chooseUnit}
                />
              </div>
            </div>
          )}

          {weeksView && (
            <PlanWeekGrid
              key={activeSection}
              blocks={blocks}
              titles={titles}
              durationWeeks={durationWeeks}
              onDurationWeeksChange={onDurationWeeksChange}
              onUpdateExercises={(index, next) =>
                actions.updateExercises(activeSection, index, next)
              }
              onWeekEffort={(week, pse, allDays) =>
                actions.setWeekEffort(
                  allDays ? sections.map((s) => s.id) : [activeSection],
                  week,
                  pse
                )
              }
              multipleDays={sections.length > 1}
            />
          )}

          {!weeksView && (
            <>
              {active?.optional && (
                <OptionalDayMessageField
                  dayLetter={activeSection.split('_')[1]?.toUpperCase()}
                  value={optionalMessages?.[activeSection] ?? null}
                  onChange={(v) => onOptionalMessageChange(activeSection, v)}
                />
              )}
              {blocks.length === 0 && (
                <p className="text-sm text-gray-500 text-center py-3">
                  {t('coach.plans.form.sectionNoBlocks')}
                </p>
              )}

              {blocks.map((block, i) => (
                <div
                  key={block.id || block._key || `new-${activeSection}-${i}`}
                  onClickCapture={() => setFocused({ section: activeSection, index: i })}
                  onFocusCapture={() => setFocused({ section: activeSection, index: i })}
                >
                  <BlockCard
                    block={block}
                    number={i + 1}
                    title={titles[i]}
                    onUpdate={(patch) => actions.updateBlock(activeSection, i, patch)}
                    onUpdateExercises={(next) => actions.updateExercises(activeSection, i, next)}
                    onRemove={() => actions.removeBlock(activeSection, i)}
                    onDuplicate={() => actions.duplicateBlock(activeSection, i)}
                    onMove={(dir) => actions.moveBlock(activeSection, i, dir)}
                    canMoveUp={i > 0}
                    canMoveDown={i < blocks.length - 1}
                  />
                </div>
              ))}

              {!orderWarningDismissed && (
                <DayBlocksOrderWarning
                  dayBlocks={blocks}
                  onReorderDay={() => actions.reorderDay(activeSection)}
                  onDismiss={() => actions.dismissOrderWarning(activeSection)}
                />
              )}

              <AddBlockMenu onAdd={(type) => actions.addBlock(activeSection, type)} />
            </>
          )}
        </div>

        {/* Biblioteca y acciones rápidas */}
        {!narrow && !weeksView && (
          <aside className="hidden min-[1360px]:flex flex-col gap-3 sticky top-20 h-[calc(100vh-11rem)] min-h-[26rem]">
            <ExerciseLibraryPanel targetTitle={titles[targetIndex]} onAdd={addFromLibrary} />
            <section className="card p-3 flex-shrink-0" aria-labelledby="armador-acciones">
              <h2 id="armador-acciones" className="text-sm font-bold text-tinta mb-2">
                {t('coach.planEditor.workspace.quickActions')}
              </h2>
              <div className="flex flex-col items-stretch gap-2">
                <button
                  type="button"
                  disabled={quickIndex < 0}
                  onClick={() => actions.duplicateBlock(activeSection, quickIndex)}
                  className="flex items-center gap-1.5 min-w-0 text-xs font-medium text-texto2 rounded-xl border border-linea bg-white px-2.5 py-2 hover:bg-durazno-50 disabled:opacity-50"
                >
                  <Copy size={14} aria-hidden="true" className="flex-shrink-0" />
                  <span className="truncate">
                    {quickIndex < 0
                      ? t('coach.planEditor.blockCard.duplicate')
                      : t('coach.planEditor.workspace.duplicateNamed', {
                          block: titles[quickIndex],
                        })}
                  </span>
                </button>
                {copyDayControl}
              </div>
            </section>
          </aside>
        )}
      </div>
    </EffortUnitContext.Provider>
  )
}

function Segmented({ label, options, value, onChange }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex gap-0.5 rounded-xl bg-gray-100 p-0.5"
    >
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            value === key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  )
}
