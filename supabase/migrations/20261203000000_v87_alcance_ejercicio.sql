-- v87 — Cuánto afecta cambiar un ejercicio (para el aviso de cambio de nombre)
-- exercise_usage() respeta la RLS de quien llama: al dueño solo le cuenta sus planes.
-- Para aprobar una sugerencia de nombre necesita saber el alcance real, incluidos los
-- planes de otros coaches que usan su ejercicio. Devuelve solo cantidades y solo al dueño.

CREATE OR REPLACE FUNCTION public.exercise_reach(p_exercise uuid)
RETURNS TABLE (plans integer, people integer, other_coaches integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH ex AS (
    SELECT id, created_by FROM public.exercises
     WHERE id = p_exercise AND created_by = (SELECT auth.uid())
  ),
  pl AS (
    SELECT DISTINCT p.id, p.created_by
      FROM public.plan_exercises pe
      JOIN public.plans p ON p.id = pe.plan_id
      JOIN ex ON pe.exercise_id = ex.id OR pe.rm_reference_exercise_id = ex.id
     WHERE p.archived_at IS NULL
  )
  SELECT (SELECT count(*) FROM pl)::integer,
         (SELECT count(DISTINCT pa.student_id)
            FROM public.plan_assignments pa JOIN pl ON pl.id = pa.plan_id
           WHERE pa.status = 'active')::integer,
         (SELECT count(DISTINCT pl.created_by) FROM pl, ex WHERE pl.created_by <> ex.created_by)::integer
   WHERE EXISTS (SELECT 1 FROM ex);
$$;

REVOKE ALL ON FUNCTION public.exercise_reach(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.exercise_reach(uuid) TO authenticated;
