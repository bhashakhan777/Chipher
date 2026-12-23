-- Add an explicit media type while preserving all existing audio calls.
alter table public.call_sessions
  add column if not exists call_type text;

update public.call_sessions
set call_type = 'audio'
where call_type is null;

alter table public.call_sessions
  alter column call_type set default 'audio',
  alter column call_type set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.call_sessions'::regclass
      and conname = 'call_sessions_call_type_check'
  ) then
    alter table public.call_sessions
      add constraint call_sessions_call_type_check
      check (call_type in ('audio', 'video'));
  end if;
end;
$$;

-- Include media type in the existing database-generated inbox broadcasts.
create or replace function public.broadcast_call_session_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  message jsonb;
begin
  message := jsonb_build_object(
    'id', new.id,
    'caller_id', new.caller_id,
    'callee_id', new.callee_id,
    'caller_username', new.caller_username,
    'callee_username', new.callee_username,
    'call_type', new.call_type,
    'status', new.status,
    'created_at', new.created_at,
    'ended_at', new.ended_at
  );
  if tg_op = 'INSERT' then
    perform realtime.send(message, 'incoming-call', 'chiper-call-inbox:' || new.callee_id::text, true);
  elsif new.status is distinct from old.status then
    perform realtime.send(message, 'call-update', 'chiper-call-inbox:' || new.caller_id::text, true);
    perform realtime.send(message, 'call-update', 'chiper-call-inbox:' || new.callee_id::text, true);
  end if;
  return new;
end;
$$;
