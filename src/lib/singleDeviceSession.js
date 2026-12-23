import { supabase } from "./supabase";

export function getAuthSessionId(session) {
  try {
    const tokenPayload = session?.access_token?.split(".")[1];
    if (!tokenPayload) return null;
    const normalized = tokenPayload.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    return typeof decoded.session_id === "string" ? decoded.session_id : null;
  } catch {
    return null;
  }
}

async function sendReplacementNotice(session) {
  await supabase.realtime.setAuth(session.access_token);
  const channel = supabase.channel(`chiper-session:${session.user.id}`, {
    config: { private: true },
  });

  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Realtime notification timed out.")), 8000);
      channel.subscribe((status, error) => {
        if (status === "SUBSCRIBED") {
          clearTimeout(timeout);
          resolve();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          clearTimeout(timeout);
          reject(error || new Error("Could not open the private session channel."));
        }
      });
    });

    const { error } = await channel.send({
      type: "broadcast",
      event: "session-replaced",
      payload: {
        sessionId: getAuthSessionId(session),
        issuedAt: Date.now(),
      },
    });
    if (error) throw error;
  } finally {
    await supabase.removeChannel(channel);
  }
}

export async function establishSingleDeviceSession(session) {
  if (!session?.user?.id || !session.access_token) {
    return { revoked: false, notified: false, error: new Error("Authenticated session is unavailable.") };
  }

  let error;
  try {
    ({ error } = await supabase.auth.signOut({ scope: "others" }));
  } catch (revokeError) {
    return { revoked: false, notified: false, error: revokeError };
  }
  if (error) return { revoked: false, notified: false, error };

  try {
    await sendReplacementNotice(session);
    return { revoked: true, notified: true, error: null };
  } catch (notificationError) {
    return { revoked: true, notified: false, error: notificationError };
  }
}

export function isTransientAuthError(error) {
  const message = String(error?.message || "").toLowerCase();
  return error?.status === 0 || error?.status >= 500 || error?.name === "AuthRetryableFetchError" || /network|fetch|timeout|timed out|offline|connection/.test(message);
}
