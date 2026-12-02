-- v85 — Sugerencias de cambio sobre ejercicios ajenos (bibliotecas compartidas, etapa 2)
-- Diseño: doc del proyecto claude/plan-bibliotecas-compartidas.md (decisiones de Franco 2026-12-01).
--
--   * Sugiere: un coach o una persona sin coach (catalog_reader), sobre un ejercicio que ve
--     y que no es suyo, si el dueño tiene library_accepts_suggestions.
--   * Campos: name, description, muscle_group, video_url, technique_notes, default_sets,
--     default_reps, default_weight, default_weight_mode, default_unilateral e
--     i18n.<es|en>.<name|description|technique_notes>. La imagen queda para la etapa 3.
--   * Una sola pendiente por autor y ejercicio: volver a sugerir la reemplaza.
--   * El dueño aprueba todo, una parte o nada. Si un campo cambió desde que se sugirió,
--     se marca como conflicto (lo muestra la bandeja); se aplica solo si el dueño lo elige.
--   * Avisos exercise_suggestion_received (al dueño) y exercise_suggestion_decided (al
--     autor). Solo campana: fn_push_policy no cambia.

-- 1. Tabla ------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.exercise_suggestions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exercise_id    uuid NOT NULL REFERENCES public.exercises(id) ON DELETE CASCADE,
  owner_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  author_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  proposed       jsonb NOT NULL CHECK (jsonb_typeof(proposed) = 'object' AND proposed <> '{}'::jsonb),
  base_snapshot  jsonb NOT NULL CHECK (jsonb_typeof(base_snapshot) = 'object'),
  message        text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 1 AND 1000),
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','approved','partially_approved','rejected','withdrawn')),
  applied_fields text[],
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  decided_at     timestamptz,
  decided_by     uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  decision_note  text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  CHECK (owner_id <> author_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS exercise_suggestions_one_pending
  ON public.exercise_suggestions (exercise_id, author_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS exercise_suggestions_owner_status
  ON public.exercise_suggestions (owner_id, status);
CREATE INDEX IF NOT EXISTS exercise_suggestions_author
  ON public.exercise_suggestions (author_id, created_at DESC);

ALTER TABLE public.exercise_suggestions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS exercise_suggestions_read_own ON public.exercise_suggestions;
CREATE POLICY exercise_suggestions_read_own ON public.exercise_suggestions
  FOR SELECT TO authenticated
  USING (author_id = (SELECT auth.uid()) OR owner_id = (SELECT auth.uid()));
-- Sin policies de escritura: todo pasa por las RPC de abajo.

-- 2. Campos sugeribles -------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.exercise_suggestion_key_ok(p_key text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT p_key IN ('name','description','muscle_group','video_url','technique_notes',
                   'default_sets','default_reps','default_weight','default_weight_mode',
                   'default_unilateral')
      OR p_key ~ '^i18n\.(es|en)\.(name|description|technique_notes)$';
$$;

-- Valor actual de un campo, como jsonb ('null' si está vacío).
CREATE OR REPLACE FUNCTION public.exercise_suggestion_value(p_ex public.exercises, p_key text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT coalesce(CASE p_key
    WHEN 'name'                THEN to_jsonb(p_ex.name)
    WHEN 'description'         THEN to_jsonb(p_ex.description)
    WHEN 'muscle_group'        THEN to_jsonb(p_ex.muscle_group)
    WHEN 'video_url'           THEN to_jsonb(p_ex.video_url)
    WHEN 'technique_notes'     THEN to_jsonb(p_ex.technique_notes)
    WHEN 'default_sets'        THEN to_jsonb(p_ex.default_sets)
    WHEN 'default_reps'        THEN to_jsonb(p_ex.default_reps)
    WHEN 'default_weight'      THEN to_jsonb(p_ex.default_weight)
    WHEN 'default_weight_mode' THEN to_jsonb(p_ex.default_weight_mode)
    WHEN 'default_unilateral'  THEN to_jsonb(p_ex.default_unilateral)
    ELSE p_ex.i18n #> string_to_array(substr(p_key, 6), '.')
  END, 'null'::jsonb);
$$;

-- Normaliza un valor propuesto: textos recortados ('' = vacío) y tipos validados.
CREATE OR REPLACE FUNCTION public.exercise_suggestion_normalize(p_key text, p_value jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public' AS $$
DECLARE v text;
BEGIN
  IF p_value IS NULL OR p_value = 'null'::jsonb THEN
    IF p_key IN ('name','default_weight_mode','default_unilateral') THEN
      RAISE EXCEPTION 'El campo % no puede quedar vacío', p_key USING ERRCODE = '22023';
    END IF;
    RETURN 'null'::jsonb;
  END IF;
  IF p_key = 'default_sets' THEN
    IF jsonb_typeof(p_value) = 'string' AND btrim(p_value #>> '{}') = '' THEN RETURN 'null'::jsonb; END IF;
    BEGIN
      v := p_value #>> '{}';
      IF v::int < 0 OR v::int > 50 THEN RAISE EXCEPTION 'fuera de rango'; END IF;
      RETURN to_jsonb(v::int);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Series sugeridas inválidas' USING ERRCODE = '22023';
    END;
  END IF;
  IF p_key = 'default_unilateral' THEN
    IF jsonb_typeof(p_value) <> 'boolean' THEN
      RAISE EXCEPTION 'Unilateral tiene que ser sí o no' USING ERRCODE = '22023';
    END IF;
    RETURN p_value;
  END IF;
  IF jsonb_typeof(p_value) <> 'string' THEN
    RAISE EXCEPTION 'Valor inválido para %', p_key USING ERRCODE = '22023';
  END IF;
  v := btrim(p_value #>> '{}');
  IF p_key = 'default_weight_mode' AND v NOT IN ('with_weight','barbell_only','bodyweight') THEN
    RAISE EXCEPTION 'Tipo de peso inválido' USING ERRCODE = '22023';
  END IF;
  IF p_key = 'name' AND v = '' THEN
    RAISE EXCEPTION 'El nombre no puede quedar vacío' USING ERRCODE = '22023';
  END IF;
  IF char_length(v) > 5000 THEN
    RAISE EXCEPTION 'Texto demasiado largo en %', p_key USING ERRCODE = '22023';
  END IF;
  RETURN CASE WHEN v = '' THEN 'null'::jsonb ELSE to_jsonb(v) END;
END $$;

-- 3. Sugerir ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.suggest_exercise_change(p_exercise uuid, p_proposed jsonb, p_message text)
RETURNS public.exercise_suggestions
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_me uuid := auth.uid();
  v_ex public.exercises;
  v_owner public.profiles;
  v_key text; v_val jsonb; v_cur jsonb;
  v_prop jsonb := '{}'::jsonb; v_base jsonb := '{}'::jsonb;
  v_row public.exercise_suggestions;
  v_existing uuid;
  v_author_name text;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'Requiere sesión' USING ERRCODE = '42501'; END IF;
  IF NOT public.catalog_reader(v_me) THEN
    RAISE EXCEPTION 'Solo coaches o personas sin coach pueden sugerir' USING ERRCODE = '42501';
  END IF;
  IF p_message IS NULL OR btrim(p_message) = '' THEN
    RAISE EXCEPTION 'Contá por qué sugerís el cambio' USING ERRCODE = '22023';
  END IF;
  IF p_proposed IS NULL OR jsonb_typeof(p_proposed) <> 'object' THEN
    RAISE EXCEPTION 'Sugerencia vacía' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_ex FROM public.exercises WHERE id = p_exercise;
  IF v_ex.id IS NULL
     OR NOT (public.catalog_contributes(v_ex.created_by)
             OR v_ex.id IN (SELECT public.my_plan_exercise_ids())) THEN
    RAISE EXCEPTION 'Ejercicio no disponible' USING ERRCODE = 'P0002';
  END IF;
  IF v_ex.created_by = v_me THEN
    RAISE EXCEPTION 'Es tuyo: editalo directamente' USING ERRCODE = '22023';
  END IF;
  IF v_ex.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'El ejercicio está archivado' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_owner FROM public.profiles WHERE id = v_ex.created_by;
  IF v_owner.id IS NULL OR v_owner.role <> 'coach' OR NOT v_owner.library_accepts_suggestions THEN
    RAISE EXCEPTION 'Quien creó este ejercicio no recibe sugerencias' USING ERRCODE = '42501';
  END IF;

  FOR v_key, v_val IN SELECT * FROM jsonb_each(p_proposed) LOOP
    IF NOT public.exercise_suggestion_key_ok(v_key) THEN
      RAISE EXCEPTION 'Campo no sugerible: %', v_key USING ERRCODE = '22023';
    END IF;
    v_val := public.exercise_suggestion_normalize(v_key, v_val);
    v_cur := public.exercise_suggestion_value(v_ex, v_key);
    IF v_val IS DISTINCT FROM v_cur THEN
      v_prop := v_prop || jsonb_build_object(v_key, v_val);
      v_base := v_base || jsonb_build_object(v_key, v_cur);
    END IF;
  END LOOP;
  IF v_prop = '{}'::jsonb THEN
    RAISE EXCEPTION 'No hay cambios respecto de lo que ya tiene' USING ERRCODE = '22023';
  END IF;

  -- Volver a sugerir reemplaza la pendiente (sin re-avisar).
  SELECT id INTO v_existing FROM public.exercise_suggestions
   WHERE exercise_id = v_ex.id AND author_id = v_me AND status = 'pending';
  IF v_existing IS NOT NULL THEN
    UPDATE public.exercise_suggestions
       SET proposed = v_prop, base_snapshot = v_base, message = btrim(p_message), updated_at = now()
     WHERE id = v_existing
    RETURNING * INTO v_row;
    RETURN v_row;
  END IF;

  INSERT INTO public.exercise_suggestions (exercise_id, owner_id, author_id, proposed, base_snapshot, message)
  VALUES (v_ex.id, v_ex.created_by, v_me, v_prop, v_base, btrim(p_message))
  RETURNING * INTO v_row;

  SELECT name INTO v_author_name FROM public.profiles WHERE id = v_me;
  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (v_ex.created_by, 'exercise_suggestion_received',
          coalesce(v_author_name, 'Alguien') || ' sugirió cambios en ' || v_ex.name,
          'Revisalos en Ejercicios → Sugerencias.',
          jsonb_build_object('suggestion_id', v_row.id, 'exercise_id', v_ex.id,
                             'exercise_name', v_ex.name, 'author_name', v_author_name,
                             'fields', (SELECT jsonb_agg(k) FROM jsonb_object_keys(v_prop) k)));
  RETURN v_row;
END $$;

-- 4. Retirar (autor) ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.withdraw_exercise_suggestion(p_id uuid)
RETURNS public.exercise_suggestions
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_row public.exercise_suggestions;
BEGIN
  UPDATE public.exercise_suggestions
     SET status = 'withdrawn', updated_at = now()
   WHERE id = p_id AND author_id = auth.uid() AND status = 'pending'
  RETURNING * INTO v_row;
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'No hay una sugerencia pendiente tuya con ese id' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_row;
END $$;

-- 5. Decidir (dueño) ---------------------------------------------------------------
-- p_fields vacío o NULL = rechazar. Aplica solo los campos elegidos.
CREATE OR REPLACE FUNCTION public.decide_exercise_suggestion(p_id uuid, p_fields text[], p_note text DEFAULT NULL)
RETURNS public.exercise_suggestions
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_s public.exercise_suggestions;
  v_ex public.exercises;
  v_fields text[] := coalesce(p_fields, ARRAY[]::text[]);
  v_key text; v_val jsonb; v_parts text[];
  v_i18n jsonb;
  v_total int; v_status text; v_owner_name text;
BEGIN
  SELECT * INTO v_s FROM public.exercise_suggestions WHERE id = p_id FOR UPDATE;
  IF v_s.id IS NULL OR v_s.owner_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'No hay una sugerencia para vos con ese id' USING ERRCODE = 'P0002';
  END IF;
  IF v_s.status <> 'pending' THEN
    RAISE EXCEPTION 'La sugerencia ya fue resuelta' USING ERRCODE = '22023';
  END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 1000 THEN
    RAISE EXCEPTION 'Nota demasiado larga' USING ERRCODE = '22023';
  END IF;
  FOREACH v_key IN ARRAY v_fields LOOP
    IF NOT (v_s.proposed ? v_key) THEN
      RAISE EXCEPTION 'El campo % no está en la sugerencia', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT * INTO v_ex FROM public.exercises WHERE id = v_s.exercise_id FOR UPDATE;
  IF cardinality(v_fields) > 0 THEN
    v_i18n := coalesce(v_ex.i18n, '{}'::jsonb);
    FOREACH v_key IN ARRAY v_fields LOOP
      IF v_key LIKE 'i18n.%' THEN
        v_parts := string_to_array(substr(v_key, 6), '.');
        v_val := v_s.proposed -> v_key;
        IF v_val = 'null'::jsonb THEN
          v_i18n := jsonb_set(v_i18n, ARRAY[v_parts[1]],
                              coalesce(v_i18n -> v_parts[1], '{}'::jsonb) - v_parts[2]);
        ELSE
          v_i18n := jsonb_set(v_i18n, ARRAY[v_parts[1]],
                              coalesce(v_i18n -> v_parts[1], '{}'::jsonb)
                                || jsonb_build_object(v_parts[2], v_val));
        END IF;
      END IF;
    END LOOP;

    UPDATE public.exercises e SET
      name                = CASE WHEN 'name' = ANY(v_fields)                THEN v_s.proposed->>'name' ELSE e.name END,
      description         = CASE WHEN 'description' = ANY(v_fields)         THEN v_s.proposed->>'description' ELSE e.description END,
      muscle_group        = CASE WHEN 'muscle_group' = ANY(v_fields)        THEN v_s.proposed->>'muscle_group' ELSE e.muscle_group END,
      video_url           = CASE WHEN 'video_url' = ANY(v_fields)           THEN v_s.proposed->>'video_url' ELSE e.video_url END,
      technique_notes     = CASE WHEN 'technique_notes' = ANY(v_fields)     THEN v_s.proposed->>'technique_notes' ELSE e.technique_notes END,
      default_sets        = CASE WHEN 'default_sets' = ANY(v_fields)        THEN (v_s.proposed->>'default_sets')::int ELSE e.default_sets END,
      default_reps        = CASE WHEN 'default_reps' = ANY(v_fields)        THEN v_s.proposed->>'default_reps' ELSE e.default_reps END,
      default_weight      = CASE WHEN 'default_weight' = ANY(v_fields)      THEN v_s.proposed->>'default_weight' ELSE e.default_weight END,
      default_weight_mode = CASE WHEN 'default_weight_mode' = ANY(v_fields) THEN v_s.proposed->>'default_weight_mode' ELSE e.default_weight_mode END,
      default_unilateral  = CASE WHEN 'default_unilateral' = ANY(v_fields)  THEN (v_s.proposed->>'default_unilateral')::boolean ELSE e.default_unilateral END,
      i18n                = v_i18n
     WHERE e.id = v_ex.id;
  END IF;

  SELECT count(*) INTO v_total FROM jsonb_object_keys(v_s.proposed);
  v_status := CASE WHEN cardinality(v_fields) = 0 THEN 'rejected'
                   WHEN cardinality(v_fields) >= v_total THEN 'approved'
                   ELSE 'partially_approved' END;
  UPDATE public.exercise_suggestions
     SET status = v_status, applied_fields = v_fields, decided_at = now(), decided_by = auth.uid(),
         decision_note = nullif(btrim(coalesce(p_note, '')), ''), updated_at = now()
   WHERE id = v_s.id
  RETURNING * INTO v_s;

  SELECT split_part(btrim(coalesce(name, '')), ' ', 1) INTO v_owner_name FROM public.profiles WHERE id = auth.uid();
  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (v_s.author_id, 'exercise_suggestion_decided',
          CASE v_status WHEN 'approved' THEN 'Aprobaron tu sugerencia en ' || v_ex.name
                        WHEN 'partially_approved' THEN 'Aprobaron parte de tu sugerencia en ' || v_ex.name
                        ELSE 'No aprobaron tu sugerencia en ' || v_ex.name END,
          coalesce(v_s.decision_note, ''),
          jsonb_build_object('suggestion_id', v_s.id, 'exercise_id', v_ex.id,
                             'exercise_name', v_ex.name, 'owner_name', v_owner_name,
                             'result', v_status, 'applied', cardinality(v_fields), 'total', v_total,
                             -- la campanita lleva a "Enviadas" solo si quien sugirió es coach
                             'author_is_coach', (SELECT role = 'coach' FROM public.profiles WHERE id = v_s.author_id)));
  RETURN v_s;
END $$;

-- 6. Listado para la bandeja y "Mis sugerencias" -------------------------------------
-- Trae nombres (la RLS de profiles no deja leerlos), el valor actual de cada campo
-- propuesto y cuáles cambiaron desde que se sugirió (conflictos).
CREATE OR REPLACE FUNCTION public.my_exercise_suggestions(p_as text)
RETURNS TABLE (id uuid, exercise_id uuid, exercise_name text, exercise_archived boolean,
               owner_id uuid, owner_name text, author_id uuid, author_name text,
               proposed jsonb, base_snapshot jsonb, current_values jsonb, conflicts text[],
               message text, status text, applied_fields text[], decision_note text,
               created_at timestamptz, updated_at timestamptz, decided_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT s.id, s.exercise_id, e.name, e.archived_at IS NOT NULL,
         s.owner_id, o.name, s.author_id, a.name,
         s.proposed, s.base_snapshot,
         (SELECT coalesce(jsonb_object_agg(k, public.exercise_suggestion_value(e, k)), '{}'::jsonb)
            FROM jsonb_object_keys(s.proposed) k),
         (SELECT coalesce(array_agg(k ORDER BY k), ARRAY[]::text[])
            FROM jsonb_object_keys(s.proposed) k
           WHERE s.status = 'pending'
             AND public.exercise_suggestion_value(e, k) IS DISTINCT FROM coalesce(s.base_snapshot -> k, 'null'::jsonb)),
         s.message, s.status, s.applied_fields, s.decision_note,
         s.created_at, s.updated_at, s.decided_at
    FROM public.exercise_suggestions s
    JOIN public.exercises e ON e.id = s.exercise_id
    LEFT JOIN public.profiles o ON o.id = s.owner_id
    LEFT JOIN public.profiles a ON a.id = s.author_id
   WHERE (p_as = 'owner' AND s.owner_id = (SELECT auth.uid()))
      OR (p_as = 'author' AND s.author_id = (SELECT auth.uid()))
   ORDER BY (s.status = 'pending') DESC, s.updated_at DESC
   LIMIT 200;
$$;

-- 7. Fusión: las pendientes del ejercicio fusionado se cierran ----------------------
CREATE OR REPLACE FUNCTION public.fn_exercise_suggestions_on_merge()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.merged_into_id IS NOT NULL AND OLD.merged_into_id IS NULL THEN
    UPDATE public.exercise_suggestions
       SET status = 'withdrawn', updated_at = now(),
           decision_note = 'El ejercicio se fusionó con otro.'
     WHERE exercise_id = NEW.id AND status = 'pending';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_exercise_suggestions_on_merge ON public.exercises;
CREATE TRIGGER trg_exercise_suggestions_on_merge
  AFTER UPDATE OF merged_into_id ON public.exercises
  FOR EACH ROW EXECUTE FUNCTION public.fn_exercise_suggestions_on_merge();

-- 8. Permisos ----------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.suggest_exercise_change(uuid, jsonb, text),
  public.withdraw_exercise_suggestion(uuid),
  public.decide_exercise_suggestion(uuid, text[], text),
  public.my_exercise_suggestions(text),
  public.exercise_suggestion_value(public.exercises, text),
  public.exercise_suggestion_normalize(text, jsonb),
  public.exercise_suggestion_key_ok(text),
  public.fn_exercise_suggestions_on_merge() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suggest_exercise_change(uuid, jsonb, text),
  public.withdraw_exercise_suggestion(uuid),
  public.decide_exercise_suggestion(uuid, text[], text),
  public.my_exercise_suggestions(text) TO authenticated;

-- 9. Tipos de aviso ----------------------------------------------------------------
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (type = ANY (ARRAY[
  'plan_assigned','activity_update','session_completed','plan_expiring','stagnation_alert',
  'coach_comment','weekly_summary','schema_health_alert','student_note','form_submitted',
  'plan_updated','profile_change','evaluation_completed','week_completed','plan_completed',
  'personal_best_voided','exercise_unclear','coach_link_request','coach_link_accepted',
  'coach_link_rejected','exercise_suggestion_received','exercise_suggestion_decided'
]::text[]));
