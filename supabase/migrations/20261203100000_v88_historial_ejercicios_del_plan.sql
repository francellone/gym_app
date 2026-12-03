-- v88 — Historial de los ejercicios del plan para "Última vez" y la referencia de marcas
--
-- Antes, Entrenar traía los 300 registros más recientes de la persona (de TODOS los
-- ejercicios mezclados) y de ahí sacaba la última vez de cada uno. Un ejercicio que no
-- se hacía hace ~6 semanas quedaba sin "última vez" aunque tuviera datos, y el aviso de
-- valor fuera de rango (buildBestReferences) comparaba solo contra esa ventana.
--
-- Esta función devuelve, para cada ejercicio del plan, sus últimos registros hechos
-- (hasta p_per_exercise por ejercicio, 50 por defecto, tope 200). Del primero sale la
-- "última vez"; del conjunto, la referencia {count, max} del aviso.
--
-- Se agrupa por workout_logs.exercise_id (el ejercicio que se HIZO, fijado por el
-- trigger al insertar) y no por el ejercicio que hoy ocupa el casillero del plan:
-- si la coach cambió el ejercicio de un casillero, los registros viejos siguen siendo
-- del ejercicio anterior. Ver feedback_claves-en-tablas-de-hechos.
--
-- SECURITY INVOKER: rige la RLS de quien llama (la persona ve lo suyo, la coach lo de
-- sus personas), igual que la consulta que reemplaza. Usa el índice
-- idx_workout_logs_student_exercise_date (student_id, exercise_id, logged_date).

CREATE OR REPLACE FUNCTION public.get_plan_exercise_history(
  p_student_id uuid,
  p_plan_id uuid,
  p_before date,
  p_per_exercise integer DEFAULT 50
)
RETURNS SETOF public.workout_logs
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  SELECT l.*
    FROM (SELECT DISTINCT pe.exercise_id
            FROM public.plan_exercises pe
           WHERE pe.plan_id = p_plan_id
             AND pe.exercise_id IS NOT NULL) ex
    CROSS JOIN LATERAL (
      SELECT wl.*
        FROM public.workout_logs wl
       WHERE wl.student_id = p_student_id
         AND wl.exercise_id = ex.exercise_id
         AND wl.completed
         AND wl.status IS DISTINCT FROM 'skipped'
         AND wl.logged_date < p_before
       ORDER BY wl.logged_date DESC, wl.id DESC
       LIMIT greatest(1, least(coalesce(p_per_exercise, 50), 200))
    ) l
   ORDER BY l.logged_date DESC, l.id DESC;
$$;

REVOKE ALL ON FUNCTION public.get_plan_exercise_history(uuid, uuid, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_plan_exercise_history(uuid, uuid, date, integer) TO authenticated;
