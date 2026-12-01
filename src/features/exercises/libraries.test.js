import { describe, it, expect, vi } from 'vitest'
import { createSupabaseMock } from '@/test/mocks/supabase'

// Sin red ni rastro: el módulo importa supabase aunque estos tests no lo usen.
const supabaseMock = createSupabaseMock()
vi.mock('@/lib/supabase', () => ({ supabase: supabaseMock, supabaseIsolated: supabaseMock }))
const {
  coachLibraryIndex,
  originOf,
  matchesOrigin,
  hasForeign,
  groupByOrigin,
  ORIGIN_MINE,
  ORIGIN_COMMUNITY,
  ORIGIN_ALL,
} = await import('./libraries')

const LIBS = [
  { owner_id: 'anto', name: 'Anto', kind: 'coach', accepts_suggestions: true, shared: true },
  { owner_id: 'carlos', name: 'Carlos', kind: 'coach', accepts_suggestions: false, shared: false },
  { owner_id: null, name: null, kind: 'community', accepts_suggestions: false, shared: true },
]
const idx = coachLibraryIndex(LIBS)

describe('bibliotecas compartidas', () => {
  it('indexa solo coaches, con nombre y si aceptan sugerencias', () => {
    expect(idx.size).toBe(2)
    expect(idx.get('anto')).toEqual({ name: 'Anto', acceptsSuggestions: true, shared: true })
    expect(idx.get('carlos').shared).toBe(false)
  })

  it('clasifica el origen: propio, de un coach o comunidad', () => {
    expect(originOf({ created_by: 'me' }, 'me', idx)).toBe(ORIGIN_MINE)
    expect(originOf({ created_by: 'anto' }, 'me', idx)).toBe('anto')
    expect(originOf({ created_by: 'persona-x' }, 'me', idx)).toBe(ORIGIN_COMMUNITY)
  })

  it('filtra por origen; "todas" deja pasar todo', () => {
    expect(matchesOrigin({ created_by: 'anto' }, ORIGIN_ALL, 'me', idx)).toBe(true)
    expect(matchesOrigin({ created_by: 'anto' }, 'anto', 'me', idx)).toBe(true)
    expect(matchesOrigin({ created_by: 'me' }, 'anto', 'me', idx)).toBe(false)
  })

  it('detecta si hay ejercicios ajenos', () => {
    expect(hasForeign([{ created_by: 'me' }], 'me')).toBe(false)
    expect(hasForeign([{ created_by: 'me' }, { created_by: 'anto' }], 'me')).toBe(true)
  })

  it('agrupa: propios primero, coaches por nombre, comunidad al final', () => {
    const groups = groupByOrigin(
      [
        { id: 1, created_by: 'persona-x' },
        { id: 2, created_by: 'carlos' },
        { id: 3, created_by: 'me' },
        { id: 4, created_by: 'anto' },
      ],
      'me',
      idx
    )
    expect(groups.map((g) => g.key)).toEqual([ORIGIN_MINE, 'anto', 'carlos', ORIGIN_COMMUNITY])
    expect(groups[1].name).toBe('Anto')
  })

  it('no arma grupos vacíos', () => {
    expect(groupByOrigin([{ created_by: 'me' }], 'me', idx).map((g) => g.key)).toEqual([
      ORIGIN_MINE,
    ])
  })
})
