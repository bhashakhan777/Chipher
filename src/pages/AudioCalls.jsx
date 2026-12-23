import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { AudioCallingService } from "../lib/audioCalling";
import "./AudioCalls.css";

function PhoneIcon({ end = false }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={end ? "M4 12.2c4.4 4.4 11.6 4.4 16 0l-3-3.1-3.1 2a13 13 0 0 1-3.8 0L7 9.1l-3 3.1Z" : "M7 3.5 4.5 5c-.7.4-.9 1.3-.7 2.1 1.4 6.2 6.2 11 12.4 12.4.8.2 1.7 0 2.1-.7l1.5-2.5-4.2-2.4-1.8 1.8a14 14 0 0 1-5.5-5.5l1.8-1.8L7 3.5Z"} /></svg>;
}

function MicIcon({ muted = false }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3Zm-6-4v1a6 6 0 0 0 12 0v-1M12 17v4m-4 0h8" />{muted && <path d="m4 4 16 16" />}</svg>;
}

function formatDuration(seconds) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

const terminalStatuses = new Set(["ended", "rejected", "cancelled", "failed", "disconnected"]);
const statusLabels = {
  idle: "Ready to call",
  ringing: "Calling",
  connecting: "Connecting",
  connected: "Connected",
  reconnecting: "Reconnecting",
  rejected: "Call rejected",
  cancelled: "Call cancelled",
  failed: "Call failed",
  disconnected: "Call disconnected",
  ended: "Call ended",
};

export default function AudioCalls({ active = false, userId = "" }) {
  const serviceRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const durationStartedAtRef = useRef(null);
  const [username, setUsername] = useState("");
  const [matches, setMatches] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [incoming, setIncoming] = useState(null);
  const [callState, setCallState] = useState({ status: "idle", call: null, message: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [showCallResult, setShowCallResult] = useState(false);

  useEffect(() => {
    let mounted = true;
    const service = new AudioCallingService({
      onState: (next) => {
        if (!mounted) return;
        if (next.status === "ringing") setShowCallResult(false);
        setCallState(next);
        if (next.status === "connected" && !durationStartedAtRef.current) durationStartedAtRef.current = Date.now();
        if (terminalStatuses.has(next.status)) {
          durationStartedAtRef.current = null;
          setSeconds(0);
          setMuted(false);
          setShowCallResult(true);
        }
      },
      onIncomingCall: (call) => { if (mounted) setIncoming(call); },
      onRemoteStream: (stream) => {
        if (!mounted || !remoteAudioRef.current) return;
        remoteAudioRef.current.srcObject = stream;
        if (stream) remoteAudioRef.current.play().catch(() => setError("Tap the page once to enable incoming audio."));
      },
      onError: (cause) => { if (mounted) setError(cause?.message || "The call could not continue."); },
    });
    serviceRef.current = service;
    service.startInbox().catch((cause) => { if (mounted) setError(cause.message || "Call notifications are unavailable."); });
    return () => {
      mounted = false;
      if (serviceRef.current === service) serviceRef.current = null;
      service.close();
    };
  }, []);

  useEffect(() => {
    const term = username.trim();
    if (!term) {
      setMatches([]);
      setSearching(false);
      setSearchError("");
      return undefined;
    }
    let current = true;
    setMatches([]);
    setSearching(true);
    setSearchError("");
    const timer = setTimeout(async () => {
      try {
        const { data, error: lookupError } = await supabase.rpc("search_chat_users", { search_term: term });
        if (lookupError) throw lookupError;
        if (current) {
          const seen = new Set();
          const rows = (Array.isArray(data) ? data : []).filter((row) => {
            const id = row?.id || row?.user_id;
            const name = row?.username;
            if (typeof id !== "string" || typeof name !== "string" || !/^[a-z0-9_]{3,24}$/i.test(name) || seen.has(id)) return false;
            seen.add(id);
            const currentId = userId || serviceRef.current?.user?.id;
            return !currentId || id.toLowerCase() !== currentId.toLowerCase();
          });
          setMatches(rows.slice(0, 12));
        }
      } catch (cause) {
        if (current) { setMatches([]); setSearchError(cause.message || "Unable to search CHiPER users."); }
      } finally {
        if (current) setSearching(false);
      }
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [username, userId]);

  useEffect(() => {
    if (!durationStartedAtRef.current || !["connected", "reconnecting"].includes(callState.status)) return undefined;
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - durationStartedAtRef.current) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [callState.status]);

  useEffect(() => {
    if (!showCallResult) return undefined;
    const timer = setTimeout(() => setShowCallResult(false), 6500);
    return () => clearTimeout(timer);
  }, [showCallResult, callState.status]);

  const run = async (action) => {
    setError("");
    setBusy(true);
    try { await action(); }
    catch (cause) { setError(cause.message || "The call action failed."); }
    finally { setBusy(false); }
  };

  const callActive = Boolean(callState.call) && !terminalStatuses.has(callState.status);
  const callPeerName = callState.call?.peerUsername || "CHiPER user";
  const callCanMute = ["connecting", "connected", "reconnecting"].includes(callState.status);
  const terminalLabel = callState.status === "cancelled" && callState.message?.includes("timed out") ? "No answer" : statusLabels[callState.status] || "Call ended";

  return <>
    {active && <main className="audio-calls-page">
      <header className="audio-calls-heading">
        <span className="call-eyebrow">CHiPER AUDIO</span>
        <h1>Audio calls</h1>
        <p>Find a CHiPER user by username and start a private audio call.</p>
      </header>

      <section className="call-search-panel" aria-labelledby="call-search-title">
        <div className="call-search-title-row"><div><h2 id="call-search-title">Find someone</h2><p>Search registered users by username.</p></div><span className="call-search-mark"><PhoneIcon /></span></div>
        <label className="call-search-label" htmlFor="call-username">Username</label>
        <div className="call-search-input-wrap"><span aria-hidden="true">@</span><input id="call-username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Search usernames" autoComplete="off" maxLength={24} disabled={busy || callActive} /></div>
        {searching && <p className="call-search-state" role="status">Searching CHiPER users…</p>}
        {searchError && <p className="call-error" role="alert">{searchError}</p>}
        {!searching && !searchError && username.trim() && matches.length === 0 && <p className="call-search-state">No matching users found.</p>}
        {matches.length > 0 && <ul className="call-user-results" aria-label="Matching CHiPER users">{matches.map((user) => {
          const id = user.id || user.user_id;
          return <li className="call-user-row" key={id}><span className="call-user-avatar">{user.username.slice(0, 1).toUpperCase()}</span><span className="call-user-name">@{user.username}</span><button className="call-user-action" type="button" disabled={busy || callActive || Boolean(incoming)} onClick={() => run(() => serviceRef.current.callUsername(user.username))}><PhoneIcon />Call</button></li>;
        })}</ul>}
      </section>

      {error && <p className="call-error call-page-error" role="alert">{error}</p>}
      <p className="call-privacy-note">Audio connects directly when network conditions allow. CHiPER does not claim end-to-end encrypted media.</p>
    </main>}

    <audio ref={remoteAudioRef} autoPlay playsInline />

    {incoming && !callActive && <div className="call-dialog-backdrop"><section className="call-dialog incoming-call-dialog" role="dialog" aria-modal="true" aria-labelledby="incoming-call-title">
      <span className="call-dialog-icon"><PhoneIcon /></span><span className="call-eyebrow">INCOMING AUDIO CALL</span>
      <h2 id="incoming-call-title">@{incoming.callerUsername}</h2><p>is calling you</p>
      {error && <p className="call-error" role="alert">{error}</p>}
      <div className="call-dialog-actions"><button className="call-reject" disabled={busy} onClick={() => run(() => serviceRef.current.rejectCall(incoming))}><PhoneIcon end />Reject</button><button className="call-accept" disabled={busy} onClick={() => run(() => serviceRef.current.acceptCall(incoming))}><PhoneIcon />Accept</button></div>
    </section></div>}

    {callActive && <aside className={`active-call-panel ${callState.status === "ringing" ? "is-ringing" : ""}`} aria-live="polite">
      <div className="active-call-summary"><span className="active-call-avatar"><PhoneIcon /></span><div className="active-call-info"><strong>@{callPeerName}</strong><span className="active-call-status"><i className={`call-status-dot ${callState.status}`} />{statusLabels[callState.status] || callState.status}{callState.status === "connected" || callState.status === "reconnecting" ? ` · ${formatDuration(seconds)}` : ""}</span></div></div>
      {callState.message && <p className="call-error" role="status">{callState.message}</p>}
      {error && <p className="call-error" role="alert">{error}</p>}
      <div className="active-call-actions">
        {callCanMute && <button className={`call-control ${muted ? "is-muted" : ""}`} onClick={() => run(async () => { const next = !muted; await serviceRef.current.setMuted(next); setMuted(next); })} aria-pressed={muted}><MicIcon muted={muted} /><span>{muted ? "Unmute" : "Mute"}</span></button>}
        <button className="call-control call-end-control" onClick={() => run(() => serviceRef.current.endCall(callState.status === "ringing" ? "cancelled" : "ended", true))}><PhoneIcon end /><span>{callState.status === "ringing" ? "Cancel call" : "End call"}</span></button>
      </div>
    </aside>}

    {showCallResult && !callActive && callState.call && <div className={`call-result-toast ${callState.status}`} role="status" aria-live="polite"><span className="call-result-symbol">{callState.status === "rejected" ? "×" : callState.status === "failed" ? "!" : "✓"}</span><div><strong>{terminalLabel}</strong><span>@{callState.call.peerUsername}{callState.message ? ` · ${callState.message}` : ""}</span></div><button type="button" aria-label="Dismiss call status" onClick={() => setShowCallResult(false)}>×</button></div>}
    {error && !active && !incoming && !callActive && <div className="call-feedback-toast" role="alert">{error}<button type="button" aria-label="Dismiss notification" onClick={() => setError("")}>×</button></div>}
  </>;
}
