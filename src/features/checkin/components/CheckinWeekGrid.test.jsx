/**
 * Tabla de check-ins de la semana: lo que ve la coach.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { createSupabaseMock } from '@/test/mocks/supabase'

const supabaseMock = createSupabaseMock()
vi.mock('@/lib/supabase', () => ({ supabase: supabaseMock, supabaseIsolated: supabaseMock }))

const { CheckinWeekGridView } = await import('./CheckinWeekGrid')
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

function renderGrid(props = {}) {
  const { columns, rows } = buildWeekRows(history, subs, WEEK)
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
    await userEvent.click(screen.getByRole('button', { name: /respuestas escritas de Ana Paz/i }))
    expect(screen.getByText('¿En qué zona?')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /escribirle por chat/i })).toHaveAttribute(
      'href',
      '/coach/chat/s-a1'
    )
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
