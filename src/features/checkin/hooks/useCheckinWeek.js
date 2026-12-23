import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { AUTO_TRIGGERS } from '../checkin'
import {
  buildWeekRows,
  latestWeekWithData,
  shiftWeek,
  summarizeWeek,
  weekStartOf,
} from '../checkinGrid'

// Semanas hacia atrás que se traen junto con la elegida: alcanzan para decir
// "lleva N semanas sin responder" sin una consulta por persona.
const HISTORY_WEEKS = 4

/**
 * Check-ins automáticos de la coach para una semana.
 * @param {string|null} coachId
 * @param {string|null} week  lunes 'YYYY-MM-DD'; null = la última con envíos
 */
export default function useCheckinWeek(coachId, week = null, lang) {
  const [state, setState] = useState({
    loading: true,
    error: null,
    history: [],
    submissions: [],
    notes: [],
  })
  const anchor = week || weekStartOf()

  useEffect(() => {
    if (!coachId) return undefined
    let alive = true
    setState((s) => ({ ...s, loading: true, error: null }))
    ;(async () => {
      try {
        const history = await fetchAllRows((from, to) =>
          supabase
            .from('intake_form_assignments')
            .select(
              'id, student_id, status, trigger_type, period_start, sent_at, completed_at, form_snapshot, student:profiles!student_id(name, avatar_url)'
            )
            .eq('coach_id', coachId)
            .in('trigger_type', AUTO_TRIGGERS)
            .gte('period_start', shiftWeek(anchor, -HISTORY_WEEKS))
            .lte('period_start', anchor)
            .order('id', { ascending: true })
            .range(from, to)
        )
        const shown = week || latestWeekWithData(history) || anchor
        const ids = history
          .filter((a) => String(a.period_start).slice(0, 10) === shown && a.status === 'completed')
          .map((a) => a.id)
        let submissions = []
        if (ids.length) {
          const { data, error } = await supabase
            .from('intake_form_submissions')
            .select('assignment_id, responses, submitted_at')
            .in('assignment_id', ids)
          if (error) throw error
          submissions = data || []
        }
        // v93: notas privadas de la coach sobre los envíos de esa semana.
        const weekIds = history
          .filter((a) => String(a.period_start).slice(0, 10) === shown)
          .map((a) => a.id)
        let notes = []
        if (weekIds.length) {
          const { data, error } = await supabase
            .from('notes')
            .select(
              'id, thread_id, body, context_type, context_id, created_at, updated_at, deleted_at'
            )
            .eq('context_type', 'form_assignment')
            .eq('visibility', 'coach_private')
            .is('deleted_at', null)
            .in('context_id', weekIds)
          // Sin la migración v93 esto falla: la tabla se ve igual, sin notas.
          if (!error) notes = data || []
        }
        if (alive) setState({ loading: false, error: null, history, submissions, notes })
      } catch (error) {
        console.error('[useCheckinWeek]', error)
        if (alive) setState({ loading: false, error, history: [], submissions: [], notes: [] })
      }
    })()
    return () => {
      alive = false
    }
  }, [coachId, anchor, week])

  // Refleja en pantalla una nota recién guardada (o borrada: note = null).
  const setNote = useCallback((assignmentId, note) => {
    setState((s) => ({
      ...s,
      notes: [...s.notes.filter((n) => n.context_id !== assignmentId), ...(note ? [note] : [])],
    }))
  }, [])

  return useMemo(() => {
    const shownWeek = week || latestWeekWithData(state.history) || anchor
    const { columns, rows } = buildWeekRows(
      state.history,
      state.submissions,
      shownWeek,
      lang,
      state.notes
    )
    return {
      setNote,
      loading: state.loading,
      error: state.error,
      week: shownWeek,
      columns,
      rows,
      summary: summarizeWeek(rows),
    }
  }, [state, week, anchor, lang, setNote])
}
