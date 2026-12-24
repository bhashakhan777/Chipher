import React, { useState, useEffect, useRef } from "react";
import { supabase } from "./lib/supabase";
import { getAuthSessionId, isTransientAuthError } from "./lib/singleDeviceSession";
import Login from "./pages/Login";
import Chat from "./pages/Chat";
import AudioCalls from "./pages/AudioCalls";

import {
  generateKeyPair,
  exportPublicKey,
  exportPrivateKey,
  importPublicKey,
  importPrivateKey
} from "./crypto/keyManager";

import {
  encryptMessage
} from "./crypto/encryption";

import {
  decryptMessage
} from "./crypto/decryption";

import {
  encodeMessageIntoImage
} from "./steganography/encode";

import {
  decodeMessageFromImage
} from "./steganography/decode";
import { saveEncryptedImage, downloadEncryptedImage } from "./utils/nativeImageSaver";


function App() {

  // =========================================================
  // PAGE STATE
  // =========================================================

  const [page, setPage] = useState("home");
 const [profileReturnPage, setProfileReturnPage] = useState("home");
 const [isLoggedIn, setIsLoggedIn] = useState(false);
const [authChecking, setAuthChecking] = useState(true);
const [currentUsername, setCurrentUsername] = useState("");
const [currentUser, setCurrentUser] = useState(null);
const [authNotice, setAuthNotice] = useState("");
const [mobileNavOpen, setMobileNavOpen] = useState(false);
const navRef = useRef(null);
const callServiceRef = useRef(null);
const remoteLogoutStarted = useRef(false);

useEffect(() => {
  if (!mobileNavOpen) return undefined;
  const closeOnOutside = (event) => {
    if (!navRef.current?.contains(event.target)) setMobileNavOpen(false);
  };
  const closeOnEscape = (event) => {
    if (event.key === "Escape") setMobileNavOpen(false);
  };
  document.addEventListener("pointerdown", closeOnOutside);
  document.addEventListener("keydown", closeOnEscape);
  return () => {
    document.removeEventListener("pointerdown", closeOnOutside);
    document.removeEventListener("keydown", closeOnEscape);
  };
}, [mobileNavOpen]);

const navigateTo = (nextPage) => {
  if (nextPage === "profile" && page !== "profile") {
    setProfileReturnPage(page);
  }
  setPage(nextPage);
  setMobileNavOpen(false);
};

const closeProfile = () => {
  setPage(profileReturnPage || "home");
};

// =========================================================
// RESTORE EXISTING LOGIN SESSION
// =========================================================

useEffect(() => {
  let mounted = true;

  const restoreSession = async () => {
    const { data, error } = await supabase.auth.getSession();

    if (!mounted) return;

    if (error) {
      console.error("Session restore failed:", error.message);
    }

    const session = data?.session;

    setIsLoggedIn(!!session);
    setCurrentUser(session?.user || null);
    setCurrentUsername(
      session?.user?.user_metadata?.username || ""
    );
    if (session?.user) setAuthNotice("");
    setAuthChecking(false);
  };

  restoreSession();

  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange((event, session) => {
    if (!mounted) return;

    setIsLoggedIn(!!session);
    setCurrentUser(session?.user || null);
    setCurrentUsername(
      session?.user?.user_metadata?.username || ""
    );


    if (event === "SIGNED_OUT") {
      setPage("home");
    }
  });

  return () => {
    mounted = false;
    subscription.unsubscribe();
  };
}, []);

// Each authenticated session listens for a same-user device replacement.
useEffect(() => {
  if (!isLoggedIn || !currentUser?.id) return undefined;
  let active = true;
  let channel;
  let validationInProgress = false;
  let lastSessionId = null;
  remoteLogoutStarted.current = false;

  const validateSession = async () => {
    if (!active || validationInProgress || remoteLogoutStarted.current) return;
    validationInProgress = true;
    let data;
    let error;
    try {
      ({ data, error } = await supabase.auth.refreshSession());
    } catch (refreshError) {
      error = refreshError;
    } finally {
      validationInProgress = false;
    }
    if (!active || remoteLogoutStarted.current) return;
    if (!error && data?.session) return;
    if (isTransientAuthError(error)) return;

    remoteLogoutStarted.current = true;
    setAuthNotice("Your account was signed in on another device. You have been logged out for security.");
    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch (signOutError) {
      console.warn("Could not clear the revoked local session cleanly:", signOutError.message);
    }
    if (!active) return;
    setIsLoggedIn(false);
    setCurrentUser(null);
    setCurrentUsername("");
    setPage("home");
  };

  const connectSessionChannel = async () => {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (!active || error || !session || session.user.id !== currentUser.id) return;
    lastSessionId = getAuthSessionId(session);
    await supabase.realtime.setAuth(session.access_token);
    if (!active) return;

    channel = supabase.channel(`chiper-session:${currentUser.id}`, {
      config: { private: true },
    });
    channel
      .on("broadcast", { event: "session-replaced" }, ({ payload }) => {
        if (!active || !payload || typeof payload.issuedAt !== "number") return;
        if (payload.sessionId && lastSessionId && payload.sessionId === lastSessionId) return;
        // Refreshing distinguishes a revoked old session from a still-valid
        // concurrent/new session; the new device must remain active.
        validateSession();
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") validateSession();
      });
  };

  connectSessionChannel().catch((error) => {
    console.warn("Session replacement channel unavailable:", error.message);
  });

  const validateWhenActive = () => {
    if (document.visibilityState === "visible") validateSession();
  };
  window.addEventListener("online", validateWhenActive);
  window.addEventListener("focus", validateWhenActive);
  document.addEventListener("visibilitychange", validateWhenActive);
  const validationTimer = window.setInterval(validateSession, 5 * 60 * 1000);

  return () => {
    active = false;
    window.clearInterval(validationTimer);
    window.removeEventListener("online", validateWhenActive);
    window.removeEventListener("focus", validateWhenActive);
    document.removeEventListener("visibilitychange", validateWhenActive);
    if (channel) supabase.removeChannel(channel);
  };
}, [isLoggedIn, currentUser?.id]);


// =========================================================
// REGISTER AND LOGIN
// =========================================================




// =========================================================
// LOGOUT
// =========================================================

const handleLogout = async () => {
  const { error } = await supabase.auth.signOut();

  if (error) {
    alert("Logout failed: " + error.message);
    return;
  }

  setIsLoggedIn(false);
  setCurrentUser(null);
  setCurrentUsername("");
  setPage("home");
};



  // =========================================================
  // KEY STATE
  // =========================================================

  const [publicKey, setPublicKey] = useState("");
  const [privateKey, setPrivateKey] = useState("");

  const [keyLoading, setKeyLoading] = useState(false);


  // =========================================================
  // SEND STATE
  // =========================================================

  const [recipientPublicKey, setRecipientPublicKey] =
    useState("");

  const [message, setMessage] =
    useState("");

  const [coverImage, setCoverImage] =
    useState(null);

  const [encryptedData, setEncryptedData] =
    useState("");

  const [encryptionLoading, setEncryptionLoading] =
    useState(false);
  const [imageSaveStatus, setImageSaveStatus] = useState("");
  const [encryptedImageBlob, setEncryptedImageBlob] = useState(null);


  // =========================================================
  // RECEIVE STATE
  // =========================================================

  const [chiperImage, setChiperImage] =
    useState(null);

  const [receiverPrivateKey, setReceiverPrivateKey] =
    useState("");

  const [extractedData, setExtractedData] =
    useState("");

  const [decryptedMessage, setDecryptedMessage] =
    useState("");

  const [decryptionLoading, setDecryptionLoading] =
    useState(false);


  // =========================================================
  // GENERATE KEY PAIR
  // =========================================================

  const handleGenerateKeys = async () => {

    try {

      setKeyLoading(true);

      console.log(
        "Generating RSA-OAEP key pair..."
      );


      const keyPair =
        await generateKeyPair();


      const exportedPublicKey =
        await exportPublicKey(
          keyPair.publicKey
        );


      const exportedPrivateKey =
        await exportPrivateKey(
          keyPair.privateKey
        );


      setPublicKey(
        exportedPublicKey
      );


      setPrivateKey(
        exportedPrivateKey
      );


      console.log(
        "Key pair generated successfully."
      );


      alert(
        "✅ Key pair generated successfully!"
      );

    }

    catch (error) {

      console.error(
        "Key generation failed:",
        error
      );


      alert(
        "❌ Failed to generate keys.\n\n" +
        error.message
      );

    }

    finally {

      setKeyLoading(false);

    }

  };


  // =========================================================
  // COPY PUBLIC KEY
  // =========================================================

  const handleCopyPublicKey = async () => {

    if (!publicKey) {

      alert(
        "Generate your keys first."
      );

      return;

    }


    try {

      await navigator.clipboard.writeText(
        publicKey
      );


      alert(
        "✅ Public key copied!"
      );

    }

    catch (error) {

      console.error(
        "Failed to copy public key:",
        error
      );

      alert(
        "Failed to copy public key."
      );

    }

  };


  // =========================================================
  // COPY PRIVATE KEY
  // =========================================================

  const handleCopyPrivateKey = async () => {

    if (!privateKey) {

      alert(
        "Generate your keys first."
      );

      return;

    }


    try {

      await navigator.clipboard.writeText(
        privateKey
      );


      alert(
        "✅ Private key copied!"
      );

    }

    catch (error) {

      console.error(
        "Failed to copy private key:",
        error
      );

      alert(
        "Failed to copy private key."
      );

    }

  };


  // =========================================================
  // SEND IMAGE SELECT
  // =========================================================

  const handleImageSelect = (event) => {

    const file =
      event.target.files?.[0];


    if (!file) {

      return;

    }


    if (!file.type.startsWith("image/")) {

      alert(
        "Please select a valid image."
      );

      return;

    }


    setCoverImage(file);

    console.log(
      "Cover image selected:",
      file.name
    );

  };


  // =========================================================
  // ENCRYPT + HIDE MESSAGE
  // =========================================================

  const handleEncryptMessage = async () => {

    try {

      // ------------------------------------------------------
      // Validate recipient public key
      // ------------------------------------------------------

      if (!recipientPublicKey.trim()) {

        alert(
          "Please enter the recipient's public key."
        );

        return;

      }


      // ------------------------------------------------------
      // Validate message
      // ------------------------------------------------------

      if (!message.trim()) {

        alert(
          "Please enter a confidential message."
        );

        return;

      }


      // ------------------------------------------------------
      // Validate image
      // ------------------------------------------------------

      if (!coverImage) {

        alert(
          "Please select a cover image."
        );

        return;

      }


      setEncryptionLoading(true);

      setEncryptedData("");
      setImageSaveStatus("");
      setEncryptedImageBlob(null);


      // ======================================================
      // STEP 1
      // IMPORT RECIPIENT PUBLIC KEY
      // ======================================================

      console.log(
        "STEP 1: Importing recipient public key..."
      );


      const recipientKey =
        await importPublicKey(
          recipientPublicKey.trim()
        );


      console.log(
        "STEP 1 COMPLETE"
      );


      // ======================================================
      // STEP 2
      // ENCRYPT MESSAGE
      // ======================================================

      console.log(
        "STEP 2: Encrypting message..."
      );


      const encrypted =
        await encryptMessage(
          message,
          recipientKey
        );


      console.log(
        "STEP 2 COMPLETE"
      );


      console.log(
        "Encrypted object:",
        encrypted
      );


      // ======================================================
      // STEP 3
      // CREATE ENCRYPTED PACKAGE
      // ======================================================

      const encryptedPackage =
        JSON.stringify(
          encrypted
        );


      setEncryptedData(
        encryptedPackage
      );


      console.log(
        "STEP 3 COMPLETE"
      );


      // ======================================================
      // STEP 4
      // HIDE DATA INSIDE IMAGE
      // ======================================================

      console.log(
        "STEP 4: Hiding encrypted data..."
      );


      const chiperImage =
        await encodeMessageIntoImage(
          coverImage,
          encryptedPackage
        );


      console.log(
        "STEP 4 COMPLETE"
      );


      // ======================================================
      // STEP 5
      // DOWNLOAD CHIPER IMAGE
      // ======================================================

      // ======================================================
// STEP 5
// SAVE CHIPER IMAGE
// ======================================================

console.log(
  "STEP 5: Saving CHiPER image..."
);

setEncryptedImageBlob(chiperImage);
setImageSaveStatus("Saving encrypted PNG...");
saveEncryptedImage(chiperImage)
  .then((saved) => {
    setImageSaveStatus(
      saved.method === "native"
        ? `Encrypted PNG saved to Pictures/Chiper as ${saved.filename}.`
        : `Browser download started for ${saved.filename}. The Chiper folder was not used.`
    );
  })
  .catch((saveError) => {
    console.error("Encrypted PNG save failed:", saveError);
    setImageSaveStatus(
      `${saveError.message} Use the download button to save the encrypted PNG with your browser.`
    );
  });

console.log(
  "STEP 5 COMPLETE"
);

    }

    finally {

      setEncryptionLoading(false);

    }

  };


  // =========================================================
  // RECEIVE IMAGE SELECT
  // =========================================================

  const handleChiperImageSelect = (event) => {

    const file =
      event.target.files?.[0];


    if (!file) {

      return;

    }


    if (!file.type.startsWith("image/")) {

      alert(
        "Please select a valid image."
      );

      return;

    }


    setChiperImage(file);

    setExtractedData("");

    setDecryptedMessage("");


    console.log(
      "CHiPER image selected:",
      file.name
    );

  };


  // =========================================================
  // EXTRACT + DECRYPT
  // =========================================================

  const handleExtractAndDecrypt = async () => {

    try {

      // ------------------------------------------------------
      // Validate image
      // ------------------------------------------------------

      if (!chiperImage) {

        alert(
          "Please select a CHiPER image."
        );

        return;

      }


      // ------------------------------------------------------
      // Validate private key
      // ------------------------------------------------------

      if (!receiverPrivateKey.trim()) {

        alert(
          "Please enter the receiver's private key."
        );

        return;

      }


      setDecryptionLoading(true);

      setExtractedData("");

      setDecryptedMessage("");


      // ======================================================
      // STEP 1
      // EXTRACT HIDDEN DATA
      // ======================================================

      console.log(
        "STEP 1: Extracting hidden data from image..."
      );


      const extractedPackage =
        await decodeMessageFromImage(
          chiperImage
        );


      console.log(
        "STEP 1 COMPLETE"
      );


      console.log(
        "Extracted package:",
        extractedPackage
      );


      // Convert object to formatted JSON
      const extractedJSON =
        JSON.stringify(
          extractedPackage,
          null,
          2
        );


      setExtractedData(
        extractedJSON
      );


      // ======================================================
      // STEP 2
      // IMPORT RECEIVER PRIVATE KEY
      // ======================================================

      console.log(
        "STEP 2: Importing receiver private key..."
      );


      const receiverKey =
        await importPrivateKey(
          receiverPrivateKey.trim()
        );


      console.log(
        "STEP 2 COMPLETE"
      );


      // ======================================================
      // STEP 3
      // DECRYPT MESSAGE
      // ======================================================

      console.log(
        "STEP 3: Decrypting message..."
      );


      const originalMessage =
        await decryptMessage(
          extractedPackage,
          receiverKey
        );


      console.log(
        "STEP 3 COMPLETE"
      );


      setDecryptedMessage(
        originalMessage
      );


      alert(
        "✅ Message successfully decrypted!"
      );

    }

    catch (error) {

      console.error(
        "================================================"
      );

      console.error(
        "CHIPER RECEIVE ERROR"
      );

      console.error(
        error
      );

      console.error(
        "================================================"
      );


      setDecryptedMessage("");


      alert(
        "❌ Could not decrypt the message.\n\n" +
        "Make sure:\n" +
        "1. This is a valid CHiPER image.\n" +
        "2. You are using the correct private key.\n" +
        "3. The image was not modified after encryption.\n\n" +
        "Error: " +
        error.message
      );

    }

    finally {

      setDecryptionLoading(false);

    }

  };


  // =========================================================
  // CLEAR SEND FORM
  // =========================================================

  const handleClearSendForm = () => {

    setRecipientPublicKey("");

    setMessage("");

    setCoverImage(null);

    setEncryptedData("");

  };


  // =========================================================
  // CLEAR RECEIVE FORM
  // =========================================================

  const handleClearReceiveForm = () => {

    setChiperImage(null);

    setReceiverPrivateKey("");

    setExtractedData("");

    setDecryptedMessage("");

  };


  // =========================================================
  // UI
  // =========================================================

  return (
  <>
 {authChecking ? (
  <div className="chiper-login-page">
    <p>Checking your login session...</p>
  </div>
) : !isLoggedIn ? (
  <Login notice={authNotice} onAuthNotice={setAuthNotice} />
) : (
      <div className="app">

        {authNotice && (
          <div className="auth-notice" role="status">
            <span className="auth-notice-text">{authNotice}</span>
            <button
              className="auth-notice-dismiss"
              type="button"
              aria-label="Dismiss notification"
              onClick={() => setAuthNotice("")}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}

        <nav ref={navRef} className={`nav-links${mobileNavOpen ? " mobile-nav-open" : ""}`} aria-label="Main navigation">

          <button
            type="button"
            className="mobile-nav-toggle"
            aria-label={mobileNavOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileNavOpen}
            aria-controls="primary-navigation-options"
            onClick={() => setMobileNavOpen((open) => !open)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              {mobileNavOpen ? <path d="m6 6 12 12M18 6 6 18" /> : <path d="M4 6h16M4 12h16M4 18h16" />}
            </svg>
          </button>

          <div className="nav-options" id="primary-navigation-options">

          <button
            onClick={() => navigateTo("home")}
            className={
              page === "home"
                ? "active"
                : ""
            }
          >
            Home
          </button>


          <button
            onClick={() => navigateTo("send")}
            className={
              page === "send"
                ? "active"
                : ""
            }
          >
            Send
          </button>


          <button
            onClick={() => navigateTo("receive")}
            className={
              page === "receive"
                ? "active"
                : ""
            }
          >
            Receive
          </button>


          <button
            onClick={() => navigateTo("keys")}
            className={
              page === "keys"
                ? "active"
                : ""
            }
          >
            My Keys
          </button>
          <button
            onClick={() => navigateTo("chat")}
            className={page === "chat" ? "active" : ""}
          >
            Chat
          </button>
          </div>

          <button
            type="button"
            className={`profile-nav-button${page === "profile" ? " active" : ""}`}
            onClick={() => navigateTo("profile")}
            aria-label="Open profile"
            aria-current={page === "profile" ? "page" : undefined}
            title="Profile"
          >
            {(currentUsername.trim().charAt(0) || "?").toUpperCase()}
          </button>

        </nav>

      


      {/* =====================================================
          HOME
      ====================================================== */}

      {page === "chat" && currentUser && (
        <Chat
          user={{ id: currentUser.id, username: currentUsername }}
          onStartCall={(username, callType, recipientId) => {
            if (!callServiceRef.current) throw new Error("Call service is still connecting. Try again in a moment.");
            return callServiceRef.current.callUsername(username, callType, recipientId);
          }}
        />
      )}

      <AudioCalls active={false} userId={currentUser?.id || ""} onServiceReady={(service) => { callServiceRef.current = service; }} />

      {page === "profile" && (
        <main className="profile-page">
          <section className="profile-card" aria-labelledby="profile-title">
            <button
              type="button"
              className="profile-close"
              onClick={closeProfile}
              aria-label="Close profile and return to previous screen"
              title="Close profile"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
            <div className="profile-avatar" aria-hidden="true">
              {(currentUsername.trim().charAt(0) || "?").toUpperCase()}
            </div>
            <div className="tag">ACCOUNT</div>
            <h1 id="profile-title">Your profile</h1>
            <div className="profile-details">
              <div className="profile-detail">
                <span>Username</span>
                <strong>{currentUsername.trim() || "Username not set"}</strong>
              </div>
              <div className="profile-detail">
                <span>Email address</span>
                <strong>{currentUser?.email || "Email unavailable"}</strong>
              </div>
            </div>
            <button type="button" className="profile-logout" onClick={handleLogout}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M10 17l5-5-5-5M15 12H3" />
                <path d="M12 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5" />
              </svg>
              Logout
            </button>
          </section>
        </main>
      )}

      {page === "home" && (

        <main className="hero">

          <div className="hero-content">

            <div className="tag">
              SECURE COMMUNICATION
            </div>


            <h1>

              Your message.

              <br />

              <span>
                Your secret.
              </span>

            </h1>


            <p>

              CHiPER protects confidential
              communication by encrypting
              your message and concealing
              the encrypted data inside an
              ordinary image.

            </p>


            <div className="buttons">

              <button
                className="primary"
                onClick={() => setPage("send")}
              >
                🔐 Send Secure Message
              </button>


              <button
                className="secondary"
                onClick={() => setPage("receive")}
              >
                🔓 Receive Message
              </button>

            </div>

          </div>


          <div className="security-card">

            <div className="lock">
              🔐
            </div>


            <h2>
              Secure Communication
            </h2>


            <p>

              Your message is encrypted
              before it leaves your device.

            </p>


            <div className="flow">

              <span>
                MESSAGE
              </span>

              <b>
                →
              </b>

              <span>
                ENCRYPT
              </span>

              <b>
                →
              </b>

              <span>
                IMAGE
              </span>

            </div>


            <div className="status">

              <span className="dot"></span>

              Chiper system ready

            </div>

          </div>

        </main>

      )}


      {/* =====================================================
          SEND PAGE
      ====================================================== */}

      {page === "send" && (

        <main className="page">

          <div className="tag">
            SECURE SENDING
          </div>


          <h1>
            Send Secure Message
          </h1>


          <p>

            Encrypt your confidential message
            and hide it inside an image.

          </p>


          <div className="card">


            <label>
              Recipient Public Key
            </label>


            <textarea
              value={recipientPublicKey}
              onChange={(event) =>
                setRecipientPublicKey(
                  event.target.value
                )
              }
              placeholder="Paste the receiver's public key here..."
            />


            <label>
              Confidential Message
            </label>


            <textarea
              className="message-box"
              value={message}
              onChange={(event) =>
                setMessage(
                  event.target.value
                )
              }
              placeholder="Enter your confidential message..."
            />


            <label>
              Select Cover Image
            </label>


            <input
              type="file"
              accept="image/png,image/jpeg"
              onChange={handleImageSelect}
            />


            {coverImage && (

              <p
                style={{
                  marginTop: "10px",
                  fontSize: "13px"
                }}
              >

                Selected image:{" "}

                <strong>
                  {coverImage.name}
                </strong>

              </p>

            )}


            <button
              className="primary send-button"
              onClick={handleEncryptMessage}
              disabled={encryptionLoading}
            >

              {encryptionLoading
                ? "Encrypting & Hiding..."
                : "🔐 Encrypt & Hide"
              }

            </button>


            <button
              className="secondary"
              onClick={handleClearSendForm}
              style={{
                marginTop: "10px"
              }}
            >

              Clear

            </button>


            {encryptedData && (

              <div className="result">

                <div>
                  ENCRYPTED DATA
                </div>


                <textarea
                  value={encryptedData}
                  readOnly
                  style={{
                    minHeight: "220px",
                    marginTop: "10px"
                  }}
                />


                <p
                  style={{
                    marginTop: "15px"
                  }}
                >

                  ✅ Encryption successful.

                  <br />

                  ✅ Encrypted data hidden
                  inside the image.

                  <br />

                  {imageSaveStatus}

                  {encryptedImageBlob && (
                    <>
                      <br />
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => downloadEncryptedImage(encryptedImageBlob)}
                      >
                        Download encrypted PNG
                      </button>
                    </>
                  )}

                </p>

              </div>

            )}

          </div>

        </main>

      )}


      {/* =====================================================
          RECEIVE PAGE
      ====================================================== */}

      {page === "receive" && (

        <main className="page">

          <div className="tag">
            SECURE RECEIVING
          </div>


          <h1>
            Receive Message
          </h1>


          <p>

            Extract the hidden encrypted message
            from a CHiPER image and decrypt it.

          </p>


          <div className="card">


            {/* -------------------------------------------------
                CHiPER IMAGE
            -------------------------------------------------- */}

            <label>
              Select CHiPER Image
            </label>


            <input
              type="file"
              accept="image/png,image/jpeg"
              onChange={handleChiperImageSelect}
            />


            {chiperImage && (

              <p
                style={{
                  marginTop: "10px",
                  fontSize: "13px"
                }}
              >

                Selected image:{" "}

                <strong>
                  {chiperImage.name}
                </strong>

              </p>

            )}


            {/* -------------------------------------------------
                PRIVATE KEY
            -------------------------------------------------- */}

            <label>
              Receiver Private Key
            </label>


            <textarea
              value={receiverPrivateKey}
              onChange={(event) =>
                setReceiverPrivateKey(
                  event.target.value
                )
              }
              placeholder="Paste the receiver's private key here..."
            />


            <p
              style={{
                fontSize: "12px",
                opacity: 0.7,
                marginTop: "5px"
              }}
            >

              🔒 Your private key is required
              to decrypt the message.

            </p>


            {/* -------------------------------------------------
                EXTRACT + DECRYPT
            -------------------------------------------------- */}

            <button
              className="primary send-button"
              onClick={handleExtractAndDecrypt}
              disabled={decryptionLoading}
            >

              {decryptionLoading
                ? "Extracting & Decrypting..."
                : "🔓 Extract & Decrypt"
              }

            </button>


            {/* -------------------------------------------------
                CLEAR
            -------------------------------------------------- */}

            <button
              className="secondary"
              onClick={handleClearReceiveForm}
              style={{
                marginTop: "10px"
              }}
            >

              Clear

            </button>


            {/* -------------------------------------------------
                EXTRACTED DATA
            -------------------------------------------------- */}

            {extractedData && (

              <div
                className="result"
                style={{
                  marginTop: "20px"
                }}
              >

                <div>
                  EXTRACTED ENCRYPTED DATA
                </div>


                <textarea
                  value={extractedData}
                  readOnly
                  style={{
                    minHeight: "180px",
                    marginTop: "10px"
                  }}
                />

              </div>

            )}


            {/* -------------------------------------------------
                DECRYPTED MESSAGE
            -------------------------------------------------- */}

            {decryptedMessage && (

              <div
                className="result"
                style={{
                  marginTop: "20px"
                }}
              >

                <div>
                  🔓 DECRYPTED MESSAGE
                </div>


                <div
                  style={{
                    marginTop: "15px",
                    padding: "20px",
                    borderRadius: "10px",
                    background: "rgba(255,255,255,0.05)",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word"
                  }}
                >

                  {decryptedMessage}

                </div>


                <p
                  style={{
                    marginTop: "15px"
                  }}
                >

                  ✅ Only the receiver with
                  the correct private key
                  can decrypt this message.

                </p>

              </div>

            )}

          </div>

        </main>

      )}


      {/* =====================================================
          MY KEYS PAGE
      ====================================================== */}

      {page === "keys" && (

        <main className="page">

          <div className="tag">
            CRYPTOGRAPHIC IDENTITY
          </div>


          <h1>
            My Keys
          </h1>


          <p>

            Generate a cryptographic key pair
            for secure communication.

          </p>


          <div className="card">

            <div className="key-icon">
              🔑
            </div>


            <h2>
              Key Pair
            </h2>


            <p>

              Your public key can be shared
              with other users.

              <br />

              Your private key must remain secret.

            </p>


            <button
              className="primary"
              onClick={handleGenerateKeys}
              disabled={keyLoading}
            >

              {keyLoading
                ? "Generating..."
                : "Generate Key Pair"
              }

            </button>


            {publicKey && (

              <div className="key-output">


                {/* PUBLIC KEY */}

                <label>
                  YOUR PUBLIC KEY
                </label>


                <textarea
                  value={publicKey}
                  readOnly
                />


                <button
                  className="secondary"
                  onClick={handleCopyPublicKey}
                  style={{
                    marginTop: "10px"
                  }}
                >

                  Copy Public Key

                </button>


                {/* PRIVATE KEY */}

                <label>
                  YOUR PRIVATE KEY
                </label>


                <textarea
                  value={privateKey}
                  readOnly
                />


                <button
                  className="secondary"
                  onClick={handleCopyPrivateKey}
                  style={{
                    marginTop: "10px"
                  }}
                >

                  Copy Private Key

                </button>


                <div
                  style={{
                    marginTop: "20px",
                    padding: "15px",
                    borderRadius: "8px",
                    background: "rgba(255, 80, 80, 0.08)"
                  }}
                >

                  ⚠️ Never share your private key.

                  <br />

                  Anyone with your private key
                  could potentially decrypt messages
                  intended for you.

                </div>

              </div>

            )}

          </div>

        </main>

      )}

    </div>
    )}

  </>
  );

}

export default App;
