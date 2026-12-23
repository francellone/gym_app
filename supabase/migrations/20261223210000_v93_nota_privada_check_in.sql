-- v93 — Nota privada de la coach enlazada a un check-in
--
-- Pedido (2026-12-23): mientras lee un check-in en Seguimiento, la coach
-- quiere anotar algo solo para ella ("segunda semana con lumbar, bajar
-- carga"). Las notas privadas ya existían (visibility = 'coach_private'),
-- pero sueltas: no se podían atar a un formulario.
--
-- Decisión de Franco: enlazarla al check-in.
--
-- Regla de claves del proyecto: el hecho lleva su propia clave foránea, no
-- depende de context_id para saber de qué habla.
--
-- 1. notes.form_assignment_id → intake_form_assignments(id). Si el envío se
--    borra, la nota queda (SET NULL), como el resto de las claves de notes.
-- 2. context_type suma 'form_assignment'.
-- 3. notes_resolve_context completa la clave y la fecha (la semana del
--    check-in) y solo enlaza si el envío es de la persona del hilo.
--    Cuerpo tomado de producción el 2026-12-23, con ese único agregado.
--
-- No cambia permisos: la coach ya lee y escribe las notas de sus hilos, y
-- quien entrena nunca lee las privadas.

-- ── 1. Clave ─────────────────────────────────────────────────────────────
alter table public.notes
  add column if not exists form_assignment_id uuid
    references public.intake_form_assignments(id) on delete set null;

comment on column public.notes.form_assignment_id is
  'v93: formulario enviado sobre el que habla la nota (context_type = form_assignment). Lo completa notes_resolve_context.';

create index if not exists notes_form_assignment_idx
  on public.notes (form_assignment_id)
  where form_assignment_id is not null;

-- ── 2. Tipo de contexto ──────────────────────────────────────────────────
alter table public.notes drop constraint if exists notes_context_type_check;
alter table public.notes add constraint notes_context_type_check check (context_type = any (array[
  'chat_event','evaluation_result','evaluation_test','exercise','free','plan','plan_exercise',
  'session_day','workout_block_log','workout_log','form_assignment'
]));

-- ── 3. Resolución del contexto ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.notes_resolve_context()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_exercise_id  uuid;
  v_muscle_group text;
  v_block_type   text;
  v_note_date    date;
  v_plan_id      uuid;
  v_pe_id        uuid;
  v_log_id       uuid;
  v_section      text;
  v_session_id   uuid;
  v_event_id     uuid;
  v_form_id      uuid;
begin
  -- Claves derivadas: siempre las calcula la base (lo que mande el cliente se pisa)
  new.workout_log_id := null;
  new.workout_block_log_id := null;
  new.workout_session_id := null;
  new.chat_event_id := null;
  new.form_assignment_id := null;

  if new.context_type = 'free' then
    new.exercise_id := null;
    new.block_type  := null;
    new.plan_id := null; new.plan_exercise_id := null; new.plan_section := null;
    return new;

  elsif new.context_type = 'workout_log' then
    select wl.id, pe.exercise_id, pb.block_type, wl.logged_date, wl.plan_id, wl.plan_exercise_id
      into v_log_id, v_exercise_id, v_block_type, v_note_date, v_plan_id, v_pe_id
      from public.workout_logs wl
      left join public.plan_exercises pe on pe.id = wl.plan_exercise_id
      left join public.plan_blocks pb on pb.id = pe.block_id
     where wl.id = new.context_id;
    new.workout_log_id := v_log_id;
    new.plan_id := v_plan_id; new.plan_exercise_id := v_pe_id; new.plan_section := null;

  elsif new.context_type = 'workout_block_log' then
    select wbl.id, pb.block_type, wbl.logged_date, wbl.plan_id
      into v_log_id, v_block_type, v_note_date, v_plan_id
      from public.workout_block_logs wbl
      left join public.plan_blocks pb on pb.id = wbl.plan_block_id
     where wbl.id = new.context_id;
    new.workout_block_log_id := v_log_id;
    new.plan_id := v_plan_id; new.plan_exercise_id := null; new.plan_section := null;

  elsif new.context_type = 'plan_exercise' then
    select pe.exercise_id, pb.block_type, pe.plan_id into v_exercise_id, v_block_type, v_plan_id
      from public.plan_exercises pe
      left join public.plan_blocks pb on pb.id = pe.block_id
     where pe.id = new.context_id;
    new.plan_exercise_id := new.context_id;
    new.plan_id := v_plan_id; new.plan_section := null;

  elsif new.context_type = 'plan' then
    new.plan_id := new.context_id;
    new.plan_exercise_id := null;
    -- plan_section lo manda el cliente (chat_link_note)

  elsif new.context_type = 'evaluation_test' then
    select et.exercise_id into v_exercise_id
      from public.evaluation_test_responses etr
      join public.evaluation_tests et on et.id = etr.test_id
     where etr.id = new.context_id;
    new.plan_id := null; new.plan_exercise_id := null; new.plan_section := null;

  elsif new.context_type = 'evaluation_result' then
    select eval_date into v_note_date from public.evaluation_results where id = new.context_id;
    new.plan_id := null; new.plan_exercise_id := null; new.plan_section := null;

  elsif new.context_type = 'session_day' then
    -- v78: el día entrenado (observación al cerrar el día). El día del plan
    -- (plan_section) lo manda el cliente.
    select ws.id, ws.plan_id, ws.logged_date into v_session_id, v_plan_id, v_note_date
      from public.workout_sessions ws
     where ws.id = new.context_id;
    new.workout_session_id := v_session_id;
    new.plan_id := v_plan_id; new.plan_exercise_id := null;

  elsif new.context_type = 'chat_event' then
    -- v78: respuesta a un evento del chat (semana completa, mejor marca, día).
    select ce.id, ce.exercise_id, (ce.occurred_at at time zone 'America/Argentina/Cordoba')::date, ce.workout_log_id
      into v_event_id, v_exercise_id, v_note_date, v_log_id
      from public.chat_events ce
     where ce.id = new.context_id;
    new.chat_event_id := v_event_id;
    new.workout_log_id := v_log_id;
    new.plan_id := null; new.plan_exercise_id := null; new.plan_section := null;

  elsif new.context_type = 'form_assignment' then
    -- v93: nota sobre un formulario enviado (el check-in semanal). Solo se
    -- enlaza si el envío es de la misma persona que el hilo.
    select a.id, coalesce(a.period_start, (a.sent_at at time zone 'America/Argentina/Cordoba')::date)
      into v_form_id, v_note_date
      from public.intake_form_assignments a
      join public.note_threads nt on nt.id = new.thread_id
     where a.id = new.context_id
       and a.student_id = nt.student_id;
    new.form_assignment_id := v_form_id;
    new.plan_id := null; new.plan_exercise_id := null; new.plan_section := null;

  elsif new.context_type = 'exercise' then
    v_exercise_id := new.context_id;
    new.plan_id := null; new.plan_exercise_id := null; new.plan_section := null;

  else
    new.plan_id := null; new.plan_exercise_id := null; new.plan_section := null;
  end if;

  if v_exercise_id is not null then
    select e.muscle_group into v_muscle_group from public.exercises e where e.id = v_exercise_id;
  end if;

  new.exercise_id  := v_exercise_id;
  new.muscle_group := v_muscle_group;
  new.block_type   := v_block_type;
  new.note_date    := v_note_date;
  return new;
end;
$$;
