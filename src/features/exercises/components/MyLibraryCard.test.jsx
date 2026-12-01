import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

let profile = {
  id: 'coach-1',
  role: 'coach',
  library_shared: false,
  library_accepts_suggestions: false,
}
const refreshProfile = vi.fn()
vi.mock('@/features/auth/AuthContext', () => ({
  useAuth: () => ({ profile, refreshProfile }),
}))
let saved = []
let nextRow = null
let failSave = false
vi.mock('../libraries', () => ({
  saveMyLibrarySettings: async (id, next) => {
    saved.push({ id, ...next })
    if (failSave) throw new Error('rls')
    return (
      nextRow || {
        library_shared: next.shared,
        library_accepts_suggestions: next.shared && next.acceptsSuggestions,
      }
    )
  },
}))

const { default: MyLibraryCard } = await import('./MyLibraryCard')

describe('MyLibraryCard', () => {
  beforeEach(() => {
    profile = {
      id: 'coach-1',
      role: 'coach',
      library_shared: false,
      library_accepts_suggestions: false,
    }
    saved = []
    nextRow = null
    failSave = false
  })

  it('no se muestra a quien no es coach', () => {
    profile = { id: 'p-1', role: 'student' }
    const { container } = render(<MyLibraryCard />)
    expect(container.firstChild).toBeNull()
  })

  it('sugerencias queda deshabilitado mientras no comparte', () => {
    render(<MyLibraryCard />)
    const [share, sugg] = screen.getAllByRole('switch')
    expect(share).toHaveAttribute('aria-checked', 'false')
    expect(sugg).toBeDisabled()
  })

  it('al compartir guarda y habilita sugerencias', async () => {
    const onChanged = vi.fn()
    render(<MyLibraryCard onChanged={onChanged} />)
    await userEvent.click(screen.getAllByRole('switch')[0])
    await waitFor(() =>
      expect(screen.getAllByRole('switch')[0]).toHaveAttribute('aria-checked', 'true')
    )
    expect(saved[0]).toEqual({ id: 'coach-1', shared: true, acceptsSuggestions: false })
    expect(screen.getAllByRole('switch')[1]).not.toBeDisabled()
    expect(onChanged).toHaveBeenCalled()
    expect(refreshProfile).toHaveBeenCalled()
  })

  it('apagar compartir apaga también sugerencias', async () => {
    profile = { ...profile, library_shared: true, library_accepts_suggestions: true }
    render(<MyLibraryCard />)
    await userEvent.click(screen.getAllByRole('switch')[0])
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]).toMatchObject({ shared: false, acceptsSuggestions: false })
    await waitFor(() =>
      expect(screen.getAllByRole('switch')[1]).toHaveAttribute('aria-checked', 'false')
    )
  })

  it('si falla el guardado avisa y no cambia el interruptor', async () => {
    failSave = true
    render(<MyLibraryCard />)
    await userEvent.click(screen.getAllByRole('switch')[0])
    await screen.findByRole('alert')
    expect(screen.getAllByRole('switch')[0]).toHaveAttribute('aria-checked', 'false')
  })
})
