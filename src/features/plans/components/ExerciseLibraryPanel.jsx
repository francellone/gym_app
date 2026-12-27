import { useMemo, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useExerciseCatalog } from '@/features/exercises/ExerciseCatalogContext'
import ExerciseThumb from '@/features/exercises/images/ExerciseThumb'

const normalize = (s) =>
  (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

// Las miniaturas se firman de a una: se pintan de a tandas.
const PAGE = 40

/**
 * Biblioteca al costado del armador: buscar, filtrar por etiqueta y sumar un
 * ejercicio al bloque elegido con un clic.
 */
export default function ExerciseLibraryPanel({ targetTitle, onAdd }) {
  const { t } = useTranslation()
  const { exercises, exerciseTags, tagAssignments } = useExerciseCatalog()
  const [query, setQuery] = useState('')
  const [tagId, setTagId] = useState('')
  const [limit, setLimit] = useState(PAGE)

  const results = useMemo(() => {
    const words = normalize(query).split(/\s+/).filter(Boolean)
    const inTag = tagId
      ? new Set(tagAssignments.filter((a) => a.tag_id === tagId).map((a) => a.exercise_id))
      : null
    return exercises.filter((e) => {
      if (e.archived_at || (inTag && !inTag.has(e.id))) return false
      const name = normalize(e.name)
      return words.every((w) => name.includes(w))
    })
  }, [exercises, tagAssignments, query, tagId])

  return (
    <section className="card p-3 flex flex-col min-h-0" aria-labelledby="armador-biblioteca">
      <h2 id="armador-biblioteca" className="text-sm font-bold text-tinta">
        {t('coach.planEditor.library.title')}
      </h2>
      <p className="text-xs text-texto2 mt-0.5 truncate">
        {targetTitle
          ? t('coach.planEditor.library.addsTo', { block: targetTitle })
          : t('coach.planEditor.library.addsToNew')}
      </p>
      <div className="relative mt-2">
        <Search
          size={14}
          aria-hidden="true"
          className="absolute left-3 top-1/2 -translate-y-1/2 text-texto3"
        />
        <input
          type="search"
          className="input text-sm py-2 pl-8"
          placeholder={t('coach.planEditor.library.search')}
          aria-label={t('coach.planEditor.library.search')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setLimit(PAGE)
          }}
        />
      </div>
      {exerciseTags.length > 0 && (
        <select
          className="input text-xs py-1.5 mt-2"
          aria-label={t('coach.planEditor.library.tag')}
          value={tagId}
          onChange={(e) => {
            setTagId(e.target.value)
            setLimit(PAGE)
          }}
        >
          <option value="">{t('coach.exercises.picker.allExercises')}</option>
          {exerciseTags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>
      )}
      <ul className="mt-2 -mr-2 pr-2 overflow-y-auto min-h-0 flex-1">
        {results.slice(0, limit).map((e) => (
          <li key={e.id} className="flex items-center gap-2 py-1.5 border-b border-linea">
            {e.image_path && <ExerciseThumb path={e.image_path} name={e.name} size={36} />}
            <span className="flex-1 min-w-0 text-sm text-tinta leading-snug line-clamp-2">
              {e.name}
            </span>
            <button
              type="button"
              onClick={() => onAdd(e.id)}
              aria-label={t('coach.planEditor.library.add', { name: e.name })}
              title={t('coach.planEditor.library.add', { name: e.name })}
              className="p-2 rounded-lg text-primary-700 hover:bg-durazno-50 flex-shrink-0"
            >
              <Plus size={16} />
            </button>
          </li>
        ))}
        {results.length === 0 && (
          <li className="py-4 text-center text-xs text-texto2">
            {t('coach.planEditor.library.empty')}
          </li>
        )}
        {results.length > limit && (
          <li>
            <button
              type="button"
              onClick={() => setLimit((n) => n + PAGE)}
              className="w-full py-2 text-xs font-medium text-primary-700"
            >
              {t('coach.planEditor.library.more', { count: results.length - limit })}
            </button>
          </li>
        )}
      </ul>
    </section>
  )
}
