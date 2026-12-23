-- Each participant subscribes to two private topics for a call:
--   chiper-call:<call-id>:<own-user-id>  (required to publish Broadcasts)
--   chiper-call:<call-id>:<peer-user-id> (to receive the peer's Broadcasts)
-- Allow a call participant to read either participant-scoped topic, while the
-- existing send policy continues to require the topic UUID to equal auth.uid().
drop policy if exists "call signaling receive participant" on realtime.messages;

create policy "call signaling receive participant"
on realtime.messages for select to authenticated
using (
  extension = 'broadcast'
  and realtime.topic() ~ '^chiper-call:[0-9a-fA-F-]{36}:[0-9a-fA-F-]{36}$'
  and exists (
    select 1
    from public.call_sessions c
    where c.id::text = split_part(realtime.topic(), ':', 2)
      and (c.caller_id = (select auth.uid()) or c.callee_id = (select auth.uid()))
      and split_part(realtime.topic(), ':', 3) in (c.caller_id::text, c.callee_id::text)
      and c.status in ('ringing', 'active')
  )
);
