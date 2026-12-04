-- v90 — Días opcionales del plan ("día extra")
--
-- Pedido de la coach (2026-12-04): en un plan de, por ejemplo, 2 días por
-- semana, poder sumar días OPCIONALES. Suman (se festejan y la coach se
-- entera) pero nunca restan: no entran en la adherencia semanal, la racha,
-- el cumplimiento ni los días previstos. Tampoco reemplazan a un día
-- obligatorio: la semana se cierra con los obligatorios.
--
-- 1. plans.optional_days jsonb — qué secciones de día son opcionales.
--    Forma: {"day_c": {"message": "texto"}, "day_d": {}}. Claves dentro de
--    day_a … day_g. message NULL o ausente = texto automático en el idioma
--    de la persona (igual criterio que completion_message).
-- 2. Las dos RPCs que clonan planes copian la columna (clonan con lista
--    EXPLÍCITA de columnas: una columna nueva hay que agregarla ahí).
-- 3. student_milestones: kind 'extra_day' (period_key = fecha YYYY-MM-DD,
--    uno por fecha aunque haya hecho dos días opcionales ese día).
-- 4. notifications: tipo 'extra_day_completed'. award_milestone lo crea;
--    si ya existía el aviso "registró actividad" de esa fecha lo transforma
--    en el lugar (como hace day_complete) y marca data.from_activity.
-- 5. revoke_milestone acepta 'extra_day': si el aviso venía de un
--    "registró actividad" lo devuelve a ese estado; si no, lo borra.
-- 6. Chat: el día extra aparece como evento (igual que día, semana y plan,
--    que desde v75 se ven en el chat y no en la campana). Se borra solo al
--    revocar el hito (chat_events.milestone_id ON DELETE CASCADE).

-- ── 1. Columna ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.valid_optional_days(j jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT jsonb_typeof(j) = 'object'
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_each(j) e
        WHERE e.key NOT IN ('day_a','day_b','day_c','day_d','day_e','day_f','day_g')
           OR jsonb_typeof(e.value) <> 'object'
           OR (e.value ? 'message'
               AND jsonb_typeof(e.value->'message') NOT IN ('string','null'))
           OR char_length(coalesce(e.value->>'message', '')) > 500
     )
$$;

ALTER TABLE public.plans
  ADD COLUMN IF NOT EXISTS optional_days jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.plans DROP CONSTRAINT IF EXISTS plans_optional_days_check;
ALTER TABLE public.plans
  ADD CONSTRAINT plans_optional_days_check CHECK (public.valid_optional_days(optional_days));

COMMENT ON COLUMN public.plans.optional_days IS
  'v90 — días opcionales: {"day_c": {"message": "..."}}. No cuentan para sessions_per_week ni para racha/cumplimiento.';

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
    circuit_intensity, aerobic_zone, default_pct_1rm
  )
  SELECT
    (v_block_map->>(pb.id::text))::uuid, v_new_plan_id,
    pb.section, pb.block_type, pb.order_index, pb.title, pb.notes,
    pb.aerobic_format, pb.aerobic_total_minutes, pb.aerobic_intensity,
    pb.aerobic_work_seconds, pb.aerobic_rest_seconds, pb.aerobic_rounds,
    pb.aerobic_expected_sensation, pb.circuit_type, pb.circuit_work_seconds,
    pb.circuit_rest_seconds, pb.circuit_rounds, pb.circuit_total_minutes,
    pb.circuit_intensity, pb.aerobic_zone, pb.default_pct_1rm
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
    eval_type, eval_method, expected_value, expected_unit, mandatory, instructions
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
    pe.eval_type, pe.eval_method, pe.expected_value, pe.expected_unit, pe.mandatory, pe.instructions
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
    circuit_intensity, aerobic_zone, default_pct_1rm
  )
  SELECT
    (v_block_map->>(pb.id::text))::uuid,
    v_new_plan_id,
    pb.section, pb.block_type, pb.order_index, pb.title, pb.notes,
    pb.aerobic_format, pb.aerobic_total_minutes, pb.aerobic_intensity,
    pb.aerobic_work_seconds, pb.aerobic_rest_seconds, pb.aerobic_rounds,
    pb.aerobic_expected_sensation, pb.circuit_type, pb.circuit_work_seconds,
    pb.circuit_rest_seconds, pb.circuit_rounds, pb.circuit_total_minutes,
    pb.circuit_intensity, pb.aerobic_zone, pb.default_pct_1rm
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
    eval_type, eval_method, expected_value, expected_unit, mandatory, instructions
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
    pe.eval_type, pe.eval_method, pe.expected_value, pe.expected_unit, pe.mandatory, pe.instructions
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

-- ── 3. Hitos: kind extra_day ─────────────────────────────────────────────
ALTER TABLE public.student_milestones DROP CONSTRAINT IF EXISTS student_milestones_kind_check;
ALTER TABLE public.student_milestones ADD CONSTRAINT student_milestones_kind_check
  CHECK (kind = ANY (ARRAY['day_complete','week_complete','plan_complete','personal_best',
                           'streak','streak_freeze_used','extra_day']));

ALTER TABLE public.student_milestones DROP CONSTRAINT IF EXISTS student_milestones_period_check;
ALTER TABLE public.student_milestones ADD CONSTRAINT student_milestones_period_check CHECK (
     (kind IN ('day_complete','extra_day') AND period_key ~ '^\d{4}-\d{2}-\d{2}$')
  OR (kind IN ('week_complete','streak_freeze_used') AND period_key ~ '^\d{4}-W\d{2}$')
  OR (kind = 'plan_complete' AND assignment_id IS NOT NULL AND period_key = assignment_id::text)
  OR (kind = 'personal_best' AND workout_log_id IS NOT NULL AND exercise_id IS NOT NULL
      AND period_key = workout_log_id::text)
  OR (kind = 'streak' AND period_key ~ '^streak-\d{4}-W\d{2}-\d+$')
);

-- ── 4. Tipo de aviso ─────────────────────────────────────────────────────
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (type = ANY (ARRAY[
  'plan_assigned','activity_update','session_completed','plan_expiring','stagnation_alert',
  'coach_comment','weekly_summary','schema_health_alert','student_note','form_submitted',
  'plan_updated','profile_change','evaluation_completed','week_completed','plan_completed',
  'personal_best_voided','exercise_unclear','coach_link_request','coach_link_accepted',
  'coach_link_rejected','exercise_suggestion_received','exercise_suggestion_decided',
  'extra_day_completed'
]));

CREATE OR REPLACE FUNCTION public.award_milestone(p_student_id uuid, p_kind text, p_period_key text, p_payload jsonb DEFAULT '{}'::jsonb, p_assignment_id uuid DEFAULT NULL::uuid, p_workout_log_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role        text := public.milestone_caller_role(p_student_id);
  v_period      text := p_period_key;
  v_exercise_id uuid;
  v_id          uuid;
  v_row         public.student_milestones;
  v_coach_id    uuid;
  v_name        text;
  v_plan_title  text;
  v_week_start  date;
  v_updated     int;
begin
  if v_role is null then
    raise exception 'sin permiso para registrar hitos de esta persona' using errcode = '42501';
  end if;

  if p_assignment_id is not null and not exists (
    select 1 from public.plan_assignments where id = p_assignment_id and student_id = p_student_id
  ) then
    raise exception 'la asignación no pertenece a esta persona' using errcode = '42501';
  end if;

  if p_kind = 'plan_complete' then
    if p_assignment_id is null then
      raise exception 'plan_complete requiere assignment_id' using errcode = '22023';
    end if;
    v_period := p_assignment_id::text;
  end if;

  if p_kind = 'personal_best' then
    select wl.exercise_id into v_exercise_id
      from public.workout_logs wl
     where wl.id = p_workout_log_id
       and wl.student_id = p_student_id
       and wl.completed is true
       and wl.status = 'done';
    if v_exercise_id is null then
      raise exception 'personal_best requiere un registro hecho de esta persona' using errcode = '22023';
    end if;
    v_period := p_workout_log_id::text;
  end if;

  insert into public.student_milestones (
    student_id, kind, period_key, assignment_id, workout_log_id, exercise_id,
    payload, created_by, celebrated_at
  ) values (
    p_student_id, p_kind, v_period, p_assignment_id,
    case when p_kind = 'personal_best' then p_workout_log_id end,
    v_exercise_id,
    coalesce(p_payload, '{}'::jsonb), auth.uid(),
    case when v_role = 'student' then now() end
  )
  on conflict (student_id, kind, period_key) do nothing
  returning id into v_id;

  if v_id is null then
    select * into v_row from public.student_milestones
     where student_id = p_student_id and kind = p_kind and period_key = v_period;
    return jsonb_build_object('is_new', false, 'id', v_row.id,
      'celebrated_at', v_row.celebrated_at, 'voided_at', v_row.voided_at);
  end if;

  if v_role = 'student' and p_kind in ('day_complete','week_complete','plan_complete','extra_day') then
    select coach_id, coalesce(nullif(trim(name), ''), email)
      into v_coach_id, v_name
      from public.profiles where id = p_student_id;

    if v_coach_id is not null then
      if p_kind = 'day_complete' then
        update public.notifications
           set type  = 'session_completed',
               title = v_name || ' completó su día',
               body  = 'Completó el entrenamiento del ' || to_char(v_period::date, 'DD/MM/YYYY') || '.',
               data  = data || jsonb_build_object('completed', true, 'milestone_id', v_id)
         where user_id = v_coach_id
           and type = 'activity_update'
           and data->>'student_id' = p_student_id::text
           and data->>'date' = v_period;
        get diagnostics v_updated = row_count;

        if v_updated = 0 and not exists (
          select 1 from public.notifications
           where user_id = v_coach_id and type = 'session_completed'
             and data->>'student_id' = p_student_id::text
             and data->>'date' = v_period
        ) then
          insert into public.notifications (user_id, type, title, body, data)
          values (v_coach_id, 'session_completed',
            v_name || ' completó su día',
            'Completó el entrenamiento del ' || to_char(v_period::date, 'DD/MM/YYYY') || '.',
            jsonb_build_object('student_id', p_student_id, 'student_name', v_name,
                               'date', v_period, 'completed', true, 'milestone_id', v_id));
        end if;

      elsif p_kind = 'extra_day' then
        -- v90: el día extra. Si esa fecha solo tenía el aviso "registró
        -- actividad", se transforma en el lugar (sin volver a no leído).
        update public.notifications
           set type  = 'extra_day_completed',
               title = v_name || ' completó su día extra',
               body  = 'Sumó un día opcional el ' || to_char(v_period::date, 'DD/MM/YYYY') || '.',
               data  = data || jsonb_build_object('milestone_id', v_id, 'from_activity', true)
                            || coalesce(p_payload, '{}'::jsonb)
         where user_id = v_coach_id
           and type = 'activity_update'
           and data->>'student_id' = p_student_id::text
           and data->>'date' = v_period;
        get diagnostics v_updated = row_count;

        if v_updated = 0 then
          insert into public.notifications (user_id, type, title, body, data)
          values (v_coach_id, 'extra_day_completed',
            v_name || ' completó su día extra',
            'Sumó un día opcional el ' || to_char(v_period::date, 'DD/MM/YYYY') || '.',
            jsonb_build_object('student_id', p_student_id, 'student_name', v_name,
                               'date', v_period, 'milestone_id', v_id)
              || coalesce(p_payload, '{}'::jsonb));
        end if;

      elsif p_kind = 'week_complete' then
        v_week_start := to_date(v_period, 'IYYY-"W"IW');
        insert into public.notifications (user_id, type, title, body, data)
        values (v_coach_id, 'week_completed',
          v_name || ' completó su semana',
          'Cumplió las sesiones previstas de la semana del '
            || to_char(v_week_start, 'DD/MM') || ' al ' || to_char(v_week_start + 6, 'DD/MM') || '.',
          jsonb_build_object('student_id', p_student_id, 'student_name', v_name,
                             'week', v_period, 'week_start', v_week_start, 'milestone_id', v_id));

      elsif p_kind = 'plan_complete' then
        select pl.title into v_plan_title
          from public.plan_assignments pa join public.plans pl on pl.id = pa.plan_id
         where pa.id = p_assignment_id;
        insert into public.notifications (user_id, type, title, body, data)
        values (v_coach_id, 'plan_completed',
          v_name || ' terminó su plan',
          coalesce('Cerró el plan «' || v_plan_title || '».', 'Cerró su plan.'),
          jsonb_build_object('student_id', p_student_id, 'student_name', v_name,
                             'assignment_id', p_assignment_id, 'plan_title', v_plan_title,
                             'milestone_id', v_id));
      end if;
    end if;
  end if;

  return jsonb_build_object('is_new', true, 'id', v_id,
    'celebrated_at', case when v_role = 'student' then now() end, 'voided_at', null);
end;
$function$;

-- ── 5. Revocar ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.revoke_milestone(p_student_id uuid, p_kind text, p_period_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role     text := public.milestone_caller_role(p_student_id);
  v_row      public.student_milestones;
  v_name     text;
begin
  if v_role is null then
    raise exception 'sin permiso para modificar hitos de esta persona' using errcode = '42501';
  end if;
  if p_kind not in ('day_complete', 'week_complete', 'plan_complete', 'extra_day') then
    raise exception 'tipo de hito no revocable: %', p_kind using errcode = '22023';
  end if;

  delete from public.student_milestones
   where student_id = p_student_id and kind = p_kind and period_key = p_period_key
  returning * into v_row;
  if v_row.id is null then
    return false;
  end if;

  if p_kind in ('day_complete', 'extra_day') then
    select coalesce(nullif(trim(name), ''), email) into v_name
      from public.profiles where id = p_student_id;
    update public.notifications
       set type  = 'activity_update',
           title = v_name || ' registró actividad hoy',
           body  = 'Tiene registros del ' || to_char(p_period_key::date, 'DD/MM/YYYY') || ' para revisar.',
           data  = (((data - 'completed') - 'milestone_id') - 'from_activity') - 'sections'
     where data->>'milestone_id' = v_row.id::text
       and (type = 'session_completed'
            or (type = 'extra_day_completed' and (data->>'from_activity')::boolean is true));
    delete from public.notifications
     where data->>'milestone_id' = v_row.id::text
       and type = 'extra_day_completed';
  else
    delete from public.notifications where data->>'milestone_id' = v_row.id::text;
  end if;

  return true;
end;
$function$;

-- ── 6. Chat ──────────────────────────────────────────────────────────────
ALTER TABLE public.chat_events DROP CONSTRAINT IF EXISTS chat_events_kind_check;
ALTER TABLE public.chat_events ADD CONSTRAINT chat_events_kind_check CHECK (kind = ANY (ARRAY[
  'day_complete','week_complete','plan_complete','personal_best',
  'exercise_unclear','exercise_skipped','wellbeing_note','extra_day'
]));

CREATE OR REPLACE FUNCTION public.fn_chat_event_from_milestone()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_thread  uuid;
  v_payload jsonb;
begin
  if tg_op = 'UPDATE' then
    if old.voided_at is distinct from new.voided_at then
      update public.chat_events
         set payload = payload || jsonb_build_object('voided', new.voided_at is not null, 'void_reason', new.void_reason)
       where milestone_id = new.id;
    end if;
    return new;
  end if;
  if new.kind not in ('day_complete','week_complete','plan_complete','personal_best','extra_day') then
    return new;
  end if;
  v_thread := public._chat_thread_for(new.student_id);
  if v_thread is null then return new; end if;
  v_payload := coalesce(new.payload, '{}'::jsonb) || jsonb_build_object('period_key', new.period_key);
  if new.kind = 'week_complete' then
    v_payload := v_payload || jsonb_build_object('variant', floor(random() * 6)::int);
  end if;
  insert into public.chat_events (
    thread_id, student_id, kind, milestone_id, workout_log_id, exercise_id, payload, occurred_at,
    read_at_coach, read_at_student
  ) values (
    v_thread, new.student_id, new.kind, new.id, new.workout_log_id, new.exercise_id, v_payload, new.created_at,
    now(),  -- v76: se ven en el chat pero no suman al número de la coach
    case when new.kind = 'week_complete' then null else now() end
  )
  on conflict do nothing;
  return new;
end;
$function$;

REVOKE ALL ON FUNCTION public.award_milestone(uuid, text, text, jsonb, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_milestone(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.award_milestone(uuid, text, text, jsonb, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_milestone(uuid, text, text) TO authenticated;
