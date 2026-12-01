/**
 * v83: al cerrar el último día de la semana aparece el acceso al check-in.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const mockRequest = vi.fn()
// Nada de cliente real: ningún test toca la base.
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() }, supabaseIsolated: {} }))
vi.mock('../checkin', async () => {
  const actual = await vi.importActual('../checkin')
  return { ...actual, requestMyCheckin: (...a) => mockRequest(...a) }
})

const { default: WeeklyCheckinCta } = await import('./WeeklyCheckinCta')

function renderCta(enabled) {
  return render(
    <MemoryRouter>
      <WeeklyCheckinCta enabled={enabled} />
    </MemoryRouter>
  )
}

beforeEach(() => mockRequest.mockReset())

describe('WeeklyCheckinCta', () => {
  it('apagado no le pide nada a la base ni muestra nada', () => {
    const { container } = renderCta(false)
    expect(mockRequest).not.toHaveBeenCalled()
    expect(container).toBeEmptyDOMElement()
  })

  it('con check-in pendiente muestra el acceso a ese formulario', async () => {
    mockRequest.mockResolvedValue({ assignment_id: 'f1', trigger_type: 'auto_weekly' })
    renderCta(true)
    const link = await screen.findByRole('link', { name: /hacer mi check-in/i })
    expect(link).toHaveAttribute('href', '/student/form/f1')
  })

  it('en la última semana lleva al cierre del plan', async () => {
    mockRequest.mockResolvedValue({ assignment_id: 'f2', trigger_type: 'auto_plan_end' })
    renderCta(true)
    expect(await screen.findByRole('link', { name: /cierre de tu plan/i })).toHaveAttribute(
      'href',
      '/student/form/f2'
    )
  })

  it('sin pendiente no muestra nada', async () => {
    mockRequest.mockResolvedValue(null)
    const { container } = renderCta(true)
    await vi.waitFor(() => expect(mockRequest).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})
