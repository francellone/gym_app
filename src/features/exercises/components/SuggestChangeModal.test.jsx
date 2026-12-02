import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

let sent = []
let fail = false
vi.mock('../suggestions', async () => {
  const real = await vi.importActual('../suggestions')
  return {
    ...real,
    suggestExerciseChange: async (id, proposed, message) => {
      sent.push({ id, proposed, message })
      if (fail) throw new Error('Quien creó este ejercicio no recibe sugerencias')
      return { id: 's-1' }
    },
  }
})
vi.mock('@/lib/supabase', () => ({ supabase: {}, supabaseIsolated: {} }))

const { default: SuggestChangeModal } = await import('./SuggestChangeModal')

const EX = {
  id: 'ex-1',
  name: 'Sentadilla',
  video_url: '',
  default_weight_mode: 'with_weight',
  default_unilateral: false,
  i18n: null,
}

describe('SuggestChangeModal', () => {
  beforeEach(() => {
    sent = []
    fail = false
  })

  it('no deja enviar sin cambios ni sin el porqué', async () => {
    render(<SuggestChangeModal exercise={EX} ownerName="Anto" onClose={() => {}} />)
    const button = screen.getByRole('button', { name: /Enviar/ })
    expect(button).toBeDisabled()
    await userEvent.type(screen.getByLabelText('¿Por qué lo sugerís?'), 'Más claro')
    expect(button).toBeDisabled()
  })

  it('manda solo lo cambiado con el porqué', async () => {
    const onSent = vi.fn()
    render(<SuggestChangeModal exercise={EX} ownerName="Anto" onClose={() => {}} onSent={onSent} />)
    const name = screen.getByLabelText('Nombre *')
    await userEvent.clear(name)
    await userEvent.type(name, 'Sentadilla goblet')
    await userEvent.type(screen.getByLabelText('¿Por qué lo sugerís?'), 'Es la variante que usamos')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar 1 cambio' }))
    await waitFor(() => expect(onSent).toHaveBeenCalled())
    expect(sent).toEqual([
      { id: 'ex-1', proposed: { name: 'Sentadilla goblet' }, message: 'Es la variante que usamos' },
    ])
  })

  it('si la base lo rechaza muestra el motivo', async () => {
    fail = true
    render(<SuggestChangeModal exercise={EX} ownerName="Anto" onClose={() => {}} />)
    await userEvent.type(screen.getByLabelText('Video URL'), 'https://nuevo')
    await userEvent.type(screen.getByLabelText('¿Por qué lo sugerís?'), 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Enviar 1 cambio' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('no recibe sugerencias')
  })
})
