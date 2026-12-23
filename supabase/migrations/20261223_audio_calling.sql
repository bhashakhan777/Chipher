create table if not exists public.call_sessions (
  id uuid primary key default gen_random_uuid(),
  caller_id uuid not null references auth.users(id) on delete cascade,
  callee_id uuid not null references auth.users(id) on delete cascade,
  caller_username text not null check (char_length(caller_username) between 3 and 40),
  callee_username text not null check (char_length(callee_username) between 3 and 40),
  status text not null default 'ringing' check (status in ('ringing','active','rejected','cancelled','ended','failed','disconnected')),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  constraint call_sessions_distinct_users check (caller_id <> callee_id)
);

create index if not exists call_sessions_callee_recent_idx on public.call_sessions (callee_id, created_at desc);
create index if not exists call_sessions_caller_recent_idx on public.call_sessions (caller_id, created_at desc);
alter table public.call_sessions enable row level security;
revoke all on public.call_sessions from anon;
grant select, insert, update on public.call_sessions to authenticated;

create policy "call sessions participants can read"
on public.call_sessions for select to authenticated
using (caller_id = (select auth.uid()) or callee_id = (select auth.uid()));

create policy "authenticated caller creates own call"
on public.call_sessions for insert to authenticated
with check (caller_id = (select auth.uid()) and status = 'ringing');

create policy "participants can perform valid call transitions"
on public.call_sessions for update to authenticated
using (
  (caller_id = (select auth.uid()) and status in ('ringing','active'))
  or (callee_id = (select auth.uid()) and status in ('ringing','active'))
)
with check (
  (caller_id = (select auth.uid()) and status in ('ringing','cancelled','ended','failed','disconnected'))
  or (callee_id = (select auth.uid()) and status in ('active','rejected','ended','failed','disconnected'))
);

create or replace function public.enforce_call_session_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  allowed boolean := false;
begin
  if new.id <> old.id or new.caller_id <> old.caller_id or new.callee_id <> old.callee_id
    or new.caller_username <> old.caller_username or new.callee_username <> old.callee_username
    or new.created_at <> old.created_at then
    raise exception 'Call participants and identity fields cannot be changed';
  end if;
  if actor = old.caller_id then
    allowed := (old.status = 'ringing' and new.status in ('cancelled','failed'))
      or (old.status = 'active' and new.status in ('ended','failed','disconnected'));
  elsif actor = old.callee_id then
    allowed := (old.status = 'ringing' and new.status in ('active','rejected'))
      or (old.status = 'active' and new.status in ('ended','failed','disconnected'));
  end if;
  if not allowed then raise exception 'Invalid call state transition'; end if;
  if new.status in ('rejected','cancelled','ended','failed','disconnected') and new.ended_at is null then
    new.ended_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_call_session_transition() from public, anon, authenticated;
drop trigger if exists enforce_call_session_transition on public.call_sessions;
create trigger enforce_call_session_transition
before update on public.call_sessions
for each row execute function public.enforce_call_session_transition();

create or replace function public.set_verified_call_usernames()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select nullif(u.raw_user_meta_data ->> 'username', '') into new.caller_username
  from auth.users u where u.id = new.caller_id;
  select nullif(u.raw_user_meta_data ->> 'username', '') into new.callee_username
  from auth.users u where u.id = new.callee_id;
  if new.caller_username is null or new.callee_username is null then
    raise exception 'Both CHiPER users must have a verified username';
  end if;
  return new;
end;
$$;
revoke all on function public.set_verified_call_usernames() from public, anon, authenticated;
drop trigger if exists set_verified_call_usernames on public.call_sessions;
create trigger set_verified_call_usernames
before insert on public.call_sessions
for each row execute function public.set_verified_call_usernames();

-- Clients can receive their own inbox; only the database trigger sends inbox events.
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
    'id', new.id, 'caller_id', new.caller_id, 'callee_id', new.callee_id,
    'caller_username', new.caller_username, 'callee_username', new.callee_username,
    'status', new.status, 'created_at', new.created_at, 'ended_at', new.ended_at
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
revoke all on function public.broadcast_call_session_change() from public, anon, authenticated;

drop trigger if exists call_session_broadcast_change on public.call_sessions;
create trigger call_session_broadcast_change
after insert or update of status on public.call_sessions
for each row execute function public.broadcast_call_session_change();

create policy "call inbox receive own user"
on realtime.messages for select to authenticated
using (extension = 'broadcast' and realtime.topic() = 'chiper-call-inbox:' || (select auth.uid())::text);

create policy "call signaling receive participant"
on realtime.messages for select to authenticated
using (
  extension = 'broadcast'
  and realtime.topic() ~ '^chiper-call:[0-9a-fA-F-]{36}:[0-9a-fA-F-]{36}$'
  and exists (
    select 1 from public.call_sessions c
    where c.id::text = split_part(realtime.topic(), ':', 2)
      and (c.caller_id = (select auth.uid()) or c.callee_id = (select auth.uid()))
      and split_part(realtime.topic(), ':', 3) = case
        when c.caller_id = (select auth.uid()) then c.callee_id::text
        else c.caller_id::text
      end
      and c.status in ('ringing','active')
  )
);

create policy "call signaling send participant"
on realtime.messages for insert to authenticated
with check (
  extension = 'broadcast'
  and realtime.topic() ~ '^chiper-call:[0-9a-fA-F-]{36}:[0-9a-fA-F-]{36}$'
  and exists (
    select 1 from public.call_sessions c
    where c.id::text = split_part(realtime.topic(), ':', 2)
      and (c.caller_id = (select auth.uid()) or c.callee_id = (select auth.uid()))
      and split_part(realtime.topic(), ':', 3) = (select auth.uid())::text
      and c.status in ('ringing','active')
  )
);

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'call_sessions'
  ) then
    alter publication supabase_realtime add table public.call_sessions;
  end if;
end;
$$;
