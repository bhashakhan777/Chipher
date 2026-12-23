import { supabase } from "./supabase";
import { acquireCallMedia, addLocalTracksToPeer, addRemoteTrackToStream, attachMutedLocalPreview, setCameraTrackEnabled, stopMediaTracks, switchCameraTrack } from "./callMedia";

const CALL_TIMEOUT_MS = 30_000;
const EVENTS = ["offer", "answer", "ice-candidate", "camera-state", "call-ended"];
const ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];
const sameId = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

export class AudioCallingService {
  constructor({ onState = () => {}, onIncomingCall = () => {}, onLocalStream = () => {}, onRemoteStream = () => {}, onRemoteCameraState = () => {}, onError = () => {} } = {}) {
    Object.assign(this, { onState, onIncomingCall, onLocalStream, onRemoteStream, onRemoteCameraState, onError });
    this.user = null;
    this.inbox = null;
    this.signalChannel = null;
    this.sendChannel = null;
    this.peer = null;
    this.localStream = null;
    this.remoteStream = null;
    this.facingMode = "user";
    this.call = null;
    this.incomingCall = null;
    this.pendingCandidates = [];
    this.timeout = null;
    this.intentionalClose = false;
    this.closed = false;
    this.endingCallId = null;
  }

  async authenticatedUser() {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user?.id) throw new Error("Your CHiPER session could not be verified. Sign in again.");
    return data.user;
  }

  async authenticateRealtime(userId) {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error || !session?.access_token || !sameId(session.user.id, userId)) throw new Error("Your CHiPER session changed. Sign in again to use calls.");
    await supabase.realtime.setAuth(session.access_token);
  }

  async startInbox() {
    if (this.closed || this.inbox) return;
    this.user = await this.authenticatedUser();
    if (this.closed) return;
    await this.authenticateRealtime(this.user.id);
    if (this.closed) return;
    const channel = supabase.channel(`chiper-call-inbox:${this.user.id}`, { config: { private: true } });
    this.inbox = channel;
    channel.on("broadcast", { event: "incoming-call" }, ({ payload: row }) => {
      if (row?.status === "ringing" && !this.call && this.incomingCall?.id !== row.id) {
        this.incomingCall = { id: row.id, callerId: row.caller_id, calleeId: row.callee_id, callerUsername: row.caller_username, callType: row.call_type === "video" ? "video" : "audio", status: row.status, createdAt: row.created_at };
        this.onIncomingCall(this.incomingCall);
      }
    });
    channel.on("broadcast", { event: "call-update" }, ({ payload: row }) => {
      if (this.incomingCall?.id === row?.id && !["ringing", "active"].includes(row.status)) {
        this.incomingCall = null;
        this.onIncomingCall(null);
      }
      if (!row || !this.call || this.call.id !== row.id) return;
      if (this.call.role === "caller" && row.status === "active" && !this.peer) {
        this.call.status = "active";
        this.call.callType = row.call_type === "video" ? "video" : "audio";
        this.startOutgoingMedia().catch((error) => this.failCall(error));
      }
      else if (row.status !== "ringing" && row.status !== "active") this.finishRemote(row.status).catch((error) => this.onError(error));
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Call notifications timed out while connecting.")), 10_000);
      channel.subscribe((status, error) => {
        if (status === "SUBSCRIBED") { clearTimeout(timer); resolve(); }
        if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) { clearTimeout(timer); reject(error || new Error("Could not connect to call notifications.")); }
      });
    });
  }

  async findRecipient(username) {
    const term = username.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(term)) throw new Error("Enter a valid CHiPER username.");
    const { data, error } = await supabase.rpc("search_chat_users", { search_term: term });
    if (error) throw error;
    const row = (Array.isArray(data) ? data : []).find((item) => item?.username?.toLowerCase() === term);
    const id = row?.id || row?.user_id;
    if (!id || sameId(id, this.user.id)) throw new Error("That CHiPER user could not be found.");
    return { id, username: row.username };
  }

  async callUsername(username, callType = "audio", expectedRecipientId = null) {
    if (this.call) throw new Error("Finish your current call before starting another.");
    if (this.incomingCall) throw new Error("Answer or reject your incoming call first.");
    if (callType !== "audio" && callType !== "video") throw new Error("Call type must be audio or video.");
    const user = await this.authenticatedUser();
    this.user = user;
    const recipient = await this.findRecipient(username);
    if (expectedRecipientId && !sameId(recipient.id, expectedRecipientId)) throw new Error("The selected chat user could not be verified. Reopen the conversation and try again.");
    // RLS verifies caller_id against auth.uid(); caller identity from the browser is not trusted.
    const { data: row, error } = await supabase.from("call_sessions").insert({
      caller_id: user.id, callee_id: recipient.id, caller_username: user.user_metadata?.username || "CHiPER user", callee_username: recipient.username, call_type: callType, status: "ringing",
    }).select("id,caller_id,callee_id,caller_username,callee_username,call_type,status,created_at").single();
    if (error) throw error;
    this.call = { ...row, callType: row.call_type === "video" ? "video" : "audio", peerId: recipient.id, peerUsername: recipient.username, role: "caller" };
    this.onState({ status: "ringing", call: this.call });
    this.setTimeout(() => this.endCall(this.call?.status === "active" ? "failed" : "cancelled", true, "The call timed out before audio connected."), CALL_TIMEOUT_MS);
    try { await this.watchSignalChannel(); }
    catch (cause) { await this.endCall("failed", true, "Private call signaling could not connect."); throw cause; }
  }

  async acceptCall(call) {
    const user = await this.authenticatedUser();
    if (!sameId(call?.calleeId, user.id)) throw new Error("This invitation is not addressed to your account.");
    this.user = user;
    this.call = { ...call, callType: call.callType === "video" || call.call_type === "video" ? "video" : "audio", peerId: call.callerId, peerUsername: call.callerUsername, role: "callee" };
    try { await this.watchSignalChannel(); }
    catch (cause) { await this.cleanup(); await this.rejectCall(call); throw cause; }
    try { await this.openMediaAndPeer(); }
    catch (cause) {
      await this.cleanup();
      await this.rejectCall(call);
      throw cause;
    }
    const { data: row, error } = await supabase.from("call_sessions").update({ status: "active" }).eq("id", call.id).eq("callee_id", user.id).eq("status", "ringing").select("id,caller_id,callee_id,caller_username,callee_username,call_type,status,created_at").maybeSingle();
    if (error) { await this.cleanup(); throw error; }
    if (!row) { await this.cleanup(); throw new Error("This call is no longer available."); }
    this.call = { ...row, callType: row.call_type === "video" ? "video" : "audio", peerId: row.caller_id, peerUsername: row.caller_username, role: "callee" };
    this.incomingCall = null;
    this.onIncomingCall(null);
    this.onState({ status: "connecting", call: this.call });
  }

  async rejectCall(call) {
    const user = await this.authenticatedUser();
    if (!sameId(call?.calleeId, user.id)) throw new Error("This invitation is not addressed to your account.");
    const { error } = await supabase.from("call_sessions").update({ status: "rejected", ended_at: new Date().toISOString() }).eq("id", call.id).eq("callee_id", user.id).eq("status", "ringing");
    if (error) throw error;
    this.onIncomingCall(null);
    this.incomingCall = null;
  }

  async watchSignalChannel() {
    const callId = this.call.id;
    await this.authenticateRealtime(this.user.id);
    const incoming = supabase.channel(`chiper-call:${callId}:${this.call.peerId}`, { config: { private: true } });
    const outgoing = supabase.channel(`chiper-call:${callId}:${this.user.id}`, { config: { private: true } });
    this.signalChannel = incoming;
    this.sendChannel = outgoing;
    for (const event of EVENTS) incoming.on("broadcast", { event }, ({ payload }) => this.receiveSignal(event, payload));
    const subscribe = (channel) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Call signaling timed out.")), 10_000);
      channel.subscribe((status, error) => {
        if (status === "SUBSCRIBED") { clearTimeout(timer); resolve(); }
        if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) { clearTimeout(timer); reject(error || new Error("Could not connect to private call signaling.")); }
      });
    });
    try { await Promise.all([subscribe(incoming), subscribe(outgoing)]); }
    catch (error) {
      await supabase.removeChannel(incoming);
      await supabase.removeChannel(outgoing);
      this.signalChannel = null;
      this.sendChannel = null;
      throw error;
    }
    if (this.call?.id !== callId) return;
    if (this.call.role === "caller") this.onState({ status: "ringing", call: this.call });
  }

  async startOutgoingMedia() {
    if (!this.call || this.call.role !== "caller" || this.peer) return;
    await this.openMediaAndPeer(this.call.callType || "audio");
    const offer = await this.peer.createOffer();
    await this.peer.setLocalDescription(offer);
    await this.sendSignal("offer", { description: this.peer.localDescription.toJSON() });
    this.onState({ status: "connecting", call: this.call });
  }

  async openMediaAndPeer(callType = this.call?.callType || "audio") {
    this.localStream = await acquireCallMedia(navigator.mediaDevices, callType);
    this.facingMode = this.localStream.getVideoTracks()[0]?.getSettings?.().facingMode || "user";
    this.onLocalStream(this.localStream);
    const peer = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.peer = peer;
    addLocalTracksToPeer(peer, this.localStream);
    peer.ontrack = ({ track, streams }) => {
      this.remoteStream = streams?.[0] || this.remoteStream || new MediaStream();
      if (!streams?.[0]) addRemoteTrackToStream(this.remoteStream, track);
      this.onRemoteStream(this.remoteStream);
    };
    peer.onicecandidate = ({ candidate }) => { if (candidate) this.sendSignal("ice-candidate", { candidate: candidate.toJSON() }).catch((error) => this.onError(error)); };
    peer.onconnectionstatechange = () => {
      if (!this.call || this.peer !== peer) return;
      if (peer.connectionState === "connected") { clearTimeout(this.timeout); this.onState({ status: "connected", call: this.call }); }
      if (peer.connectionState === "failed") this.endCall("failed", true, "The audio connection failed. Check your network and try again.");
      if (peer.connectionState === "disconnected") {
        this.onState({ status: "reconnecting", call: this.call });
        this.setTimeout(() => { if (this.peer === peer && peer.connectionState === "disconnected") this.endCall("disconnected", true, "The other user disconnected."); }, 12_000);
      }
      if (peer.connectionState === "closed" && !this.intentionalClose) this.finishRemote("ended");
    };
  }

  async receiveSignal(event, payload) {
    if (!this.call || !payload || payload.callId !== this.call.id || !sameId(payload.senderId, this.call.peerId)) return;
    try {
      if (event === "offer" && this.call.role === "callee" && payload.description) {
        if (!this.peer) await this.openMediaAndPeer();
        await this.peer.setRemoteDescription(payload.description);
        for (const candidate of this.pendingCandidates.splice(0)) await this.peer.addIceCandidate(candidate);
        const answer = await this.peer.createAnswer();
        await this.peer.setLocalDescription(answer);
        await this.sendSignal("answer", { description: this.peer.localDescription.toJSON() });
      } else if (event === "answer" && this.call.role === "caller" && payload.description && this.peer?.signalingState === "have-local-offer") {
        await this.peer.setRemoteDescription(payload.description);
        for (const candidate of this.pendingCandidates.splice(0)) await this.peer.addIceCandidate(candidate);
      } else if (event === "ice-candidate" && payload.candidate && this.peer) {
        if (this.peer.remoteDescription) await this.peer.addIceCandidate(payload.candidate);
        else this.pendingCandidates.push(payload.candidate);
      } else if (event === "camera-state" && typeof payload.enabled === "boolean") {
        this.onRemoteCameraState(payload.enabled);
      } else if (event === "call-ended") await this.finishRemote(payload.reason || "ended");
    } catch (error) { this.onError(error); }
  }

  async sendSignal(event, detail = {}) {
    if (!this.sendChannel || !this.call || !this.user) return;
    const { error } = await this.sendChannel.send({ type: "broadcast", event, payload: { callId: this.call.id, senderId: this.user.id, ...detail } });
    if (error) throw error;
  }

  async setMuted(muted) {
    this.localStream?.getAudioTracks().forEach((track) => { track.enabled = !muted; });
    return Boolean(muted);
  }

  async setCameraEnabled(enabled) {
    if (this.call?.callType !== "video") throw new Error("This is an audio-only call.");
    if (!setCameraTrackEnabled(this.localStream, enabled)) throw new Error("No camera track is available.");
    try { await this.sendSignal("camera-state", { enabled: Boolean(enabled) }); }
    catch (error) { this.onError(error); }
    return Boolean(enabled);
  }

  async attachLocalPreview(videoElement) {
    return attachMutedLocalPreview(videoElement, this.localStream);
  }

  async switchCamera() {
    if (this.call?.callType !== "video") throw new Error("This is an audio-only call.");
    const result = await switchCameraTrack({
      stream: this.localStream,
      peer: this.peer,
      mediaDevices: navigator.mediaDevices,
      facingMode: this.facingMode,
    });
    this.facingMode = result.facingMode;
    this.onLocalStream(this.localStream);
    return this.facingMode;
  }

  async endCall(reason = "ended", updateDatabase = true, message = "") {
    if (!this.call) return;
    const call = this.call;
    if (this.endingCallId === call.id) return;
    this.endingCallId = call.id;
    this.intentionalClose = true;
    try {
      try { await this.sendSignal("call-ended", { reason }); } catch { /* database state is the fallback */ }
      if (updateDatabase) {
        const nextStatus = ["cancelled", "rejected", "ended", "failed", "disconnected"].includes(reason) ? reason : "ended";
        try {
          const { error } = await supabase.from("call_sessions").update({ status: nextStatus, ended_at: new Date().toISOString() }).eq("id", call.id).in("status", ["ringing", "active"]);
          if (error) this.onError(error);
        } catch (error) { this.onError(error); }
      }
      await this.cleanup();
      this.onState({ status: reason, call, message });
    } finally {
      this.endingCallId = null;
    }
  }

  async finishRemote(reason) {
    if (!this.call) return;
    const call = this.call;
    if (this.endingCallId === call.id) return;
    this.endingCallId = call.id;
    this.intentionalClose = true;
    try {
      await this.cleanup();
      this.onState({ status: reason, call });
    } finally {
      this.endingCallId = null;
    }
  }

  setTimeout(callback, delay) { clearTimeout(this.timeout); this.timeout = setTimeout(callback, delay); }

  async failCall(error) {
    this.onError(error);
    if (this.call) await this.endCall("failed", true, error?.message || "Call setup failed.");
  }

  async cleanup() {
    clearTimeout(this.timeout);
    this.timeout = null;
    stopMediaTracks(this.localStream);
    this.localStream = null;
    this.onLocalStream(null);
    if (this.peer) {
      this.peer.ontrack = null; this.peer.onicecandidate = null; this.peer.onconnectionstatechange = null;
      this.peer.close(); this.peer = null;
    }
    this.onRemoteStream(null);
    stopMediaTracks(this.remoteStream);
    this.remoteStream = null;
    this.onRemoteCameraState(true);
    const channels = [this.signalChannel, this.sendChannel].filter(Boolean);
    this.signalChannel = null;
    this.sendChannel = null;
    await Promise.allSettled(channels.map((channel) => supabase.removeChannel(channel)));
    this.call = null;
    this.pendingCandidates = [];
    this.intentionalClose = false;
  }

  async close() {
    this.closed = true;
    if (this.call) await this.endCall("cancelled", true);
    if (this.inbox) await supabase.removeChannel(this.inbox);
    this.inbox = null;
  }
}
