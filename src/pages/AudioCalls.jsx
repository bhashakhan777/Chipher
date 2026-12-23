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

function CameraIcon({ off = false }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-1l5 3V5l-5 3V7a2 2 0 0 0-2-2Z" />{off && <path d="m4 4 16 16" />}</svg>;
}

function SwitchCameraIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7h-3l-2-2H9L7 7H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2Z" /><path d="M8 12a4 4 0 0 1 7-2l1 1m0-3v3h-3m3 1a4 4 0 0 1-7 2l-1-1m0 3v-3h3" /></svg>;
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

export default function AudioCalls({ active = false, userId = "", onServiceReady = () => {} }) {
  const serviceRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const localVideoRef = useRef(null);
  const durationStartedAtRef = useRef(null);
  const [username, setUsername] = useState("");
  const [matches, setMatches] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [incoming, setIncoming] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [remoteStreamRevision, setRemoteStreamRevision] = useState(0);
  const [callState, setCallState] = useState({ status: "idle", call: null, message: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [remoteCameraEnabled, setRemoteCameraEnabled] = useState(true);
  const [seconds, setSeconds] = useState(0);
  const [showCallResult, setShowCallResult] = useState(false);

  useEffect(() => {
    let mounted = true;
    const service = new AudioCallingService({
      onState: (next) => {
        if (!mounted) return;
        if (next.status === "ringing") setShowCallResult(false);
        if (next.call?.callType === "video" && ["ringing", "connecting"].includes(next.status)) {
          setCameraEnabled(true);
          setRemoteCameraEnabled(true);
        }
        setCallState(next);
        if (next.status === "connected" && !durationStartedAtRef.current) durationStartedAtRef.current = Date.now();
        if (terminalStatuses.has(next.status)) {
          durationStartedAtRef.current = null;
          setSeconds(0);
          setMuted(false);
          setCameraEnabled(true);
          setRemoteCameraEnabled(true);
          setShowCallResult(true);
        }
      },
      onIncomingCall: (call) => { if (mounted) setIncoming(call); },
      onLocalStream: (stream) => { if (mounted) setLocalStream(stream); },
      onRemoteStream: (stream) => { if (mounted) { setRemoteStream(stream); setRemoteStreamRevision((revision) => revision + 1); } },
      onRemoteCameraState: (enabled) => { if (mounted) setRemoteCameraEnabled(enabled); },
      onError: (cause) => { if (mounted) setError(cause?.message || "The call could not continue."); },
    });
    serviceRef.current = service;
    onServiceReady(service);
    service.startInbox().catch((cause) => { if (mounted) setError(cause.message || "Call notifications are unavailable."); });
    return () => {
      mounted = false;
      onServiceReady(null);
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

  const callActive = Boolean(callState.call) && !terminalStatuses.has(callState.status);
  const isVideoCall = callState.call?.callType === "video";
  const remoteHasVideo = Boolean(remoteStream?.getVideoTracks?.().some((track) => track.readyState !== "ended"));
  const localHasVideo = Boolean(localStream?.getVideoTracks?.().some((track) => track.readyState !== "ended"));
  const showRemoteVideo = isVideoCall && remoteHasVideo && remoteCameraEnabled;
  const showLocalVideo = isVideoCall && localHasVideo && cameraEnabled;

  useEffect(() => {
    const audio = remoteAudioRef.current;
    if (!audio) return undefined;
    audio.srcObject = remoteStream || null;
    if (remoteStream) audio.play().catch(() => setError("Tap once to enable incoming call audio."));
    return () => { if (audio.srcObject === remoteStream) audio.srcObject = null; };
  }, [remoteStream, remoteStreamRevision]);

  useEffect(() => {
    const video = remoteVideoRef.current;
    if (!video) return undefined;
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.srcObject = isVideoCall && remoteStream ? remoteStream : null;
    if (isVideoCall && remoteStream) video.play().catch(() => setError("Tap once to enable incoming video."));
    return () => { if (video.srcObject === remoteStream) video.srcObject = null; };
  }, [isVideoCall, remoteStream, remoteStreamRevision]);

  useEffect(() => {
    const video = localVideoRef.current;
    if (!video || !isVideoCall || !callActive || !localStream) return undefined;
    serviceRef.current?.attachLocalPreview(video).catch((cause) => setError(cause.message || "Could not start your local video preview."));
    return () => { video.srcObject = null; };
  }, [isVideoCall, callActive, localStream]);

  const run = async (action) => {
    setError("");
    setBusy(true);
    try { await action(); }
    catch (cause) { setError(cause.message || "The call action failed."); }
    finally { setBusy(false); }
  };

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
          return <li className="call-user-row" key={id}><span className="call-user-avatar">{user.username.slice(0, 1).toUpperCase()}</span><span className="call-user-name">@{user.username}</span><span className="call-user-actions"><button className="call-user-action" type="button" disabled={busy || callActive || Boolean(incoming)} onClick={() => run(() => serviceRef.current.callUsername(user.username, "audio"))}><PhoneIcon />Audio Call</button><button className="call-user-action call-user-video-action" type="button" disabled={busy || callActive || Boolean(incoming)} onClick={() => run(() => serviceRef.current.callUsername(user.username, "video"))}><CameraIcon />Video Call</button></span></li>;
        })}</ul>}
      </section>

      {error && <p className="call-error call-page-error" role="alert">{error}</p>}
      <p className="call-privacy-note">Audio connects directly when network conditions allow. CHiPER does not claim end-to-end encrypted media.</p>
    </main>}

    <audio ref={remoteAudioRef} autoPlay playsInline className="call-remote-audio" />

    {incoming && !callActive && <div className="call-dialog-backdrop"><section className="call-dialog incoming-call-dialog" role="dialog" aria-modal="true" aria-labelledby="incoming-call-title">
      <span className="call-dialog-icon">{incoming.callType === "video" ? <CameraIcon /> : <PhoneIcon />}</span><span className="call-eyebrow">INCOMING {incoming.callType === "video" ? "VIDEO" : "AUDIO"} CALL</span>
      <h2 id="incoming-call-title">@{incoming.callerUsername}</h2><p>is calling you</p>
      {error && <p className="call-error" role="alert">{error}</p>}
      <div className="call-dialog-actions"><button className="call-reject" disabled={busy} onClick={() => run(() => serviceRef.current.rejectCall(incoming))}><PhoneIcon end />Reject</button><button className="call-accept" disabled={busy} onClick={() => run(() => serviceRef.current.acceptCall(incoming))}><PhoneIcon />Accept</button></div>
    </section></div>}

    {callActive && !isVideoCall && <aside className={`active-call-panel ${callState.status === "ringing" ? "is-ringing" : ""}`} aria-live="polite">
      <div className="active-call-summary"><span className="active-call-avatar"><PhoneIcon /></span><div className="active-call-info"><strong>@{callPeerName}</strong><span className="active-call-status"><i className={`call-status-dot ${callState.status}`} />{statusLabels[callState.status] || callState.status}{callState.status === "connected" || callState.status === "reconnecting" ? ` · ${formatDuration(seconds)}` : ""}</span></div></div>
      {callState.message && <p className="call-error" role="status">{callState.message}</p>}
      {error && <p className="call-error" role="alert">{error}</p>}
      <div className="active-call-actions">
        {callCanMute && <button className={`call-control ${muted ? "is-muted" : ""}`} onClick={() => run(async () => { const next = !muted; await serviceRef.current.setMuted(next); setMuted(next); })} aria-pressed={muted}><MicIcon muted={muted} /><span>{muted ? "Unmute" : "Mute"}</span></button>}
        <button className="call-control call-end-control" onClick={() => run(() => serviceRef.current.endCall(callState.status === "ringing" ? "cancelled" : "ended", true))}><PhoneIcon end /><span>{callState.status === "ringing" ? "Cancel call" : "End call"}</span></button>
      </div>
    </aside>}

    {callActive && isVideoCall && <main className="video-call-stage" aria-label="Video call">
      <div className="video-call-remote">
        <video ref={remoteVideoRef} className={showRemoteVideo ? "video-call-remote-media is-visible" : "video-call-remote-media"} autoPlay playsInline muted />
        {!showRemoteVideo && <div className="video-call-placeholder"><span className="video-placeholder-icon"><CameraIcon off={!remoteCameraEnabled} /></span><strong>{remoteCameraEnabled ? "Waiting for video" : "Their camera is off"}</strong><span>{remoteCameraEnabled ? "Video will appear when it is available." : `@${callPeerName} turned their camera off.`}</span></div>}
        <header className="video-call-topbar"><div><strong>@{callPeerName}</strong><span><i className={`call-status-dot ${callState.status}`} />{statusLabels[callState.status] || callState.status}{callState.status === "connected" || callState.status === "reconnecting" ? ` · ${formatDuration(seconds)}` : ""}</span></div><span className="video-call-type">Video call</span></header>
      </div>

      <aside className={`video-call-local ${showLocalVideo ? "has-local-video" : ""}`} aria-label="Your camera preview">
        <video ref={localVideoRef} className="video-call-local-media" autoPlay playsInline muted />
        {!showLocalVideo && <div className="video-local-placeholder"><CameraIcon off={!cameraEnabled} /><span>{cameraEnabled ? "Camera unavailable" : "Your camera is off"}</span></div>}
        <span className="video-local-label">You</span>
      </aside>

      <div className="video-call-controls" aria-label="Video call controls">
        <button className={`video-control ${muted ? "is-off" : ""}`} disabled={busy || !callCanMute} onClick={() => run(async () => { const next = !muted; await serviceRef.current.setMuted(next); setMuted(next); })} aria-label={muted ? "Unmute microphone" : "Mute microphone"} aria-pressed={muted}><MicIcon muted={muted} /><span>{muted ? "Unmute" : "Mute"}</span></button>
        <button className={`video-control ${!cameraEnabled ? "is-off" : ""}`} disabled={busy || !callCanMute || !localHasVideo} onClick={() => run(async () => { const next = !cameraEnabled; const result = await serviceRef.current.setCameraEnabled(next); setCameraEnabled(result); })} aria-label={cameraEnabled ? "Turn camera off" : "Turn camera on"} aria-pressed={!cameraEnabled}><CameraIcon off={!cameraEnabled} /><span>{cameraEnabled ? "Camera off" : "Camera on"}</span></button>
        <button className="video-control" disabled={busy || !callCanMute || !localHasVideo} onClick={() => run(() => serviceRef.current.switchCamera())} aria-label="Switch front or rear camera"><SwitchCameraIcon /><span>Switch camera</span></button>
        <button className="video-control video-control-end" disabled={busy} onClick={() => run(() => serviceRef.current.endCall(callState.status === "ringing" ? "cancelled" : "ended", true))} aria-label={callState.status === "ringing" ? "Cancel call" : "End call"}><PhoneIcon end /><span>{callState.status === "ringing" ? "Cancel" : "End call"}</span></button>
      </div>
      {error && <p className="video-call-error" role="alert">{error}</p>}
    </main>}

    {showCallResult && !callActive && callState.call && <div className={`call-result-toast ${callState.status}`} role="status" aria-live="polite"><span className="call-result-symbol">{callState.status === "rejected" ? "×" : callState.status === "failed" ? "!" : "✓"}</span><div><strong>{terminalLabel}</strong><span>@{callState.call.peerUsername}{callState.message ? ` · ${callState.message}` : ""}</span></div><button type="button" aria-label="Dismiss call status" onClick={() => setShowCallResult(false)}>×</button></div>}
    {error && !active && !incoming && !callActive && <div className="call-feedback-toast" role="alert">{error}<button type="button" aria-label="Dismiss notification" onClick={() => setError("")}>×</button></div>}
  </>;
}
