-- v84 — Bibliotecas de ejercicios compartidas (etapa 1)
-- Diseño: doc del proyecto claude/plan-bibliotecas-compartidas.md (decisiones de Franco 2026-12-01).
--
-- Reemplaza el modelo v62/v72 "biblioteca base de Anto + pedir acceso":
--   * Cada coach tilda "comparto mi biblioteca" (profiles.library_shared). Abierta a
--     cualquier lector apenas la tilda, sin pedido.
--   * "Acepto sugerencias" (profiles.library_accepts_suggestions) queda guardado acá;
--     las sugerencias en sí llegan en la etapa 2.
--   * Lectores: coaches y personas sin coach. Personas CON coach siguen viendo solo
--     los ejercicios de sus planes.
--   * Lo que crea una persona (role student) es siempre compartido.
--   * Solo el dueño modifica (owner_manage_own_exercises, sin cambios).
--   * Dejar de compartir no rompe planes ajenos: my_plan_exercise_ids() sigue en la policy.
-- catalog_access_requests estaba vacía y no había avisos catalog_access_*: no se pierde nada.

-- 1. Interruptores --------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS library_shared boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS library_accepts_suggestions boolean NOT NULL DEFAULT false;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_library_suggestions_need_shared;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_library_suggestions_need_shared
  CHECK (NOT library_accepts_suggestions OR library_shared);

-- Apagar "compartir" apaga "acepto sugerencias" (en vez de reventar por el CHECK).
CREATE OR REPLACE FUNCTION public.fn_profiles_library_flags()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF NOT NEW.library_shared THEN
    NEW.library_accepts_suggestions := false;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_profiles_library_flags ON public.profiles;
CREATE TRIGGER trg_profiles_library_flags
  BEFORE INSERT OR UPDATE OF library_shared, library_accepts_suggestions ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_profiles_library_flags();

-- Anto (dueña de la base v62) arranca con los dos activados (acordado con ella, Franco 2026-12-01).
-- Sin tocar updated_at (GUC de mantenimiento, v46).
SELECT set_config('app.bulk_maintenance', 'on', true);
UPDATE public.profiles p
   SET library_shared = true, library_accepts_suggestions = true
  FROM public.catalog_settings s
 WHERE s.id AND p.id = s.base_owner_id;
SELECT set_config('app.bulk_maintenance', 'off', true);

-- 2. Quién aporta y quién lee ----------------------------------------------------
-- Conjunto calculado una vez por consulta (lección v62b/v70: nada de secdef por fila).
CREATE OR REPLACE FUNCTION public.shared_library_owner_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT id FROM public.profiles WHERE library_shared OR role = 'student';
$$;

-- Misma firma que v62 (la usa free_plan_exercise).
CREATE OR REPLACE FUNCTION public.catalog_contributes(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles
                  WHERE id = p_user AND (library_shared OR role = 'student'));
$$;

CREATE OR REPLACE FUNCTION public.catalog_reader(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles
                  WHERE id = p_user
                    AND (role = 'coach'
                         OR (role = 'student' AND (coach_id IS NULL OR coach_id = p_user))));
$$;

REVOKE ALL ON FUNCTION public.shared_library_owner_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shared_library_owner_ids() TO authenticated;

DROP POLICY IF EXISTS select_visible_exercises ON public.exercises;
CREATE POLICY select_visible_exercises ON public.exercises
  FOR SELECT TO authenticated
  USING (
    created_by = (SELECT auth.uid())
    OR ((SELECT public.catalog_reader((SELECT auth.uid())))
        AND created_by IN (SELECT public.shared_library_owner_ids()))
    OR id IN (SELECT public.my_plan_exercise_ids())
  );

-- 3. Bibliotecas que veo, para etiquetar y filtrar ------------------------------
-- La RLS de profiles no deja leer el perfil de otro coach. Las personas no se
-- nombran: aparecen agrupadas como "comunidad" (owner_id NULL).
CREATE OR REPLACE FUNCTION public.shared_libraries()
RETURNS TABLE (owner_id uuid, name text, kind text, accepts_suggestions boolean,
               shared boolean, exercise_count integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH me AS (SELECT auth.uid() AS uid),
  visible AS (
    SELECT e.created_by
      FROM public.exercises e, me
     WHERE e.created_by IS NOT NULL
       AND e.created_by <> me.uid
       AND e.archived_at IS NULL
       AND ((public.catalog_reader(me.uid)
             AND e.created_by IN (SELECT public.shared_library_owner_ids()))
            OR e.id IN (SELECT public.my_plan_exercise_ids()))
  )
  SELECT CASE WHEN p.role = 'student' THEN NULL ELSE p.id END,
         CASE WHEN p.role = 'student' THEN NULL ELSE p.name END,
         CASE WHEN p.role = 'student' THEN 'community' ELSE 'coach' END,
         bool_and(p.role <> 'student' AND p.library_accepts_suggestions),
         bool_and(p.role = 'student' OR p.library_shared),
         count(*)::integer
    FROM visible v JOIN public.profiles p ON p.id = v.created_by
   GROUP BY 1, 2, 3
   ORDER BY 3, 2;
$$;
REVOKE ALL ON FUNCTION public.shared_libraries() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shared_libraries() TO authenticated;

-- 4. Retiro del modelo "pedir acceso" (v62/v72) ----------------------------------
DROP FUNCTION IF EXISTS public.request_catalog_access();
DROP FUNCTION IF EXISTS public.decide_catalog_access(uuid, boolean);
DROP FUNCTION IF EXISTS public.catalog_requests_for_owner();
DROP FUNCTION IF EXISTS public.my_catalog_access();
DROP FUNCTION IF EXISTS public.can_see_exercise(uuid, uuid);
DROP TABLE IF EXISTS public.catalog_access_requests;
DROP FUNCTION IF EXISTS public.base_catalog_owner();
DROP TABLE IF EXISTS public.catalog_settings;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (type = ANY (ARRAY[
  'plan_assigned','activity_update','session_completed','plan_expiring','stagnation_alert',
  'coach_comment','weekly_summary','schema_health_alert','student_note','form_submitted',
  'plan_updated','profile_change','evaluation_completed','week_completed','plan_completed',
  'personal_best_voided','exercise_unclear','coach_link_request','coach_link_accepted',
  'coach_link_rejected'
]::text[]));
