-- v89 — Marcar como leídos mensajes puntuales (los que se ven en la tarjeta del ejercicio)
--
-- En Entrenar, la conversación de un ejercicio se abre sola cuando tiene mensajes
-- nuevos del otro lado. Al mostrarse, esos mensajes quedan leídos: si no, se
-- volvería a abrir cada vez que se entra. notes_mark_thread_read marca TODA la
-- conversación (es lo que hace el Chat al abrirse); acá se marcan solo los
-- mensajes que se vieron, así el Chat sigue avisando por los demás.
--
-- Mismas reglas que notes_mark_thread_read: la persona marca solo mensajes de la
-- coach compartidos, en su propio hilo; la coach, solo mensajes de la persona, en
-- hilos de sus personas. Los contadores de note_threads los recalcula el trigger
-- trg_notes_bump_thread_upd (AFTER UPDATE OF read_at_*).

CREATE OR REPLACE FUNCTION public.notes_mark_read(p_note_ids uuid[], p_as_role text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_marked integer := 0;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'notes_mark_read: requiere autenticación';
  END IF;
  IF p_as_role NOT IN ('coach', 'student') THEN
    RAISE EXCEPTION 'notes_mark_read: as_role debe ser coach o student';
  END IF;
  IF p_note_ids IS NULL OR array_length(p_note_ids, 1) IS NULL THEN
    RETURN 0;
  END IF;

  IF p_as_role = 'student' THEN
    UPDATE public.notes n
       SET read_at_student = now()
      FROM public.note_threads nt
     WHERE n.id = ANY (p_note_ids)
       AND nt.id = n.thread_id
       AND nt.student_id = v_caller
       AND n.author_role = 'coach'
       AND n.visibility = 'shared'
       AND n.read_at_student IS NULL
       AND n.deleted_at IS NULL;
  ELSE
    UPDATE public.notes n
       SET read_at_coach = now()
      FROM public.note_threads nt
     WHERE n.id = ANY (p_note_ids)
       AND nt.id = n.thread_id
       AND nt.coach_id = v_caller
       AND public.is_coach_of(nt.student_id)
       AND n.author_role = 'student'
       AND n.read_at_coach IS NULL
       AND n.deleted_at IS NULL;
  END IF;
  GET DIAGNOSTICS v_marked = ROW_COUNT;
  RETURN v_marked;
END;
$$;

REVOKE ALL ON FUNCTION public.notes_mark_read(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notes_mark_read(uuid[], text) TO authenticated;
