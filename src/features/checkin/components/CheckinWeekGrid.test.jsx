/**
 * Tabla de check-ins de la semana: lo que ve la coach.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { createSupabaseMock } from '@/test/mocks/supabase'

const supabaseMock = createSupabaseMock()
vi.mock('@/lib/supabase', () => ({ supabase: supabaseMock, supabaseIsolated: supabaseMock }))

const notesApi = {
  createNote: vi.fn(),
  updateNote: vi.fn(),
  softDeleteNote: vi.fn(),
  getOrCreateThreadForStudent: vi.fn(),
}
vi.mock('@/features/notes/api', () => notesApi)

const { CheckinWeekGridView } = await import('./CheckinWeekGrid')
const { savePrivateNote } = await import('./CheckinPrivateNote')
const { buildWeekRows, summarizeWeek } = await import('../checkinGrid')

const SNAP = {
  modules: [
    {
      questions: [
        {
          id: 'weekly_feeling',
          type: 'scale',
          min: 1,
          max: 5,
          label: '¿Cómo te sentiste esta semana?',
        },
        { id: 'q_pain', type: 'boolean', label: '¿Sentiste alguna molestia?' },
        {
          id: 'q_zone',
          type: 'textarea',
          label: '¿En qué zona?',
          conditional: { dependsOn: 'q_pain', showWhen: true },
        },
      ],
    },
  ],
}
const WEEK = '2026-12-14'
const row = (id, name, status) => ({
  id,
  student_id: `s-${id}`,
  status,
  trigger_type: 'auto_weekly',
  period_start: WEEK,
  form_snapshot: SNAP,
  student: { name },
})
const history = [row('a1', 'Ana Paz', 'completed'), row('a2', 'Beto Ruiz', 'pending')]
const subs = [
  {
    assignment_id: 'a1',
    responses: { weekly_feeling: 2, q_pain: true, q_zone: 'Rodilla derecha' },
  },
]

beforeEach(() => {
  Object.values(notesApi).forEach((fn) => fn.mockReset())
})

function renderGrid(props = {}, notes = []) {
  const { columns, rows } = buildWeekRows(history, subs, WEEK, undefined, notes)
  const onWeekChange = vi.fn()
  render(
    <MemoryRouter>
      <CheckinWeekGridView
        loading={false}
        error={null}
        week={WEEK}
        columns={columns}
        rows={rows}
        summary={summarizeWeek(rows)}
        coachId="c1"
        onWeekChange={onWeekChange}
        {...props}
      />
    </MemoryRouter>
  )
  return { onWeekChange }
}

describe('CheckinWeekGridView', () => {
  it('muestra la semana, el resumen y una fila por persona', () => {
    renderGrid()
    expect(screen.getByRole('heading', { name: /14 al 20 de diciembre/i })).toBeInTheDocument()
    expect(screen.getByText('1 de 2')).toBeInTheDocument()
    const ana = screen.getByRole('row', { name: /Ana Paz/ })
    expect(within(ana).getByText('2 de 5')).toBeInTheDocument()
    expect(within(ana).getByText(/Sí · Rodilla derecha/)).toBeInTheDocument()
    const beto = screen.getByRole('row', { name: /Beto Ruiz/ })
    expect(within(beto).getByText('Pendiente')).toBeInTheDocument()
  })

  it('al abrir una fila se ven las respuestas escritas y el acceso al chat', async () => {
    renderGrid()
    await userEvent.click(screen.getByRole('button', { name: /detalle de Ana Paz/i }))
    expect(screen.getByText('¿En qué zona?')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /escribirle por chat/i })).toHaveAttribute(
      'href',
      '/coach/chat/s-a1'
    )
  })

  it('guarda una nota privada enlazada al check-in', async () => {
    notesApi.getOrCreateThreadForStudent.mockResolvedValue({ data: 'th1', error: null })
    notesApi.createNote.mockResolvedValue({
      data: { id: 'n1', body: 'Revisar técnica', context_id: 'a1' },
      error: null,
    })
    const setNote = vi.fn()
    renderGrid({ setNote })
    await userEvent.click(screen.getByRole('button', { name: /detalle de Ana Paz/i }))
    await userEvent.type(screen.getByRole('textbox', { name: /nota privada/i }), 'Revisar técnica')
    await userEvent.click(screen.getByRole('button', { name: /guardar nota/i }))

    expect(notesApi.getOrCreateThreadForStudent).toHaveBeenCalledWith('s-a1', 'c1')
    expect(notesApi.createNote).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'th1',
        visibility: 'coach_private',
        contextType: 'form_assignment',
        contextId: 'a1',
        authorRole: 'coach',
        body: 'Revisar técnica',
      })
    )
    expect(setNote).toHaveBeenCalledWith('a1', expect.objectContaining({ id: 'n1' }))
    expect(await screen.findByText('Guardada')).toBeInTheDocument()
  })

  it('muestra la nota que ya tenía y marca la fila', async () => {
    renderGrid({}, [{ id: 'n9', context_id: 'a2', body: 'Hablarle el lunes', created_at: 'x' }])
    const beto = screen.getByRole('row', { name: /Beto Ruiz/ })
    expect(within(beto).getByRole('img', { name: /tiene nota privada/i })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /detalle de Beto Ruiz/i }))
    expect(screen.getByRole('textbox', { name: /nota privada/i })).toHaveValue('Hablarle el lunes')
  })

  it('filtra por sin responder y cambia de semana', async () => {
    const { onWeekChange } = renderGrid()
    await userEvent.click(screen.getByRole('button', { name: 'Sin responder' }))
    expect(screen.queryByRole('row', { name: /Ana Paz/ })).not.toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Beto Ruiz/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /semana anterior/i }))
    expect(onWeekChange).toHaveBeenCalledWith('2026-12-07')
  })

  it('semana sin envíos: lo dice', () => {
    renderGrid({ rows: [], columns: [], summary: summarizeWeek([]) })
    expect(screen.getByText(/no salió ningún check-in/i)).toBeInTheDocument()
  })
})

describe('savePrivateNote', () => {
  const base = { coachId: 'c1', studentId: 's1', assignmentId: 'a1' }

  it('edita la nota que ya existe', async () => {
    notesApi.updateNote.mockResolvedValue({ data: { id: 'n1', body: 'nuevo' }, error: null })
    const r = await savePrivateNote({
      ...base,
      existing: { id: 'n1', body: 'viejo' },
      body: ' nuevo ',
    })
    expect(notesApi.updateNote).toHaveBeenCalledWith('n1', { body: 'nuevo' })
    expect(notesApi.createNote).not.toHaveBeenCalled()
    expect(r.note.body).toBe('nuevo')
  })

  it('vaciarla la borra', async () => {
    notesApi.softDeleteNote.mockResolvedValue({ data: {}, error: null })
    const r = await savePrivateNote({ ...base, existing: { id: 'n1', body: 'viejo' }, body: '  ' })
    expect(notesApi.softDeleteNote).toHaveBeenCalledWith('n1')
    expect(r.note).toBeNull()
  })

  it('sin texto y sin nota previa no hace nada', async () => {
    const r = await savePrivateNote({ ...base, existing: null, body: '' })
    expect(notesApi.createNote).not.toHaveBeenCalled()
    expect(r).toEqual({ note: null, error: null })
  })

  it('si no se pudo abrir el hilo, devuelve el error y no crea nada', async () => {
    notesApi.getOrCreateThreadForStudent.mockResolvedValue({ data: null, error: { code: 'X' } })
    const r = await savePrivateNote({ ...base, existing: null, body: 'algo' })
    expect(notesApi.createNote).not.toHaveBeenCalled()
    expect(r.error).toBeTruthy()
  })
})
