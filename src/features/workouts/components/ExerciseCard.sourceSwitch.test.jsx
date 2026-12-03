/**
 * Propuesta B (2026-12-03): en la vista de confirmación, un switch alterna
 * entre lo que dejó la coach y lo que la persona hizo la última vez, serie
 * por serie. "Lo hice tal cual" guarda lo que está elegido. Si lo de la
 * coach coincide con la última vez, no hay switch: se dice "Igual que la
 * última vez". La línea "Última vez" del encabezado ya no existe.
 *
 * Sin red: el componente no importa supabase.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ExerciseCard from './ExerciseCard'

const EXERCISE_ID = 'ex-hip'

function planEx(overrides = {}) {
  return {
    id: 'pe-1',
    exercise_id: EXERCISE_ID,
    exercise: { id: EXERCISE_ID, name: 'Hip Thrust', weight_mode: 'with_weight' },
    weight_mode: 'with_weight',
    suggested_sets: 3,
    suggested_reps: '[10,10,10]',
    suggested_weights: '[40,40,40]',
    rest_time: null,
    suggested_weight: null,
    ...overrides,
  }
}

const lastDistinto = {
  id: 'l-old',
  logged_date: '2026-11-26',
  completed: true,
  status: 'done',
  actual_sets: 3,
  actual_reps_jsonb: [10, 8, 6],
  actual_weights_jsonb: [40, 42.5, 42.5],
  perceived_difficulty: 9,
}

function renderCard(props = {}) {
  const onSaveLog = vi.fn().mockResolvedValue(undefined)
  const utils = render(
    <ExerciseCard
      planEx={planEx()}
      log={null}
      onSaveLog={onSaveLog}
      onDeleteLog={vi.fn()}
      suggestedSets={3}
      loggedDate="2026-12-03"
      {...props}
    />
  )
  return { ...utils, onSaveLog }
}

async function expand(user) {
  await user.click(screen.getByText('Hip Thrust'))
}

describe('switch Coach / Última vez', () => {
  it('si la última vez fue distinta, aparece el switch con Coach elegido', async () => {
    const user = userEvent.setup()
    renderCard({ lastLog: lastDistinto })
    await expand(user)
    expect(screen.getByRole('button', { name: 'Coach' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Última vez' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    expect(screen.getByText(/lo que te dejó tu coach/i)).toBeInTheDocument()
  })

  it('en Última vez muestra cada serie y marca lo que difiere de la coach', async () => {
    const user = userEvent.setup()
    renderCard({ lastLog: lastDistinto })
    await expand(user)
    await user.click(screen.getByRole('button', { name: 'Última vez' }))
    expect(screen.getByText(/lo que hiciste la última vez/i)).toBeInTheDocument()
    expect(screen.getByText(/PSE 9/)).toBeInTheDocument()
    // Serie 2: 8 reps (coach 10) y 42,5 kg (coach 40 kg)
    expect(screen.getAllByText('coach 10').length).toBe(2)
    expect(screen.getAllByText('42.5 kg').length).toBe(2)
    expect(screen.getAllByText('coach 40 kg').length).toBe(2)
    expect(screen.getByText(/guarda estos valores/i)).toBeInTheDocument()
  })

  it('"Lo hice tal cual" en Última vez guarda esas series, como ajuste', async () => {
    const user = userEvent.setup()
    const { onSaveLog } = renderCard({ lastLog: lastDistinto })
    await expand(user)
    await user.click(screen.getByRole('button', { name: 'Última vez' }))
    await user.click(screen.getByRole('button', { name: /lo hice tal cual/i }))
    await user.click(screen.getByRole('button', { name: /PSE 8/i }))
    expect(onSaveLog.mock.calls[0][1]).toMatchObject({
      p_reps: [10, 8, 6],
      p_weights: [40, 42.5, 42.5],
      p_actual_sets: 3,
      p_entry_mode: 'edited',
    })
  })

  it('volver a Coach restaura lo prescripto y "tal cual" sigue siendo tal cual', async () => {
    const user = userEvent.setup()
    const { onSaveLog } = renderCard({ lastLog: lastDistinto })
    await expand(user)
    await user.click(screen.getByRole('button', { name: 'Última vez' }))
    await user.click(screen.getByRole('button', { name: 'Coach' }))
    await user.click(screen.getByRole('button', { name: /lo hice tal cual/i }))
    await user.click(screen.getByRole('button', { name: /PSE 8/i }))
    expect(onSaveLog.mock.calls[0][1]).toMatchObject({
      p_reps: [10, 10, 10],
      p_weights: [40, 40, 40],
      p_entry_mode: 'confirmed',
    })
  })

  it('"Lo hice distinto" en Última vez abre los campos con esos valores', async () => {
    const user = userEvent.setup()
    renderCard({ lastLog: lastDistinto })
    await expand(user)
    await user.click(screen.getByRole('button', { name: 'Última vez' }))
    await user.click(screen.getByRole('button', { name: /lo hice distinto/i }))
    expect(screen.getAllByDisplayValue('8').length).toBeGreaterThan(0)
    expect(screen.getAllByDisplayValue('42.5').length).toBeGreaterThan(0)
  })

  it('si coincide con la última vez, no hay switch: "Igual que la última vez"', async () => {
    const user = userEvent.setup()
    renderCard({
      lastLog: {
        ...lastDistinto,
        actual_reps_jsonb: [10, 10, 10],
        actual_weights_jsonb: [40, 40, 40],
      },
    })
    await expand(user)
    expect(screen.queryByRole('button', { name: 'Última vez' })).not.toBeInTheDocument()
    expect(screen.getByText(/igual que la última vez/i)).toBeInTheDocument()
    expect(screen.getByText(/es lo mismo que hiciste el/i)).toBeInTheDocument()
  })

  it('si la coach no puso kilos, coincide con comparar solo las reps', async () => {
    const user = userEvent.setup()
    renderCard({
      planEx: planEx({ suggested_weights: null }),
      lastLog: {
        ...lastDistinto,
        actual_reps_jsonb: [10, 10, 10],
        actual_weights_jsonb: [30, 35, 40],
      },
    })
    await expand(user)
    expect(screen.queryByRole('button', { name: 'Última vez' })).not.toBeInTheDocument()
    expect(screen.getByText(/igual que la última vez/i)).toBeInTheDocument()
    // La procedencia del peso se sigue diciendo
    expect(screen.getByText(/lo último que cargaste/i)).toBeInTheDocument()
  })

  it('sin última vez no hay switch ni etiqueta', async () => {
    const user = userEvent.setup()
    renderCard({ lastLog: null })
    await expand(user)
    expect(screen.queryByRole('button', { name: 'Última vez' })).not.toBeInTheDocument()
    expect(screen.queryByText(/igual que la última vez/i)).not.toBeInTheDocument()
  })

  it('en modo coach los textos van en su voz', async () => {
    const user = userEvent.setup()
    renderCard({ lastLog: lastDistinto, coachMode: true })
    await expand(user)
    await user.click(screen.getByRole('button', { name: 'Última vez' }))
    expect(screen.getByText(/lo que hizo la última vez/i)).toBeInTheDocument()
    expect(screen.getByText(/lo hizo tal cual» guarda/i)).toBeInTheDocument()
  })
})

describe('Última vez con lo mismo en todas las series', () => {
  it('usa la vista compacta de la coach y marca lo que difiere', async () => {
    const user = userEvent.setup()
    renderCard({
      lastLog: {
        ...lastDistinto,
        actual_reps_jsonb: [8, 8, 8],
        actual_weights_jsonb: [42.5, 42.5, 42.5],
      },
    })
    await expand(user)
    await user.click(screen.getByRole('button', { name: 'Última vez' }))
    // Compacto: Series / Reps por serie / Peso por serie, sin repetir filas
    expect(screen.getByText(/reps por serie/i)).toBeInTheDocument()
    expect(screen.getByText('42.5 kg')).toBeInTheDocument()
    expect(screen.getByText('coach 10')).toBeInTheDocument()
    expect(screen.getByText('coach 40 kg')).toBeInTheDocument()
    // Las series coinciden (3 y 3): sin marca
    expect(screen.queryByText('coach 3')).not.toBeInTheDocument()
  })
})

describe('encabezado sin la línea "Última vez"', () => {
  it('no muestra el resumen de máximos y ofrece el chat con texto', () => {
    renderCard({ lastLog: lastDistinto, onOpenChat: vi.fn(), noteCount: 0 })
    expect(screen.queryByText(/42.5kg · 10r/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /chat del ejercicio/i })).toHaveTextContent(
      'Escribir'
    )
  })

  it('sin mensajes, el globito abre el panel para empezar a escribir', async () => {
    const user = userEvent.setup()
    const onOpenChat = vi.fn()
    renderCard({ onOpenChat, noteCount: 0 })
    await user.click(screen.getByRole('button', { name: /chat del ejercicio/i }))
    expect(onOpenChat).toHaveBeenCalledWith(EXERCISE_ID, 'Hip Thrust')
    expect(screen.queryByText(/lo que te dejó tu coach/i)).not.toBeInTheDocument()
  })

  it('con mensajes, la conversación se despliega recién al tocar el globito', async () => {
    const user = userEvent.setup()
    const onOpenChat = vi.fn()
    renderCard({
      onOpenChat,
      noteCount: 2,
      previewNote: {
        id: 'n1',
        author_role: 'coach',
        body: 'Bajá la cadera hasta el banco',
        created_at: '2026-12-01T10:00:00Z',
      },
    })
    const chat = screen.getByRole('button', { name: /chat del ejercicio/i })
    expect(chat).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/bajá la cadera/i)).not.toBeInTheDocument()
    await user.click(chat)
    expect(chat).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/bajá la cadera/i)).toBeInTheDocument()
    expect(onOpenChat).not.toHaveBeenCalled()
    // La tarjeta no se abrió: no está la vista de confirmación.
    expect(screen.queryByText(/lo que te dejó tu coach/i)).not.toBeInTheDocument()
    await user.click(chat)
    expect(screen.queryByText(/bajá la cadera/i)).not.toBeInTheDocument()
  })

  it('al abrir la tarjeta la conversación no aparece sola', async () => {
    const user = userEvent.setup()
    renderCard({
      onOpenChat: vi.fn(),
      noteCount: 1,
      previewNote: { id: 'n1', author_role: 'coach', body: 'Bajá la cadera', created_at: null },
    })
    await expand(user)
    expect(screen.getByText(/lo que te dejó tu coach/i)).toBeInTheDocument()
    expect(screen.queryByText(/bajá la cadera/i)).not.toBeInTheDocument()
  })
})
