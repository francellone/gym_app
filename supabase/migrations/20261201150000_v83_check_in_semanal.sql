-- ============================================================
-- v83 — Check-in semanal automático (etapa 1) — Franco, 2026-12-01
-- ------------------------------------------------------------
-- Diseño: artifact "Check-in semanal automático" + memoria
-- areas/check-in-semanal.md. Decisiones de Franco y la coach:
--
--   • Cada coach configura UNA vez su check-in semanal y su formulario de
--     fin de plan (coach_auto_forms). Sin configurar, el check-in es solo la
--     pregunta fija. El fin de plan queda apagado hasta que elija plantilla.
--   • Pregunta fija "¿Cómo te sentiste esta semana?" (escala 1-5, id
--     weekly_feeling) SIEMPRE primera, para comparar cualquier semana con
--     cualquier otra. No vive en la plantilla: se agrega al armar el envío.
--   • La semana va de lunes a domingo en la zona horaria de cada persona
--     (profiles.timezone; sin dato, Córdoba).
--   • El check-in sale cuando completa los días de la semana (lo pide la app
--     al cerrar el último día: request_my_checkin) o el sábado desde las 17 h
--     (cron horario). La primera semana no se saltea.
--   • En la última semana del plan sale SOLO el fin de plan (con la pregunta
--     fija adentro). Si el plan venció sin plan nuevo, el fin de plan sale
--     igual y no caduca hasta que lo responda o le asignen otro plan.
--   • Un cierre mandado a mano ("Al terminar el plan") reemplaza al
--     automático de ese plan. Nunca llegan dos cierres.
--   • Nunca hay más de un check-in pendiente: al salir uno nuevo, el
--     anterior pasa a 'expired'.
--   • Nada se programa con fecha fija: el generador mira el plan cada vez.
--     Plan pausado, persona desactivada o modalidad "solo coach" → nada.
--
-- No notifica nada nuevo (el aviso del sábado al celular es la etapa 2).
-- ============================================================

-- 1. Perfil -----------------------------------------------------------------
alter table public.profiles
  add column if not exists timezone text,
  add column if not exists weekly_checkin_enabled boolean not null default true;

comment on column public.profiles.timezone is
  'v83: zona horaria IANA que informa el celular al abrir la app. Sin dato se usa America/Argentina/Cordoba.';
comment on column public.profiles.weekly_checkin_enabled is
  'v83: la coach puede apagar el check-in semanal para esta persona.';

-- 2. Configuración por coach ---------------------------------------------------
create table if not exists public.coach_auto_forms (
  coach_id             uuid primary key references public.profiles(id) on delete cascade,
  weekly_enabled       boolean not null default true,
  weekly_template_id   uuid references public.intake_form_templates(id) on delete set null,
  plan_end_template_id uuid references public.intake_form_templates(id) on delete set null,
  updated_at           timestamptz not null default now()
);

create index if not exists idx_caf_weekly_template on public.coach_auto_forms (weekly_template_id);
create index if not exists idx_caf_plan_end_template on public.coach_auto_forms (plan_end_template_id);

alter table public.coach_auto_forms enable row level security;

drop policy if exists coach_own_auto_forms on public.coach_auto_forms;
create policy coach_own_auto_forms on public.coach_auto_forms
  for all
  using ((select auth.uid()) = coach_id)
  with check (
    (select auth.uid()) = coach_id
    and (weekly_template_id is null or exists (
      select 1 from public.intake_form_templates t
       where t.id = weekly_template_id and t.coach_id = (select auth.uid()) and t.form_kind = 'follow_up'))
    and (plan_end_template_id is null or exists (
      select 1 from public.intake_form_templates t
       where t.id = plan_end_template_id and t.coach_id = (select auth.uid()) and t.form_kind = 'follow_up'))
  );

-- 3. Envíos -------------------------------------------------------------------
alter table public.intake_form_assignments
  add column if not exists period_start date,
  add column if not exists expired_at timestamptz;

comment on column public.intake_form_assignments.period_start is
  'v83: lunes de la semana (hora de la persona) a la que corresponde un envío automático.';

alter table public.intake_form_assignments
  drop constraint if exists intake_form_assignments_trigger_type_check;
alter table public.intake_form_assignments
  add constraint intake_form_assignments_trigger_type_check
  check (trigger_type in ('manual', 'on_week', 'on_plan_end', 'auto_weekly', 'auto_plan_end'));

alter table public.intake_form_assignments
  drop constraint if exists intake_form_assignments_status_check;
alter table public.intake_form_assignments
  add constraint intake_form_assignments_status_check
  check (status in ('scheduled', 'pending', 'in_progress', 'completed', 'expired'));

alter table public.intake_form_assignments
  drop constraint if exists intake_form_assignments_auto_period_check;
alter table public.intake_form_assignments
  add constraint intake_form_assignments_auto_period_check
  check (trigger_type not in ('auto_weekly', 'auto_plan_end')
         or (period_start is not null and plan_assignment_id is not null));

-- Un check-in por persona y semana; un cierre automático por plan.
create unique index if not exists uq_ifa_auto_weekly
  on public.intake_form_assignments (student_id, period_start)
  where trigger_type = 'auto_weekly';
create unique index if not exists uq_ifa_auto_plan_end
  on public.intake_form_assignments (plan_assignment_id)
  where trigger_type = 'auto_plan_end';

-- 4. Piezas del formulario --------------------------------------------------------
create or replace function public._checkin_anchor_question()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', 'weekly_feeling',
    'type', 'scale',
    'min', 1,
    'max', 5,
    'label', '¿Cómo te sentiste esta semana?',
    'minLabel', 'Muy mal',
    'maxLabel', 'Muy bien',
    'required', true,
    'editable', false,
    'removable', false,
    'anchor', true,
    'i18n', jsonb_build_object('en', jsonb_build_object(
      'label', 'How did you feel this week?',
      'minLabel', 'Very bad',
      'maxLabel', 'Very good'))
  )
$$;

create or replace function public._checkin_comment_question()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', 'weekly_comment',
    'type', 'textarea',
    'label', 'Comentario para tu coach (opcional)',
    'required', false,
    'editable', false,
    'removable', false,
    'i18n', jsonb_build_object('en', jsonb_build_object('label', 'A note for your coach (optional)'))
  )
$$;

-- Arma la copia que recibe la persona.
--   weekly   → una sola pantalla (skip_intro): pregunta fija + preguntas de la
--              plantilla (si hay) + comentario opcional.
--   plan_end → la plantilla tal cual, con la pregunta fija al principio del
--              primer módulo. NULL si no hay plantilla.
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
    select coalesce(jsonb_agg(q.q order by m.ord, m.i, q.qi), '[]'::jsonb)
      into v_qs
      from (
        select e.m, e.i, coalesce((e.m->>'order')::int, 0) as ord
          from jsonb_array_elements(coalesce(v_cfg->'modules', '[]'::jsonb)) with ordinality e(m, i)
         where coalesce((e.m->>'enabled')::boolean, true)
      ) m
      cross join lateral jsonb_array_elements(coalesce(m.m->'questions', '[]'::jsonb)) with ordinality q(q, qi)
     where coalesce(q.q->>'id', '') not in ('weekly_feeling', 'weekly_comment');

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

-- Zona horaria válida o Córdoba.
create or replace function public._valid_tz(p_tz text)
returns text
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_tz is null or btrim(p_tz) = '' then
    return 'America/Argentina/Cordoba';
  end if;
  perform now() at time zone p_tz;
  return p_tz;
exception when others then
  return 'America/Argentina/Cordoba';
end;
$$;

-- 5. Generador ---------------------------------------------------------------------
-- p_student NULL  → corrida del cron: solo genera a quien ya llegó al sábado
--                   17 h (o domingo) en su zona horaria.
-- p_student dado  → lo pide la app al cerrar el último día de la semana: se
--                   genera ya, si completó los días del plan esa semana.
-- Devuelve cuántos envíos creó.
create or replace function public.generate_auto_forms(
  p_student uuid default null,
  p_at timestamptz default now()  -- solo para probar: "ahora"
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  r         record;
  v_tz      text;
  v_now     timestamp;
  v_today   date;
  v_week    date;
  v_last    boolean;
  v_overdue boolean;
  v_pe      boolean;
  v_kind    text;
  v_tpl     uuid;
  v_snap    jsonb;
  v_id      uuid;
  v_count   int := 0;
begin
  -- Cierres de un plan que ya fue reemplazado por otro: caducan.
  update intake_form_assignments f
     set status = 'expired', expired_at = p_at
   where f.trigger_type = 'auto_plan_end'
     and f.status in ('pending', 'in_progress')
     and (p_student is null or f.student_id = p_student)
     and exists (select 1 from plan_assignments pa
                  where pa.id = f.plan_assignment_id and pa.status <> 'active')
     and exists (select 1 from plan_assignments pa2
                  where pa2.student_id = f.student_id
                    and pa2.status = 'active'
                    and coalesce(pa2.plan_type, 'training') <> 'evaluation'
                    and pa2.id is distinct from f.plan_assignment_id);

  for r in
    select s.id            as student_id,
           s.coach_id,
           s.timezone,
           s.weekly_checkin_enabled,
           coalesce(c.weekly_enabled, true) as weekly_enabled,
           wt.id           as weekly_template_id,
           pt.id           as plan_end_template_id,
           pa.id           as pa_id,
           pa.start_date,
           pa.expected_end_date,
           p.sessions_per_week
      from profiles s
      join lateral (
        select x.* from plan_assignments x
         where x.student_id = s.id
           and x.status = 'active'
           and coalesce(x.plan_type, 'training') <> 'evaluation'
         order by x.start_date desc, x.created_at desc
         limit 1
      ) pa on true
      join plans p on p.id = pa.plan_id
      left join coach_auto_forms c on c.coach_id = s.coach_id
      left join intake_form_templates wt
             on wt.id = c.weekly_template_id and wt.coach_id = s.coach_id
            and wt.form_kind = 'follow_up' and wt.is_active
      left join intake_form_templates pt
             on pt.id = c.plan_end_template_id and pt.coach_id = s.coach_id
            and pt.form_kind = 'follow_up' and pt.is_active
     where s.role = 'student'
       and s.active
       and s.coach_id is not null
       and coalesce(s.modality, 'online') <> 'coach_only'
       and (p_student is null or s.id = p_student)
  loop
    v_tz    := public._valid_tz(r.timezone);
    v_now   := p_at at time zone v_tz;
    v_today := v_now::date;
    v_week  := date_trunc('week', v_now)::date;   -- lunes

    continue when r.start_date is null or r.start_date > v_today;

    if p_student is null then
      -- Un plan que arranca el domingo no recibe check-in ese mismo día.
      continue when r.start_date > v_week + 5;
      -- Cron: sábado desde las 17 h, o domingo (por si el sábado no corrió).
      continue when not (
        (extract(isodow from v_now) = 6 and extract(hour from v_now) >= 17)
        or extract(isodow from v_now) = 7
      );
    else
      -- Pedido de la app: solo si completó los días del plan esta semana.
      continue when r.sessions_per_week is not null and (
        select count(distinct w.logged_date) from workout_sessions w
         where w.student_id = r.student_id
           and w.logged_date between v_week and v_week + 6
      ) < r.sessions_per_week;
    end if;

    -- Esta semana ya tuvo su envío automático.
    continue when exists (
      select 1 from intake_form_assignments f
       where f.student_id = r.student_id
         and f.period_start = v_week
         and f.trigger_type in ('auto_weekly', 'auto_plan_end'));

    -- "Última semana": la semana de calendario donde cae la mayor parte de
    -- los últimos 7 días del plan (fin - 3). Un plan que termina un lunes
    -- tiene su última semana en la anterior, no en la que empieza ese lunes.
    v_last    := r.expected_end_date is not null
                 and (r.expected_end_date - 3) between v_week and v_week + 6;
    v_overdue := r.expected_end_date is not null and (r.expected_end_date - 3) < v_week;
    v_pe      := exists (
      select 1 from intake_form_assignments f
       where f.plan_assignment_id = r.pa_id
         and f.trigger_type in ('auto_plan_end', 'on_plan_end'));

    if (v_last or v_overdue) and not v_pe and r.plan_end_template_id is not null then
      v_kind := 'plan_end';
      v_tpl  := r.plan_end_template_id;
    elsif v_last and v_pe then
      continue;  -- su cierre (manual o automático) ya cubre la última semana
    else
      continue when not (r.weekly_enabled and r.weekly_checkin_enabled);
      v_kind := 'weekly';
      v_tpl  := r.weekly_template_id;
    end if;

    v_snap := public._auto_form_snapshot(v_tpl, v_kind);
    continue when v_snap is null;

    v_id := null;
    insert into intake_form_assignments (
      coach_id, student_id, template_id, form_snapshot, form_kind,
      trigger_type, trigger_config, period_start, plan_assignment_id, status, sent_at
    ) values (
      r.coach_id, r.student_id, v_tpl, v_snap, 'follow_up',
      case v_kind when 'weekly' then 'auto_weekly' else 'auto_plan_end' end,
      jsonb_build_object(
        'week_start', v_week,
        'tz', v_tz,
        'source', case when p_student is null then 'schedule' else 'week_complete' end),
      v_week, r.pa_id, 'pending', p_at
    )
    on conflict do nothing
    returning id into v_id;

    if v_id is not null then
      v_count := v_count + 1;
      -- Nunca más de un check-in pendiente.
      update intake_form_assignments f
         set status = 'expired', expired_at = p_at
       where f.student_id = r.student_id
         and f.trigger_type = 'auto_weekly'
         and f.status in ('pending', 'in_progress')
         and f.period_start < v_week;
    end if;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.generate_auto_forms(uuid, timestamptz) from public, anon, authenticated;

-- 6. Lo que llama la app -----------------------------------------------------------
-- Al cerrar el último día de la semana. Genera si corresponde y devuelve el
-- check-in (o cierre) pendiente de quien llama, si hay uno.
create or replace function public.request_my_checkin()
returns table (assignment_id uuid, trigger_type text, period_start date)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return;
  end if;
  perform public.generate_auto_forms(v_uid, now());
  return query
    select f.id, f.trigger_type, f.period_start
      from intake_form_assignments f
     where f.student_id = v_uid
       and f.trigger_type in ('auto_weekly', 'auto_plan_end')
       and f.status in ('pending', 'in_progress')
     order by f.sent_at desc
     limit 1;
end;
$$;

revoke all on function public.request_my_checkin() from public, anon;
grant execute on function public.request_my_checkin() to authenticated;

-- El celular informa su zona horaria al abrir la app.
create or replace function public.set_my_timezone(p_tz text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or p_tz is null or length(p_tz) > 64 then
    return;
  end if;
  if public._valid_tz(p_tz) <> p_tz then
    return;  -- zona desconocida: se ignora
  end if;
  update profiles set timezone = p_tz
   where id = auth.uid() and timezone is distinct from p_tz;
end;
$$;

revoke all on function public.set_my_timezone(text) from public, anon;
grant execute on function public.set_my_timezone(text) to authenticated;

-- 7. Cron horario (minuto 7) ---------------------------------------------------------
select cron.unschedule(jobid) from cron.job where jobname = 'generate_auto_forms_hourly';
select cron.schedule('generate_auto_forms_hourly', '7 * * * *', $$select public.generate_auto_forms()$$);
