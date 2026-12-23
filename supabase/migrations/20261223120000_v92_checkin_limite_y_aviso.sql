-- v92 — Check-in semanal: límite firme de preguntas y aviso al celular
--
-- Por qué (2026-12-22): en las dos semanas cerradas respondió menos de una de
-- cada cuatro personas. El check-in salía con 12 preguntas (el tope pensado
-- era la fija + 4) y no avisaba al celular cuando salía.
--
-- Decisiones de Franco (2026-12-22/23):
--   * El límite lo pone la app, no la coach: la pregunta fija + hasta 4
--     propias + el comentario opcional.
--   * El check-in actual de la coach se recorta ahora (queda respaldado).
--   * Suena un aviso cuando el check-in o el fin de plan salen por horario
--     (sábado 17 h de cada persona). No suena cuando la persona acaba de
--     cerrar su último día: ahí ya tiene el botón en pantalla.
--
-- 1. notifications: tipo nuevo 'checkin_ready'.
-- 2. fn_push_policy: 'checkin_ready' suena para quien entrena.
-- 3. Disparador en intake_form_assignments que crea el aviso.
-- 4. _auto_form_snapshot: el semanal lleva como máximo 4 preguntas propias
--    (las primeras, en orden). Una condicional cuya pregunta madre quedó
--    afuera tampoco entra. Red de seguridad: la app ya no deja guardar más.
-- 5. Datos: recorte de la plantilla "Check In semanal" (respaldo previo en
--    backup_forms_20260817, kind = 'template').
--
-- Probada contra producción en una transacción que se deshace (2026-12-23):
-- simulando el sábado 26/12 17:30 salen 10 envíos, los semanales con 6
-- preguntas, 10 avisos en 'pending'; la segunda corrida no genera nada.

-- ── 1. Tipo de aviso ─────────────────────────────────────────────────────
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'plan_assigned','activity_update','session_completed','plan_expiring','stagnation_alert',
  'coach_comment','weekly_summary','schema_health_alert','student_note','form_submitted',
  'plan_updated','profile_change','evaluation_completed','week_completed','plan_completed',
  'personal_best_voided','exercise_unclear','coach_link_request','coach_link_accepted',
  'coach_link_rejected','exercise_suggestion_received','exercise_suggestion_decided',
  'extra_day_completed','checkin_ready'
]));

-- ── 2. Qué suena ─────────────────────────────────────────────────────────
create or replace function public.fn_push_policy(p_type text, p_role text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select
    -- a quien entrena
    p_type in ('coach_comment', 'plan_assigned', 'checkin_ready')
    -- al coach
    or (p_role = 'coach' and p_type in (
      'student_note',
      'form_submitted',
      'evaluation_completed',
      'coach_link_request',
      'exercise_unclear'
    ))
$$;

comment on function public.fn_push_policy(text, text) is
  'v81/v82/v92: única fuente de qué avisos van al celular, por tipo y rol de quien los recibe.';

-- ── 3. Aviso al salir el check-in por horario ────────────────────────────
-- El texto guardado es el de respaldo en español: la campana y el celular lo
-- resuelven en el idioma de la persona (notifications.types.checkin_ready).
create or replace function public.fn_notify_checkin_ready()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.trigger_type in ('auto_weekly', 'auto_plan_end')
     and new.status = 'pending'
     and coalesce(new.trigger_config->>'source', '') = 'schedule' then
    insert into public.notifications (user_id, type, title, body, data)
    values (
      new.student_id, 'checkin_ready',
      case new.trigger_type when 'auto_weekly' then 'Tu check-in de la semana está listo'
                            else 'Tu formulario de fin de plan está listo' end,
      case new.trigger_type when 'auto_weekly' then 'Te lleva un minuto.'
                            else 'Contale a tu coach cómo te fue con este plan.' end,
      jsonb_build_object('assignment_id', new.id, 'trigger_type', new.trigger_type,
                         'period_start', new.period_start, 'coach_id', new.coach_id));
  end if;
  return new;
exception when others then
  return new; -- el envío del check-in nunca se pierde por culpa del aviso
end;
$$;

revoke all on function public.fn_notify_checkin_ready() from public, anon, authenticated;

drop trigger if exists trg_notify_checkin_ready on public.intake_form_assignments;
create trigger trg_notify_checkin_ready
  after insert on public.intake_form_assignments
  for each row execute function public.fn_notify_checkin_ready();

-- ── 4. Tope de preguntas del semanal ─────────────────────────────────────
-- Cuerpo de v83 con un solo cambio: el bloque "weekly" corta en 4.
-- El 4 es WEEKLY_MAX_EXTRA_QUESTIONS en src/features/checkin/checkin.js.
create or replace function public._auto_form_snapshot(p_template uuid, p_kind text)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  v_cfg   jsonb;
  v_name  text;
  v_qs    jsonb;
  v_first bigint;
  v_mods  jsonb;
begin
  if p_template is not null then
    select t.config, t.name into v_cfg, v_name
      from intake_form_templates t where t.id = p_template;
  end if;

  if p_kind = 'weekly' then
    with ordered as (
      select q.q, row_number() over (order by m.ord, m.i, q.qi) as rn
        from (
          select e.m, e.i, coalesce((e.m->>'order')::int, 0) as ord
            from jsonb_array_elements(coalesce(v_cfg->'modules', '[]'::jsonb)) with ordinality e(m, i)
           where coalesce((e.m->>'enabled')::boolean, true)
        ) m
        cross join lateral jsonb_array_elements(coalesce(m.m->'questions', '[]'::jsonb)) with ordinality q(q, qi)
       where coalesce(q.q->>'id', '') not in ('weekly_feeling', 'weekly_comment')
    ),
    kept as (select o.q, o.rn from ordered o where o.rn <= 4)
    select coalesce(jsonb_agg(k.q order by k.rn), '[]'::jsonb)
      into v_qs
      from kept k
     where k.q->'conditional'->>'dependsOn' is null
        or k.q->'conditional'->>'dependsOn' = 'weekly_feeling'
        or k.q->'conditional'->>'dependsOn' in (select k2.q->>'id' from kept k2);

    return jsonb_build_object(
      'kind', 'follow_up',
      'version', 1,
      'auto', 'weekly',
      'skip_intro', true,
      'name', 'Check-in semanal',
      'name_i18n', jsonb_build_object('en', 'Weekly check-in'),
      'template_name', v_name,
      'modules', jsonb_build_array(jsonb_build_object(
        'id', 'auto_checkin',
        'order', 1,
        'enabled', true,
        'title', 'Check-in semanal',
        'i18n', jsonb_build_object('en', jsonb_build_object('title', 'Weekly check-in')),
        'questions', jsonb_build_array(public._checkin_anchor_question())
                     || v_qs
                     || jsonb_build_array(public._checkin_comment_question())
      ))
    );
  end if;

  -- plan_end
  if v_cfg is null then
    return null;
  end if;

  select e.i into v_first
    from jsonb_array_elements(coalesce(v_cfg->'modules', '[]'::jsonb)) with ordinality e(m, i)
   where coalesce((e.m->>'enabled')::boolean, true)
   order by coalesce((e.m->>'order')::int, 0), e.i
   limit 1;

  if v_first is null then
    v_mods := coalesce(v_cfg->'modules', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'id', 'auto_anchor', 'order', 0, 'enabled', true, 'title', 'Cierre',
      'questions', jsonb_build_array(public._checkin_anchor_question())));
  else
    select jsonb_agg(
             case when e.i = v_first then
               jsonb_set(e.m, '{questions}',
                 jsonb_build_array(public._checkin_anchor_question())
                 || coalesce((select jsonb_agg(x.q order by x.qi)
                                from jsonb_array_elements(coalesce(e.m->'questions', '[]'::jsonb))
                                     with ordinality x(q, qi)
                               where coalesce(x.q->>'id', '') <> 'weekly_feeling'), '[]'::jsonb))
             else e.m end
             order by e.i)
      into v_mods
      from jsonb_array_elements(v_cfg->'modules') with ordinality e(m, i);
  end if;

  return v_cfg || jsonb_build_object(
    'modules', v_mods,
    'auto', 'plan_end',
    'name', coalesce(nullif(v_cfg->>'name', ''), v_name)
  );
end;
$$;

-- ── 5. Recorte del check-in actual de la coach ───────────────────────────
-- Quedan: intensidad, recuperación, molestia y zona de la molestia (esta
-- última condicional). Salen: lo más difícil, progresos (+ "Otro"), qué tener
-- en cuenta (+ su texto) y esfuerzo aeróbico. El formulario mensual ya
-- pregunta lo mismo, salvo el esfuerzo aeróbico.
-- Para volver atrás: el config completo está en backup_forms_20260817.
insert into public.backup_forms_20260817 (kind, id, payload, backed_up_at)
select 'template', t.id, to_jsonb(t), now()
  from public.intake_form_templates t
 where t.id = '665da3d5-4f26-4b6d-9009-d4ee68f08c4d';

update public.intake_form_templates t
   set config = jsonb_set(t.config, '{modules}', (
         select jsonb_agg(
                  jsonb_set(m.m, '{questions}', coalesce((
                    select jsonb_agg(q.q order by q.qi)
                      from jsonb_array_elements(coalesce(m.m->'questions', '[]'::jsonb)) with ordinality q(q, qi)
                     where q.q->>'id' in ('q_custom_1796147875444','q_custom_1796148209208',
                                          'q_custom_1796148275096','q_custom_1796148319205')), '[]'::jsonb))
                  order by m.i)
           from jsonb_array_elements(t.config->'modules') with ordinality m(m, i))),
       updated_at = now()
 where t.id = '665da3d5-4f26-4b6d-9009-d4ee68f08c4d';
