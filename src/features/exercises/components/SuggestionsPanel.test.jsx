import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

let owner = []
let author = []
let decided = []
let withdrawn = []
let copies = []
let reach = null
let removed = []
vi.mock('../suggestions', async () => {
  const real = await vi.importActual('../suggestions')
  return {
    ...real,
    fetchSuggestions: async (as) => (as === 'owner' ? owner : author),
    decideSuggestion: async (id, fields, note, imagePath = null) => {
      decided.push({ id, fields, note, ...(imagePath ? { imagePath } : {}) })
    },
    copySuggestedImage: async (from, exerciseId) => {
      copies.push({ from, exerciseId })
      return `${exerciseId}/copia.webp`
    },
    removeImageQuietly: async (path) => {
      if (path) removed.push(path)
    },
    fetchExerciseReach: async () => reach,
    withdrawSuggestion: async (id) => {
      withdrawn.push(id)
    },
  }
})
vi.mock('@/lib/supabase', () => ({ supabase: {}, supabaseIsolated: {} }))
vi.mock('../images/ExerciseThumb', () => ({
  default: ({ path }) => <span data-testid="thumb">{path}</span>,
}))

const { default: SuggestionsPanel } = await import('./SuggestionsPanel')

const RECEIVED = {
  id: 's-1',
  exercise_name: 'Sentadilla',
  author_name: 'Carlos',
  owner_name: 'Anto',
  message: 'Más claro',
  status: 'pending',
  proposed: { name: 'Sentadilla goblet', video_url: 'https://nuevo' },
  base_snapshot: { name: 'Sentadilla', video_url: null },
  current_values: { name: 'Sentadilla (cambiada)', video_url: null },
  conflicts: ['name'],
  applied_fields: null,
}

describe('SuggestionsPanel', () => {
  beforeEach(() => {
    owner = []
    author = []
    decided = []
    withdrawn = []
    copies = []
    removed = []
  })

  it('no se muestra si no hay sugerencias de ningún lado', async () => {
    const { container } = render(<SuggestionsPanel />)
    await waitFor(() => expect(container.firstChild).toBeNull())
  })

  it('el conflicto viene destildado y avisa; aprueba solo lo elegido', async () => {
    owner = [RECEIVED]
    const onApplied = vi.fn()
    render(<SuggestionsPanel onApplied={onApplied} />)
    expect(await screen.findByText('Lo cambiaste después')).toBeInTheDocument()
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes[0]).not.toBeChecked() // nombre (conflicto)
    expect(boxes[1]).toBeChecked() // video
    await userEvent.type(
      screen.getByPlaceholderText('Nota para quien sugirió (opcional)'),
      'Gracias'
    )
    await userEvent.click(screen.getByRole('button', { name: 'Aprobar 1 cambio' }))
    await waitFor(() => expect(decided).toHaveLength(1))
    expect(decided[0]).toEqual({ id: 's-1', fields: ['video_url'], note: 'Gracias' })
    expect(onApplied).toHaveBeenCalled()
  })

  it('al tildar el nombre avisa que cambia en todos los planes', async () => {
    owner = [RECEIVED]
    render(<SuggestionsPanel />)
    await screen.findByText('Lo cambiaste después')
    await userEvent.click(screen.getAllByRole('checkbox')[0])
    expect(screen.getByText(/cambia en todos los planes/)).toBeInTheDocument()
  })

  it('rechazar manda sin campos', async () => {
    owner = [RECEIVED]
    render(<SuggestionsPanel />)
    await userEvent.click(await screen.findByRole('button', { name: /Rechazar/ }))
    await waitFor(() => expect(decided[0]).toMatchObject({ id: 's-1', fields: [] }))
  })

  it('enviadas: muestra el estado y deja retirar la pendiente', async () => {
    author = [{ ...RECEIVED, id: 's-2', conflicts: [] }]
    render(<SuggestionsPanel initialTab="sent" />)
    expect(await screen.findByText('Para Anto')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Retirar sugerencia/ }))
    await waitFor(() => expect(withdrawn).toEqual(['s-2']))
  })

  it('v86: aprobar la imagen la copia al ejercicio, la pasa y limpia los archivos', async () => {
    owner = [
      {
        ...RECEIVED,
        id: 's-3',
        exercise_id: 'ex-9',
        proposed: { image_path: 'suggestions/u/ex-9/1.webp' },
        base_snapshot: { image_path: 'ex-9/vieja.webp' },
        current_values: { image_path: 'ex-9/vieja.webp' },
        conflicts: [],
      },
    ]
    render(<SuggestionsPanel />)
    expect((await screen.findAllByTestId('thumb')).map((n) => n.textContent)).toEqual([
      'ex-9/vieja.webp',
      'suggestions/u/ex-9/1.webp',
    ])
    await userEvent.click(screen.getByRole('button', { name: 'Aprobar 1 cambio' }))
    await waitFor(() => expect(decided).toHaveLength(1))
    expect(copies).toEqual([{ from: 'suggestions/u/ex-9/1.webp', exerciseId: 'ex-9' }])
    expect(decided[0]).toMatchObject({ fields: ['image_path'], imagePath: 'ex-9/copia.webp' })
    expect(removed.sort()).toEqual(['ex-9/vieja.webp', 'suggestions/u/ex-9/1.webp'])
  })

  it('v86: rechazar borra la imagen sugerida pero no la del ejercicio', async () => {
    owner = [
      {
        ...RECEIVED,
        id: 's-4',
        proposed: { image_path: 'suggestions/u/ex-9/1.webp' },
        base_snapshot: { image_path: 'ex-9/vieja.webp' },
        current_values: { image_path: 'ex-9/vieja.webp' },
        conflicts: [],
      },
    ]
    render(<SuggestionsPanel />)
    await userEvent.click(await screen.findByRole('button', { name: /Rechazar/ }))
    await waitFor(() => expect(decided).toHaveLength(1))
    expect(copies).toEqual([])
    expect(removed).toEqual(['suggestions/u/ex-9/1.webp'])
  })

  it('v87: al tildar el nombre muestra a cuántas personas y planes afecta', async () => {
    owner = [RECEIVED]
    reach = { plans: 12, people: 1, other_coaches: 2 }
    render(<SuggestionsPanel />)
    await screen.findByText('Lo cambiaste después')
    await userEvent.click(screen.getAllByRole('checkbox')[0])
    expect(
      await screen.findByText(
        /Hoy lo tienen 1 persona en su plan vigente y aparece en 12 planes guardados/
      )
    ).toBeInTheDocument()
    expect(screen.getByText(/También lo usan 2 coaches más/)).toBeInTheDocument()
    reach = null
  })
})
