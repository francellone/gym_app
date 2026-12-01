// ============================================================
// Bibliotecas de ejercicios compartidas (v84)
// ------------------------------------------------------------
// Cada coach decide si comparte su biblioteca (profiles.library_shared) y si
// acepta sugerencias (profiles.library_accepts_suggestions). Lo que crean las
// personas es siempre compartido y aparece agrupado como "comunidad", sin nombre.
// shared_libraries() devuelve las bibliotecas ajenas que veo (la RLS de profiles
// no deja leer el perfil de otro coach).
// Diseño: doc del proyecto claude/plan-bibliotecas-compartidas.md.
// ============================================================
import { supabase } from '@/lib/supabase'

export const ORIGIN_ALL = 'all'
export const ORIGIN_MINE = 'mine'
export const ORIGIN_COMMUNITY = 'community'

/** [{ owner_id, name, kind: 'coach'|'community', accepts_suggestions, shared, exercise_count }] */
export async function fetchSharedLibraries() {
  const { data, error } = await supabase.rpc('shared_libraries')
  if (error) throw error
  return data || []
}

/** Guarda los dos interruptores de la propia biblioteca. Apagar compartir apaga sugerencias. */
export async function saveMyLibrarySettings(userId, { shared, acceptsSuggestions }) {
  const patch = {
    library_shared: !!shared,
    library_accepts_suggestions: !!shared && !!acceptsSuggestions,
  }
  const { data, error } = await supabase
    .from('profiles')
    .update(patch)
    .eq('id', userId)
    .select('library_shared, library_accepts_suggestions')
    .single()
  if (error) throw error
  return data
}

/** Índice de las bibliotecas de coaches que veo: id → { name, acceptsSuggestions, shared }. */
export function coachLibraryIndex(libraries) {
  const map = new Map()
  for (const lib of libraries || []) {
    if (lib.kind === 'coach' && lib.owner_id) {
      map.set(lib.owner_id, {
        name: lib.name || '',
        acceptsSuggestions: !!lib.accepts_suggestions,
        shared: lib.shared !== false,
      })
    }
  }
  return map
}

/** De dónde viene un ejercicio: 'mine', el id del coach dueño, o 'community'. */
export function originOf(exercise, myId, coachIndex) {
  const owner = exercise?.created_by
  if (owner && owner === myId) return ORIGIN_MINE
  if (owner && coachIndex?.has(owner)) return owner
  return ORIGIN_COMMUNITY
}

export function matchesOrigin(exercise, origin, myId, coachIndex) {
  if (!origin || origin === ORIGIN_ALL) return true
  return originOf(exercise, myId, coachIndex) === origin
}

/** ¿Hay algo ajeno en la lista? (si no, los filtros por biblioteca no se muestran) */
export function hasForeign(exercises, myId) {
  return (exercises || []).some((e) => e.created_by !== myId)
}

/**
 * Agrupa por origen para el buscador del armador: primero lo propio, después
 * cada coach por nombre y al final la comunidad. Grupos vacíos no aparecen.
 * → [{ key, kind: 'mine'|'coach'|'community', name, items }]
 */
export function groupByOrigin(exercises, myId, coachIndex) {
  const mine = []
  const community = []
  const byCoach = new Map()
  for (const ex of exercises || []) {
    const origin = originOf(ex, myId, coachIndex)
    if (origin === ORIGIN_MINE) mine.push(ex)
    else if (origin === ORIGIN_COMMUNITY) community.push(ex)
    else {
      if (!byCoach.has(origin)) byCoach.set(origin, [])
      byCoach.get(origin).push(ex)
    }
  }
  const groups = []
  if (mine.length) groups.push({ key: ORIGIN_MINE, kind: 'mine', name: '', items: mine })
  ;[...byCoach.entries()]
    .map(([id, items]) => ({ key: id, kind: 'coach', name: coachIndex.get(id)?.name || '', items }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((g) => groups.push(g))
  if (community.length)
    groups.push({ key: ORIGIN_COMMUNITY, kind: 'community', name: '', items: community })
  return groups
}
