/**
 * v89 (2026-12-03): la conversación del ejercicio se abre sola si hay mensajes
 * nuevos del otro lado, y esos mensajes se marcan leídos (solo esos). Leídos
 * o propios no la abren. Sin red: el contexto se arma a mano.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ExerciseCard from './ExerciseCard'
import { ExerciseChatContext } from '../exerciseChatContext'

const EXERCISE_ID = 'ex-hip'

const planEx = {
  id: 'pe-1',
  exercise_id: EXERCISE_ID,
  exercise: { id: EXERCISE_ID, name: 'Hip Thrust', weight_mode: 'with_weight' },
  weight_mode: 'with_weight',
  suggested_sets: 3,
  suggested_reps: '[10,10,10]',
  suggested_weights: '[40,40,40]',
  rest_time: null,
  suggested_weight: null,
}

function note(overrides = {}) {
  return {
    id: 'n1',
    author_role: 'coach',
    visibility: 'shared',
    body: 'Bajá la cadera hasta el banco',
    created_at: '2026-12-02T10:00:00Z',
    read_at_student: null,
    read_at_coach: null,
    deleted_at: null,
    source_note_id: null,
    ...overrides,
  }
}

function renderWith(notes, { viewerRole = 'student', markRead = vi.fn() } = {}) {
  const value = {
    notesByExercise: new Map([[EXERCISE_ID, notes]]),
    viewerRole,
    send: vi.fn(),
    markRead,
  }
  const ui = (v) => (
    <ExerciseChatContext.Provider value={v}>
      <ExerciseCard
        planEx={planEx}
        log={null}
        onSaveLog={vi.fn()}
        onDeleteLog={vi.fn()}
        suggestedSets={3}
        loggedDate="2026-12-03"
        onOpenChat={vi.fn()}
        noteCount={notes.length}
      />
    </ExerciseChatContext.Provider>
  )
  const utils = render(ui(value))
  return { ...utils, markRead, rerenderWith: (v) => utils.rerender(ui({ ...value, ...v })) }
}

describe('conversación con mensajes nuevos', () => {
  it('se abre sola y marca leídos solo los mensajes nuevos del otro lado', () => {
    const { markRead } = renderWith([
      note(),
      note({ id: 'n0', author_role: 'student', body: 'Me molesta la rodilla' }),
    ])
    expect(screen.getByText(/bajá la cadera/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /chat del ejercicio/i })).toHaveAttribute(
      'aria-expanded',
      'true'
    )
    expect(markRead).toHaveBeenCalledWith(['n1'])
  })

  it('después de marcarse leída sigue abierta hasta que se cierre', async () => {
    const user = userEvent.setup()
    const { rerenderWith } = renderWith([note()])
    rerenderWith({
      notesByExercise: new Map([
        [EXERCISE_ID, [note({ read_at_student: '2026-12-03T03:00:00Z' })]],
      ]),
    })
    expect(screen.getByText(/bajá la cadera/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /chat del ejercicio/i }))
    expect(screen.queryByText(/bajá la cadera/i)).not.toBeInTheDocument()
  })

  it('un mensaje ya leído no la abre', () => {
    const { markRead } = renderWith([note({ read_at_student: '2026-12-01T00:00:00Z' })])
    expect(screen.queryByText(/bajá la cadera/i)).not.toBeInTheDocument()
    expect(markRead).not.toHaveBeenCalled()
  })

  it('los mensajes propios no la abren', () => {
    renderWith([note({ author_role: 'student', body: 'Me molesta la rodilla' })])
    expect(screen.queryByText(/me molesta la rodilla/i)).not.toBeInTheDocument()
  })

  it('en modo coach se abre con lo nuevo de la persona y marca como coach', () => {
    const { markRead } = renderWith(
      [note({ id: 'n2', author_role: 'student', body: 'Me molesta la rodilla' })],
      { viewerRole: 'coach' }
    )
    expect(screen.getByText(/me molesta la rodilla/i)).toBeInTheDocument()
    expect(markRead).toHaveBeenCalledWith(['n2'])
  })
})
