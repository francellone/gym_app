import { describe, it, expect, vi } from 'vitest'
import { createSupabaseMock } from '@/test/mocks/supabase'

// Sin red ni rastro.
const supabaseMock = createSupabaseMock()
vi.mock('@/lib/supabase', () => ({ supabase: supabaseMock, supabaseIsolated: supabaseMock }))

const {
  buildProposal,
  comparisonRows,
  currentValueOf,
  defaultSelection,
  displayValue,
  fieldLabelKey,
  initialSuggestForm,
  imageChangeKind,
  buildSuggestedImagePath,
} = await import('./suggestions')

const EX = {
  id: 'ex-1',
  name: 'Sentadilla',
  description: null,
  video_url: 'https://v',
  technique_notes: 'Bajar lento',
  default_weight_mode: 'with_weight',
  default_unilateral: false,
  i18n: { en: { name: 'Squat' } },
}
const t = (k) => k

describe('sugerencias de ejercicios', () => {
  it('lee el valor actual, incluidas las traducciones', () => {
    expect(currentValueOf(EX, 'name')).toBe('Sentadilla')
    expect(currentValueOf(EX, 'i18n.en.name')).toBe('Squat')
    expect(currentValueOf(EX, 'i18n.en.description')).toBeNull()
    expect(currentValueOf(EX, 'description')).toBeNull()
  })

  it('sin tocar nada no hay nada para mandar', () => {
    expect(buildProposal(EX, initialSuggestForm(EX))).toEqual({})
  })

  it('manda solo lo que cambió, con textos recortados y vacío = null', () => {
    const form = {
      ...initialSuggestForm(EX),
      name: '  Sentadilla goblet ',
      technique_notes: '   ',
      default_unilateral: true,
      'i18n.en.description': 'Goblet squat',
    }
    expect(buildProposal(EX, form)).toEqual({
      name: 'Sentadilla goblet',
      technique_notes: null,
      default_unilateral: true,
      'i18n.en.description': 'Goblet squat',
    })
  })

  it('arma la comparación en el orden del formulario y marca conflictos', () => {
    const s = {
      proposed: { 'i18n.en.name': 'Goblet', name: 'Goblet' },
      base_snapshot: { name: 'Sentadilla', 'i18n.en.name': 'Squat' },
      current_values: { name: 'Sentadilla 2', 'i18n.en.name': 'Squat' },
      conflicts: ['name'],
    }
    const rows = comparisonRows(s)
    expect(rows.map((r) => r.key)).toEqual(['name', 'i18n.en.name'])
    expect(rows[0]).toMatchObject({ before: 'Sentadilla', current: 'Sentadilla 2', conflict: true })
    // lo que tiene conflicto no viene tildado de entrada
    expect(defaultSelection(s)).toEqual(['i18n.en.name'])
  })

  it('muestra vacíos, sí/no y el tipo de peso traducidos', () => {
    expect(displayValue('description', null, t)).toBe('coach.exercises.suggestions.empty')
    expect(displayValue('default_unilateral', true, t)).toBe('common.yes')
    expect(displayValue('default_weight_mode', 'bodyweight', t)).toBe(
      'coach.exercises.weightModes.bodyweight'
    )
  })

  it('tiene etiqueta para cada campo que la base acepta', () => {
    for (const k of [
      'name',
      'muscle_group',
      'default_sets',
      'default_reps',
      'default_weight',
      'i18n.es.technique_notes',
      'i18n.en.technique_notes',
    ]) {
      expect(fieldLabelKey(k)).toBeTruthy()
    }
  })

  it('v86: la imagen sugerida va a la carpeta del autor y primero en la comparación', () => {
    const blob = { type: 'image/webp' }
    expect(buildSuggestedImagePath('u-1', 'ex-1', blob, 123)).toBe('suggestions/u-1/ex-1/123.webp')
    expect(imageChangeKind(EX, { blob })).toBe('upload')
    expect(imageChangeKind(EX, 'remove')).toBeNull() // no tiene imagen: no hay nada que quitar
    expect(imageChangeKind({ ...EX, image_path: 'ex-1/1.webp' }, 'remove')).toBe('remove')
    expect(imageChangeKind(EX, null)).toBeNull()
    const rows = comparisonRows({ proposed: { name: 'x', image_path: 'p' }, conflicts: [] })
    expect(rows.map((r) => r.key)).toEqual(['image_path', 'name'])
  })
})
