-- v95 — Progresión por semanas desde el armador
--
-- Pedido de la coach (2026-12-27): cargar todo el mes desde el armador en vez
-- de entrar semana a semana. Hasta ahora lo escribía en las notas ("S2: 4 reps
-- RIR 3").
--
-- Decisiones de Franco (2026-12-29): el esfuerzo se escribe en RIR o en PSE, a
-- elección de la coach, y los kilos por semana son opcionales.
--
-- 1. plan_exercises.week_targets jsonb — solo lo que CAMBIA respecto de la
--    semana 1, que sigue en las columnas suggested_*:
--      { "2": { "reps": "4", "pse": "7" }, "4": { "sets": "3", "kg": "60" } }
--    Claves por semana: sets, reps, kg, pct, pse. '{}' = todas las semanas
--    iguales, así que los planes ya cargados no cambian. El esfuerzo se guarda
--    siempre en PSE. Las reglas de lectura viven en
--    src/features/plans/weekTargets.js.
-- 2. Las dos RPCs que clonan planes copian la columna (clonan con lista
--    EXPLÍCITA de columnas). Cuerpos tomados de v91, que coinciden con
--    producción al 2026-12-29.
--
-- Va ANTES que el front: el armador nuevo escribe esta columna al guardar.

-- ── 1. Columna ───────────────────────────────────────────────────────────
ALTER TABLE public.plan_exercises
  ADD COLUMN IF NOT EXISTS week_targets jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.plan_exercises DROP CONSTRAINT IF EXISTS plan_exercises_week_targets_check;
ALTER TABLE public.plan_exercises
  ADD CONSTRAINT plan_exercises_week_targets_check
  CHECK (jsonb_typeof(week_targets) = 'object');

COMMENT ON COLUMN public.plan_exercises.week_targets IS
  'v95 — cambios por semana respecto de la semana 1 (suggested_*): {"2": {"reps": "4", "pse": "7"}}. {} = todas iguales.';

-- ── 2. Clonado ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.assign_template_to_student(p_template_id uuid, p_student_id uuid, p_start_date date DEFAULT CURRENT_DATE, p_end_date date DEFAULT NULL::date, p_schedule_mode text DEFAULT 'flexible'::text, p_preferred_days jsonb DEFAULT NULL::jsonb, p_linked_assignment_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_new_plan_id       uuid := gen_random_uuid();
  v_new_assignment_id uuid;
  v_student_name      text;
  v_is_template       boolean;
  v_block_map         jsonb;
  v_ex_map            jsonb;
  v_creator           uuid;
BEGIN
  SELECT is_template INTO v_is_template FROM public.plans WHERE id = p_template_id;
  IF v_is_template IS NULL THEN
    RAISE EXCEPTION 'Plan % no existe', p_template_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF v_is_template = false THEN
    RAISE EXCEPTION 'Plan % no es una plantilla (is_template=false). Usá INSERT directo para asignar una instancia.', p_template_id USING ERRCODE = 'check_violation';
  END IF;

  -- v63: quién llama
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Requiere sesión' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (SELECT created_by FROM public.plans WHERE id = p_template_id) IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Solo quien creó la plantilla puede asignarla' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (p_student_id = auth.uid() OR public.is_coach_of(p_student_id)) THEN
    RAISE EXCEPTION 'Solo podés asignar planes a tus personas o a vos' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT COALESCE(NULLIF(trim(name), ''), email) INTO v_student_name
    FROM public.profiles WHERE id = p_student_id AND (role = 'student' OR id = auth.uid());
  IF v_student_name IS NULL THEN
    RAISE EXCEPTION 'Alumno % no existe o no tiene role=student', p_student_id USING ERRCODE = 'foreign_key_violation';
  END IF;

  v_creator := COALESCE(auth.uid(), (SELECT created_by FROM public.plans WHERE id = p_template_id));

  INSERT INTO public.plans (
    id, title, description, goal, sessions_per_week, duration_weeks,
    is_template, created_by, plan_type, eval_type, eval_method,
    has_activation, eval_tags, cloned_from_plan_id, completion_message,
    optional_days
  )
  SELECT
    v_new_plan_id,
    trim(both ' ' from COALESCE(p.title, 'Sin nombre')) || ' — ' || v_student_name,
    p.description,
    p.goal, p.sessions_per_week, p.duration_weeks,
    false, v_creator,
    p.plan_type, p.eval_type, p.eval_method,
    p.has_activation, p.eval_tags, p_template_id, p.completion_message,
    p.optional_days
  FROM public.plans p WHERE p.id = p_template_id;

  SELECT COALESCE(jsonb_object_agg(id::text, gen_random_uuid()::text), '{}'::jsonb)
    INTO v_block_map FROM public.plan_blocks WHERE plan_id = p_template_id;

  INSERT INTO public.plan_blocks (
    id, plan_id, section, block_type, order_index, title, notes,
    aerobic_format, aerobic_total_minutes, aerobic_intensity,
    aerobic_work_seconds, aerobic_rest_seconds, aerobic_rounds,
    aerobic_expected_sensation, circuit_type, circuit_work_seconds,
    circuit_rest_seconds, circuit_rounds, circuit_total_minutes,
    circuit_intensity, aerobic_zone, default_pct_1rm,
    circuit_round_rest_seconds, circuit_round_rest_unit
  )
  SELECT
    (v_block_map->>(pb.id::text))::uuid, v_new_plan_id,
    pb.section, pb.block_type, pb.order_index, pb.title, pb.notes,
    pb.aerobic_format, pb.aerobic_total_minutes, pb.aerobic_intensity,
    pb.aerobic_work_seconds, pb.aerobic_rest_seconds, pb.aerobic_rounds,
    pb.aerobic_expected_sensation, pb.circuit_type, pb.circuit_work_seconds,
    pb.circuit_rest_seconds, pb.circuit_rounds, pb.circuit_total_minutes,
    pb.circuit_intensity, pb.aerobic_zone, pb.default_pct_1rm,
    pb.circuit_round_rest_seconds, pb.circuit_round_rest_unit
  FROM public.plan_blocks pb WHERE pb.plan_id = p_template_id;

  SELECT COALESCE(jsonb_object_agg(id::text, gen_random_uuid()::text), '{}'::jsonb)
    INTO v_ex_map FROM public.plan_exercises WHERE plan_id = p_template_id;

  INSERT INTO public.plan_exercises (
    id, plan_id, exercise_id, section, block_label, order_index,
    suggested_sets, suggested_reps, suggested_weight, rest_time,
    suggested_pse, extra_notes, suggested_weights, block_id,
    exercise_mode, duration_seconds,
    weight_mode, unilateral,
    pct_1rm, rm_reference_exercise_id,
    eval_type, eval_method, expected_value, expected_unit, mandatory, instructions,
    week_targets
  )
  SELECT
    (v_ex_map->>(pe.id::text))::uuid, v_new_plan_id,
    pe.exercise_id, pe.section, pe.block_label, pe.order_index,
    pe.suggested_sets, pe.suggested_reps, pe.suggested_weight, pe.rest_time,
    pe.suggested_pse, pe.extra_notes, pe.suggested_weights,
    CASE WHEN pe.block_id IS NOT NULL AND v_block_map ? pe.block_id::text
         THEN (v_block_map->>(pe.block_id::text))::uuid ELSE NULL END,
    pe.exercise_mode, pe.duration_seconds,
    pe.weight_mode, pe.unilateral,
    pe.pct_1rm, pe.rm_reference_exercise_id,
    pe.eval_type, pe.eval_method, pe.expected_value, pe.expected_unit, pe.mandatory, pe.instructions,
    pe.week_targets
  FROM public.plan_exercises pe WHERE pe.plan_id = p_template_id;

  INSERT INTO public.evaluation_tests (
    plan_id, exercise_id, exercise_name, test_type, instructions,
    expected_value, expected_unit, mandatory, order_index
  )
  SELECT
    v_new_plan_id, et.exercise_id, et.exercise_name, et.test_type, et.instructions,
    et.expected_value, et.expected_unit, et.mandatory, et.order_index
  FROM public.evaluation_tests et WHERE et.plan_id = p_template_id;

  INSERT INTO public.plan_assignments (
    student_id, plan_id, start_date, end_date,
    schedule_mode, preferred_days, linked_assignment_id
  )
  VALUES (
    p_student_id, v_new_plan_id, p_start_date, p_end_date,
    p_schedule_mode, p_preferred_days, p_linked_assignment_id
  )
  RETURNING id INTO v_new_assignment_id;

  RETURN jsonb_build_object(
    'assignment_id', v_new_assignment_id, 'plan_id', v_new_plan_id,
    'template_id', p_template_id, 'student_id', p_student_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.migrate_assignment_off_template(p_assignment_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_old_plan_id  uuid;
  v_new_plan_id  uuid := gen_random_uuid();
  v_student_id   uuid;
  v_student_name text;
  v_block_map    jsonb;
  v_ex_map       jsonb;
BEGIN
  SELECT pa.plan_id, pa.student_id
    INTO v_old_plan_id, v_student_id
    FROM public.plan_assignments pa
    JOIN public.plans p ON p.id = pa.plan_id
   WHERE pa.id = p_assignment_id
     AND p.is_template = true;

  IF v_old_plan_id IS NULL THEN
    RAISE EXCEPTION 'Assignment % no existe o no apunta a una plantilla', p_assignment_id;
  END IF;

  SELECT COALESCE(NULLIF(trim(name), ''), email)
    INTO v_student_name
    FROM public.profiles WHERE id = v_student_id;

  INSERT INTO public.plans (
    id, title, description, goal, sessions_per_week, duration_weeks,
    is_template, created_by, plan_type, eval_type, eval_method,
    has_activation, eval_tags, cloned_from_plan_id, completion_message,
    optional_days
  )
  SELECT
    v_new_plan_id,
    trim(both ' ' from COALESCE(p.title, 'Sin nombre')) || ' — ' || v_student_name,
    p.description,
    p.goal, p.sessions_per_week, p.duration_weeks,
    false,
    p.created_by, p.plan_type, p.eval_type, p.eval_method,
    p.has_activation, p.eval_tags, v_old_plan_id, p.completion_message,
    p.optional_days
  FROM public.plans p
  WHERE p.id = v_old_plan_id;

  SELECT COALESCE(jsonb_object_agg(id::text, gen_random_uuid()::text), '{}'::jsonb)
    INTO v_block_map
    FROM public.plan_blocks
   WHERE plan_id = v_old_plan_id;

  INSERT INTO public.plan_blocks (
    id, plan_id, section, block_type, order_index, title, notes,
    aerobic_format, aerobic_total_minutes, aerobic_intensity,
    aerobic_work_seconds, aerobic_rest_seconds, aerobic_rounds,
    aerobic_expected_sensation, circuit_type, circuit_work_seconds,
    circuit_rest_seconds, circuit_rounds, circuit_total_minutes,
    circuit_intensity, aerobic_zone, default_pct_1rm,
    circuit_round_rest_seconds, circuit_round_rest_unit
  )
  SELECT
    (v_block_map->>(pb.id::text))::uuid,
    v_new_plan_id,
    pb.section, pb.block_type, pb.order_index, pb.title, pb.notes,
    pb.aerobic_format, pb.aerobic_total_minutes, pb.aerobic_intensity,
    pb.aerobic_work_seconds, pb.aerobic_rest_seconds, pb.aerobic_rounds,
    pb.aerobic_expected_sensation, pb.circuit_type, pb.circuit_work_seconds,
    pb.circuit_rest_seconds, pb.circuit_rounds, pb.circuit_total_minutes,
    pb.circuit_intensity, pb.aerobic_zone, pb.default_pct_1rm,
    pb.circuit_round_rest_seconds, pb.circuit_round_rest_unit
  FROM public.plan_blocks pb
  WHERE pb.plan_id = v_old_plan_id;

  SELECT COALESCE(jsonb_object_agg(id::text, gen_random_uuid()::text), '{}'::jsonb)
    INTO v_ex_map
    FROM public.plan_exercises
   WHERE plan_id = v_old_plan_id;

  INSERT INTO public.plan_exercises (
    id, plan_id, exercise_id, section, block_label, order_index,
    suggested_sets, suggested_reps, suggested_weight, rest_time,
    suggested_pse, extra_notes, suggested_weights, block_id,
    exercise_mode, duration_seconds,
    weight_mode, unilateral,
    pct_1rm, rm_reference_exercise_id,
    eval_type, eval_method, expected_value, expected_unit, mandatory, instructions,
    week_targets
  )
  SELECT
    (v_ex_map->>(pe.id::text))::uuid,
    v_new_plan_id,
    pe.exercise_id, pe.section, pe.block_label, pe.order_index,
    pe.suggested_sets, pe.suggested_reps, pe.suggested_weight, pe.rest_time,
    pe.suggested_pse, pe.extra_notes, pe.suggested_weights,
    CASE
      WHEN pe.block_id IS NOT NULL AND v_block_map ? pe.block_id::text
        THEN (v_block_map->>(pe.block_id::text))::uuid
      ELSE NULL
    END,
    pe.exercise_mode, pe.duration_seconds,
    pe.weight_mode, pe.unilateral,
    pe.pct_1rm, pe.rm_reference_exercise_id,
    pe.eval_type, pe.eval_method, pe.expected_value, pe.expected_unit, pe.mandatory, pe.instructions,
    pe.week_targets
  FROM public.plan_exercises pe
  WHERE pe.plan_id = v_old_plan_id;

  UPDATE public.workout_logs wl
     SET plan_id = v_new_plan_id,
         plan_exercise_id = CASE
           WHEN wl.plan_exercise_id IS NOT NULL AND v_ex_map ? wl.plan_exercise_id::text
             THEN (v_ex_map->>(wl.plan_exercise_id::text))::uuid
           ELSE wl.plan_exercise_id
         END
   WHERE wl.student_id = v_student_id
     AND wl.plan_id = v_old_plan_id;

  UPDATE public.workout_sessions
     SET plan_id = v_new_plan_id
   WHERE student_id = v_student_id
     AND plan_id = v_old_plan_id;

  UPDATE public.workout_block_logs wbl
     SET plan_id = v_new_plan_id,
         plan_block_id = CASE
           WHEN wbl.plan_block_id IS NOT NULL AND v_block_map ? wbl.plan_block_id::text
             THEN (v_block_map->>(wbl.plan_block_id::text))::uuid
           ELSE wbl.plan_block_id
         END
   WHERE wbl.student_id = v_student_id
     AND wbl.plan_id = v_old_plan_id;

  UPDATE public.evaluation_results
     SET plan_id = v_new_plan_id
   WHERE student_id = v_student_id
     AND plan_id = v_old_plan_id;

  UPDATE public.plan_assignments
     SET plan_id = v_new_plan_id
   WHERE id = p_assignment_id;

  RETURN v_new_plan_id;
END;
$function$;
