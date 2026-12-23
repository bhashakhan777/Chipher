import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import "./Chat.css";

const MAX_MESSAGE_LENGTH = 2000;
const sameUserId = (first, second) =>
  typeof first === "string" && typeof second === "string" &&
  first.toLowerCase() === second.toLowerCase();

export default function Chat({ user: initialUser, onStartCall }) {
  const [currentUser, setCurrentUser] = useState(initialUser);
  const [searchText, setSearchText] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [partner, setPartner] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [connection, setConnection] = useState("idle");
  const [connectionError, setConnectionError] = useState("");
  const [deliveryError, setDeliveryError] = useState("");
  const [callError, setCallError] = useState("");
  const [startingCall, setStartingCall] = useState(false);
  const [online, setOnline] = useState(false);
  const [typing, setTyping] = useState(false);
  const channelRef = useRef(null);
  const listRef = useRef(null);
  const typingTimerRef = useRef(null);

  useEffect(() => {
    let active = true;
    supabase.auth.getUser().then(({ data, error }) => {
      if (!active) return;
      if (error || !data?.user?.id) {
        setConnection("error");
        setConnectionError("Your authenticated session could not be verified. Sign in again to use chat.");
        return;
      }
      setCurrentUser((previous) => ({ ...previous, ...data.user, username: previous?.username || data.user.user_metadata?.username || "" }));
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const term = searchText.trim();
    if (term.length < 1) {
      setResults([]);
      setSearching(false);
      setSearchError("");
      return undefined;
    }
    let active = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError("");
      try {
        const { data, error } = await supabase.rpc("search_chat_users", { search_term: term });
        if (error) throw error;
        if (active) setResults((Array.isArray(data) ? data : []).filter((row) => row?.id !== currentUser.id && row?.user_id !== currentUser.id));
      } catch (error) {
        if (active) {
          setResults([]);
          setSearchError(error.message || "Unable to search users right now.");
        }
      } finally {
        if (active) setSearching(false);
      }
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [searchText, currentUser.id]);

  const leaveConversation = useCallback(async () => {
    const channel = channelRef.current;
    channelRef.current = null;
    if (channel) await supabase.removeChannel(channel);
    clearTimeout(typingTimerRef.current);
    setMessages([]);
    setPartner(null);
    setDraft("");
    setOnline(false);
    setTyping(false);
    setConnection("idle");
    setConnectionError("");
    setDeliveryError("");
  }, []);

  useEffect(() => {
    if (!partner) return undefined;
    let active = true;
    let channel;
    const topic = `chiper-chat:${[currentUser.id, partner.id].sort((a, b) => a.localeCompare(b)).join(":")}`;
    setMessages([]);
    setConnection("connecting");
    setConnectionError("");
    setOnline(false);
    setTyping(false);

    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!active || !session?.access_token) return;
      await supabase.realtime.setAuth(session.access_token);
      if (!active) return;
      channel = supabase.channel(topic, { config: { private: true, presence: { key: currentUser.id } } });
      channelRef.current = channel;
      const updatePartnerPresence = () => {
        const state = channel.presenceState();
        setOnline(Object.entries(state).some(([key, metas]) =>
          sameUserId(key, partner.id) && Array.isArray(metas) && metas.length > 0
        ));
      };
      channel
        .on("broadcast", { event: "message" }, ({ payload }) => {
          if (!active || !payload || typeof payload.id !== "string" || typeof payload.senderId !== "string" || (!sameUserId(payload.senderId, currentUser.id) && !sameUserId(payload.senderId, partner.id)) || typeof payload.text !== "string" || payload.text.length < 1 || payload.text.length > MAX_MESSAGE_LENGTH || !Number.isFinite(payload.sentAt)) return;
          const incomingMessage = { ...payload };
          setMessages((current) => current.some((message) => message.id === incomingMessage.id) ? current : [...current, incomingMessage]);
        })
        .on("broadcast", { event: "typing" }, ({ payload }) => {
          if (!active || !sameUserId(payload?.senderId, partner.id) || typeof payload?.typing !== "boolean") return;
          setTyping(payload.typing);
        })
        .on("presence", { event: "sync" }, () => {
          updatePartnerPresence();
        })
        .on("presence", { event: "join" }, () => {
          updatePartnerPresence();
        })
        .on("presence", { event: "leave" }, () => {
          updatePartnerPresence();
        })
        .subscribe(async (status, error) => {
          if (!active) return;
          if (status === "SUBSCRIBED") {
            setConnection("connected");
            setConnectionError("");
            const { error: trackError } = await channel.track({ userId: currentUser.id, username: currentUser.username, onlineAt: new Date().toISOString() });
            if (trackError && active) setConnectionError("Connected, but presence could not be updated.");
            else if (active) updatePartnerPresence();
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            setConnection("error");
            setConnectionError(error?.message || "Chat connection interrupted. Try exiting and reopening the chat.");
          }
        });
    })().catch((error) => {
      if (active) {
        setConnection("error");
        setConnectionError(error.message || "Could not authenticate the chat connection.");
      }
    });

    return () => {
      active = false;
      clearTimeout(typingTimerRef.current);
      if (channel) supabase.removeChannel(channel);
      if (channelRef.current === channel) channelRef.current = null;
      setMessages([]);
    };
  }, [partner, currentUser.id, currentUser.username]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, typing]);

  const openChat = (row) => {
    const id = row.id || row.user_id;
    const username = row.username;
    if (!id || id === currentUser.id || !username) return;
    setSearchText("");
    setResults([]);
    setPartner({ id, username });
  };

  const sendTyping = (isTyping) => {
    const channel = channelRef.current;
    if (!channel || connection !== "connected") return;
    channel.send({ type: "broadcast", event: "typing", payload: { senderId: currentUser.id, typing: isTyping } });
  };

  const handleDraftChange = (event) => {
    const value = event.target.value.slice(0, MAX_MESSAGE_LENGTH);
    setDraft(value);
    if (!partner) return;
    sendTyping(Boolean(value.trim()));
    clearTimeout(typingTimerRef.current);
    if (value.trim()) typingTimerRef.current = setTimeout(() => sendTyping(false), 1200);
  };

  const sendMessage = async () => {
    const text = draft.trim();
    const channel = channelRef.current;
    if (!text || text.length > MAX_MESSAGE_LENGTH || !channel || connection !== "connected") return;
    const { data, error: authError } = await supabase.auth.getUser();
    if (authError || !data?.user?.id) {
      setDeliveryError("Your authenticated session could not be verified. Sign in again before sending.");
      return;
    }
    const payload = { id: crypto.randomUUID(), senderId: data.user.id, text, sentAt: Date.now() };
    setDeliveryError("");
    const { error } = await channel.send({ type: "broadcast", event: "message", payload });
    if (error) {
      setDeliveryError("Message could not be sent. Check your connection and try again.");
      return;
    }
    setMessages((current) => current.some((message) => message.id === payload.id) ? current : [...current, payload]);
    setDraft("");
    sendTyping(false);
  };

  const startCall = async (callType) => {
    if (!partner || !onStartCall || startingCall) return;
    setCallError("");
    setStartingCall(true);
    try {
      await onStartCall(partner.username, callType, partner.id);
    } catch (error) {
      setCallError(error?.message || "Could not start this call.");
    } finally {
      setStartingCall(false);
    }
  };

  return (
    <main className="chat-page">
      <div className="chat-brand"><span className="chat-brand-mark">C</span><div><strong>CHiPER Chat</strong><small>Temporary private conversations</small></div></div>
      {!partner ? <section className="chat-search-panel">
        <div className="chat-intro"><span className="chat-eyebrow">PRIVATE BY DEFAULT</span><h1>Start a conversation</h1><p>Search by username to connect. Messages live only while this chat is open.</p></div>
        <label className="chat-search-label" htmlFor="chat-user-search">Find a CHiPER user</label>
        <div className="chat-search-wrap"><span aria-hidden="true">⌕</span><input id="chat-user-search" value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Search username" autoComplete="off" /></div>
        <div className="chat-results" aria-live="polite">
          {searching && <p className="chat-state">Searching…</p>}
          {searchError && <p className="chat-state chat-error">{searchError}</p>}
          {!searching && !searchError && searchText.trim() && results.length === 0 && <p className="chat-state">No matching users found.</p>}
          {results.map((row, index) => {
            const id = row.id || row.user_id;
            return <button className="chat-user-card" key={id || index} onClick={() => openChat(row)}><span className="chat-avatar">{(row.username || "?").slice(0, 1).toUpperCase()}</span><span className="chat-user-name">@{row.username}</span><span className="chat-card-arrow">→</span></button>;
          })}
        </div>
      </section> : <section className="chat-conversation">
        <header className="chat-header"><button className="chat-back" onClick={leaveConversation} aria-label="Exit chat and return to search">←</button><span className="chat-avatar">{partner.username.slice(0, 1).toUpperCase()}</span><div className="chat-person"><strong>@{partner.username}</strong><span className={online ? "chat-status is-online" : "chat-status"}><i />{online ? "Online" : "Offline"}</span></div><div className="chat-call-actions" aria-label={`Call @${partner.username}`}><button type="button" className="chat-call-button" onClick={() => startCall("audio")} disabled={startingCall} aria-label={`Start audio call with @${partner.username}`} title="Audio call"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5 4.5 5c-.7.4-.9 1.3-.7 2.1 1.4 6.2 6.2 11 12.4 12.4.8.2 1.7 0 2.1-.7l1.5-2.5-4.2-2.4-1.8 1.8a14 14 0 0 1-5.5-5.5l1.8-1.8L7 3.5Z" /></svg></button><button type="button" className="chat-call-button" onClick={() => startCall("video")} disabled={startingCall} aria-label={`Start video call with @${partner.username}`} title="Video call"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-1l5 3V5l-5 3V7a2 2 0 0 0-2-2Z" /></svg></button></div><button className="chat-exit" onClick={leaveConversation}>Exit chat</button></header>
        {callError && <p className="chat-notice chat-error" role="alert">{callError}</p>}
        <div className="chat-connection">{connection === "connecting" ? "Connecting securely…" : connection === "connected" ? "Private channel connected" : connection === "error" ? "Connection unavailable" : ""}</div>
        {connectionError && <p className="chat-notice chat-error" role="alert">{connectionError}</p>}
        <div className="chat-message-list" ref={listRef} aria-live="polite">
          {messages.length === 0 && <div className="chat-empty"><span>✦</span><strong>Your temporary chat is ready</strong><p>Messages are not saved. Leaving clears your copy immediately.</p></div>}
          {messages.map((message) => {
            const isOwnMessage = message.senderId === currentUser.id;
            return <div className={`chat-message-row ${isOwnMessage ? "mine" : "theirs"}`} key={message.id}><div className="chat-bubble"><p>{message.text}</p><time>{new Date(message.sentAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></div></div>;
          })}
          {typing && <div className="chat-typing">@{partner.username} is typing…</div>}
        </div>
        {deliveryError && <p className="chat-notice chat-error" role="alert">{deliveryError}</p>}
        <form className="chat-composer" onSubmit={(event) => { event.preventDefault(); sendMessage(); }}><input value={draft} onChange={handleDraftChange} onBlur={() => sendTyping(false)} placeholder="Write a message…" maxLength={MAX_MESSAGE_LENGTH} disabled={connection !== "connected"} aria-label="Message" /><span className="chat-length">{draft.length}/{MAX_MESSAGE_LENGTH}</span><button className="chat-send" type="submit" disabled={!draft.trim() || connection !== "connected"}>Send <span>↑</span></button></form>
      </section>}
    </main>
  );
}
