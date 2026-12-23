/**
 * v83: Seguimiento → Formularios automáticos.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createSupabaseMock, resetSupabaseMock } from '@/test/mocks/supabase'

const supabaseMock = createSupabaseMock()
vi.mock('@/lib/supabase', () => ({ supabase: supabaseMock, supabaseIsolated: supabaseMock }))

const { default: AutoFormsCard, weeklyValueOf, rowFromChoice } = await import('./AutoFormsCard')

const TEMPLATES = [
  { id: 't-corto', name: 'Check-in corto', config: { modules: [{ questions: [{ id: 'a' }] }] } },
  {
    id: 't-largo',
    name: 'Mensual',
    config: { modules: [{ questions: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `q${n}` })) }] },
  },
]

beforeEach(() => {
  resetSupabaseMock(supabaseMock)
})

describe('weeklyValueOf / rowFromChoice', () => {
  it('sin configuración = solo la pregunta fija', () => {
    expect(weeklyValueOf(null)).toBe('anchor')
    expect(weeklyValueOf({ weekly_enabled: false, weekly_template_id: 't' })).toBe('off')
    expect(weeklyValueOf({ weekly_enabled: true, weekly_template_id: 't' })).toBe('t')
  })

  it('traduce la elección a la fila de la base', () => {
    expect(rowFromChoice('c1', 'anchor', 'none')).toMatchObject({
      coach_id: 'c1',
      weekly_enabled: true,
      weekly_template_id: null,
      plan_end_template_id: null,
    })
    expect(rowFromChoice('c1', 'off', 't-largo')).toMatchObject({
      weekly_enabled: false,
      weekly_template_id: null,
      plan_end_template_id: 't-largo',
    })
    expect(rowFromChoice('c1', 't-corto', 'none')).toMatchObject({
      weekly_enabled: true,
      weekly_template_id: 't-corto',
    })
  })
})

describe('AutoFormsCard', () => {
  it('guarda la elección del fin de plan', async () => {
    supabaseMock._chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })
    render(<AutoFormsCard coachId="c1" templates={TEMPLATES} />)

    const planEnd = screen.getByLabelText(/formulario de fin de plan/i)
    await waitFor(() => expect(planEnd).not.toBeDisabled())
    await userEvent.selectOptions(planEnd, 't-largo')

    expect(supabaseMock.from).toHaveBeenCalledWith('coach_auto_forms')
    expect(supabaseMock._chain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ coach_id: 'c1', plan_end_template_id: 't-largo' }),
      { onConflict: 'coach_id' }
    )
    expect(await screen.findByText('Guardado')).toBeInTheDocument()
  })

  it('avisa si la plantilla semanal tiene más de 4 preguntas', async () => {
    supabaseMock._chain.maybeSingle.mockResolvedValueOnce({
      data: { weekly_enabled: true, weekly_template_id: 't-largo', plan_end_template_id: null },
      error: null,
    })
    render(<AutoFormsCard coachId="c1" templates={TEMPLATES} />)
    expect(await screen.findByText(/tiene 6 preguntas/i)).toBeInTheDocument()
  })

  it('no deja elegir como check-in una plantilla que pasa el límite', async () => {
    supabaseMock._chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })
    render(<AutoFormsCard coachId="c1" templates={TEMPLATES} />)
    const weekly = screen.getByLabelText(/check-in semanal/i)
    await waitFor(() => expect(weekly).not.toBeDisabled())
    await userEvent.selectOptions(weekly, 't-largo')

    expect(await screen.findByRole('alert')).toHaveTextContent(/tiene 6 preguntas/i)
    expect(supabaseMock._chain.upsert).not.toHaveBeenCalled()
    expect(weekly).toHaveValue('anchor')
  })

  it('una plantilla dentro del límite se guarda como check-in', async () => {
    supabaseMock._chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })
    render(<AutoFormsCard coachId="c1" templates={TEMPLATES} />)
    const weekly = screen.getByLabelText(/check-in semanal/i)
    await waitFor(() => expect(weekly).not.toBeDisabled())
    await userEvent.selectOptions(weekly, 't-corto')
    expect(supabaseMock._chain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ weekly_template_id: 't-corto' }),
      { onConflict: 'coach_id' }
    )
  })

  it('si no se pudo guardar lo dice', async () => {
    supabaseMock._chain.maybeSingle.mockResolvedValueOnce({ data: null, error: null })
    supabaseMock._chain.then.mockImplementationOnce((resolve) =>
      resolve({ data: null, error: { message: 'rls' } })
    )
    render(<AutoFormsCard coachId="c1" templates={TEMPLATES} />)
    const weekly = screen.getByLabelText(/check-in semanal/i)
    await waitFor(() => expect(weekly).not.toBeDisabled())
    await userEvent.selectOptions(weekly, 'off')
    expect(await screen.findByRole('alert')).toHaveTextContent(/no se pudo guardar/i)
  })
})
