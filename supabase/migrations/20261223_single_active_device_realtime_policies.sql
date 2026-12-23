-- Private Broadcast access for the current authenticated user's own session
-- channel. These policies are additive and leave existing CHiPER policies intact.
create policy "chiper_session_broadcast_receive_own_user"
on realtime.messages
for select
to authenticated
using (
  extension = 'broadcast'
  and realtime.topic() = 'chiper-session:' || auth.uid()::text
);

create policy "chiper_session_broadcast_send_own_user"
on realtime.messages
for insert
to authenticated
with check (
  extension = 'broadcast'
  and realtime.topic() = 'chiper-session:' || auth.uid()::text
);
