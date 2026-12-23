-- v94: una nota privada de la coach no mueve la conversación en el Chat.
--
-- Antes, crear o editar una nota coach_private actualizaba
-- note_threads.last_message_at, y la conversación subía al tope de la lista
-- del Chat sin que hubiera un mensaje nuevo. Con la nota privada del check-in
-- (v93) eso pasa cada vez que la coach anota algo en la tabla de la semana.
--
-- Cambio: last_message_at solo se mueve con notas que la persona puede ver.
-- El resto de la función (contadores de no leídos) queda igual que en producción.

CREATE OR REPLACE FUNCTION public.notes_bump_thread()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'INSERT' then
    update public.note_threads
       set last_message_at = case when new.source_note_id is null and new.visibility <> 'coach_private'
                                    then new.created_at else last_message_at end,
           updated_at      = now(),
           unread_for_student = unread_for_student
                              + case when new.author_role='coach' and new.visibility='shared'
                                          and new.deleted_at is null and new.read_at_student is null
                                          and new.source_note_id is null then 1 else 0 end,
           unread_for_coach   = unread_for_coach
                              + case when new.author_role='student' and new.deleted_at is null
                                          and new.read_at_coach is null then 1 else 0 end
     where id = new.thread_id;

  elsif tg_op = 'UPDATE' then
    if old.read_at_coach is null and new.read_at_coach is not null
       and new.author_role='student' and new.deleted_at is null then
      update public.note_threads
         set unread_for_coach = greatest(unread_for_coach - 1, 0), updated_at = now()
       where id = new.thread_id;
    end if;

    if old.read_at_coach is not null and new.read_at_coach is null
       and new.author_role='student' and new.deleted_at is null then
      update public.note_threads
         set unread_for_coach = unread_for_coach + 1, updated_at = now()
       where id = new.thread_id;
    end if;

    if old.read_at_student is null and new.read_at_student is not null
       and new.author_role='coach' and new.visibility='shared' and new.deleted_at is null then
      update public.note_threads
         set unread_for_student = greatest(unread_for_student - 1, 0), updated_at = now()
       where id = new.thread_id;
    end if;

    if old.read_at_student is not null and new.read_at_student is null
       and new.author_role='coach' and new.visibility='shared' and new.deleted_at is null then
      update public.note_threads
         set unread_for_student = unread_for_student + 1, updated_at = now()
       where id = new.thread_id;
    end if;

    if old.deleted_at is null and new.deleted_at is not null then
      if new.author_role = 'student' and new.read_at_coach is null then
        update public.note_threads
           set unread_for_coach = greatest(unread_for_coach - 1, 0), updated_at = now()
         where id = new.thread_id;
      elsif new.author_role = 'coach' and new.visibility = 'shared'
            and new.read_at_student is null then
        update public.note_threads
           set unread_for_student = greatest(unread_for_student - 1, 0), updated_at = now()
         where id = new.thread_id;
      end if;
    end if;

    if old.body is distinct from new.body and new.deleted_at is null and new.source_note_id is null
       and new.visibility <> 'coach_private' then
      update public.note_threads
         set last_message_at = now(), updated_at = now()
       where id = new.thread_id;
    end if;
  end if;

  return new;
end;
$function$;
