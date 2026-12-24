
import { useState } from "react";
import { supabase } from "../lib/supabase";
import { establishSingleDeviceSession } from "../lib/singleDeviceSession";
import "./Login.css";

export default function Login({ notice = "", onAuthNotice = () => {} }) {
  const [mode, setMode] = useState("login");

  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");

  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const isRegister = mode === "register";
  const isVerify = mode === "verify";

  const finishSingleDeviceLogin = async (session) => {
    const result = await establishSingleDeviceSession(session);
    if (!result.revoked) {
      onAuthNotice("Login succeeded, but CHiPER could not revoke other sessions. Your previous devices may remain signed in; please try signing in again.");
      return;
    }
    if (!result.notified) {
      onAuthNotice("You are signed in here and other sessions were revoked. A previous device will be signed out when it reconnects.");
      return;
    }
    onAuthNotice("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setMessage("");

    try {
      setLoading(true);

      // LOGIN
      if (mode === "login") {
        if (!email.trim() || !password) {
          throw new Error("Enter your email and password.");
        }

        const { data, error } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });

        if (error) throw error;

        await finishSingleDeviceLogin(data.session);
        setMessage("Login successful!");
        return;
      }

      // REGISTER
      if (mode === "register") {
        const cleanUsername = username.trim().toLowerCase();
        const cleanEmail = email.trim().toLowerCase();

        if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
          throw new Error(
            "Username must be 3–24 characters and use only letters, numbers, or underscores."
          );
        }

        // Usernames are stored in auth metadata. Reuse the app's existing
        // user search RPC to warn before attempting to register a duplicate.
        const { data: matchingUsers, error: usernameLookupError } = await supabase.rpc(
          "search_chat_users",
          { search_term: cleanUsername }
        );
        if (usernameLookupError) {
          throw new Error("Could not check username availability. Please try again.");
        }
        const usernameTaken = (Array.isArray(matchingUsers) ? matchingUsers : []).some(
          (user) => user?.username?.toLowerCase() === cleanUsername
        );
        if (usernameTaken) {
          throw new Error("That username is already in use. Please choose another username.");
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          throw new Error("Enter a valid email address.");
        }

        if (password.length < 8 || password.length > 72) {
          throw new Error("Password must be between 8 and 72 characters.");
        }

        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: {
              username: cleanUsername,
            },
          },
        });

        if (error) throw error;

        // If email confirmation is enabled, Supabase sends an OTP
        // and does not create an authenticated session yet.
        if (!data.session) {
          setEmail(cleanEmail);
          setMode("verify");
          setMessage("A six-digit verification code has been sent to your email.");
        } else {
          await finishSingleDeviceLogin(data.session);
          setMessage("Account created successfully!");
        }

        return;
      }

      // VERIFY EMAIL OTP
      if (mode === "verify") {
        const cleanOtp = otp.trim();

        if (!/^\d{6}$/.test(cleanOtp)) {
          throw new Error("Enter the complete six-digit OTP.");
        }

        const { data, error } = await supabase.auth.verifyOtp({
          email: email.trim().toLowerCase(),
          token: cleanOtp,
          type: "signup",
        });

        if (error) throw error;

        await finishSingleDeviceLogin(data.session);
        setMessage("Email verified successfully!");
      }
    } catch (err) {
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    setError("");
    setMessage("");

    try {
      setLoading(true);

      const { error } = await supabase.auth.resend({
        type: "signup",
        email: email.trim().toLowerCase(),
      });

      if (error) throw error;

      setMessage("A new verification code has been sent.");
    } catch (err) {
      setError(err.message || "Unable to resend the OTP.");
    } finally {
      setLoading(false);
    }
  };

  const changeMode = (newMode) => {
    setMode(newMode);
    setUsername("");
    setEmail("");
    setPassword("");
    setOtp("");
    setError("");
    setMessage("");
    setShowPassword(false);
  };

  return (
    <div className="chiper-login-page">
      <div className="login-glow glow-one"></div>
      <div className="login-glow glow-two"></div>

      <div className="login-container">
        <div className="login-brand">
          <div className="brand-icon">C</div>
          <span>CHiPER</span>
        </div>

        <div className="login-card">
          <div className="login-heading">
            <span className="login-tag">SECURE COMMUNICATION</span>

            <h1>
              {isVerify
                ? "Verify your email."
                : isRegister
                  ? "Create your account."
                  : "Welcome back."}
            </h1>

            <p>
              {isVerify
                ? `Enter the six-digit code sent to ${email}.`
                : isRegister
                  ? "Create your CHiPER identity and keep your conversations private."
                  : "Enter your email and password to access your secure space."}
            </p>
          </div>

          {!isVerify && (
            <div className="login-tabs">
              <button
                className={!isRegister ? "active" : ""}
                onClick={() => changeMode("login")}
                type="button"
              >
                Login
              </button>

              <button
                className={isRegister ? "active" : ""}
                onClick={() => changeMode("register")}
                type="button"
              >
                Register
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit}>
            {isRegister && (
              <>
                <label>Username</label>
                <input
                  type="text"
                  placeholder="Choose a username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  maxLength={24}
                  required
                />
              </>
            )}

            {!isVerify && (
              <>
                <label>Email</label>
                <input
                  type="email"
                  placeholder="Enter your email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  required
                />

                <label>Password</label>

                <div className="password-field">
                  <input
                    type={showPassword ? "text" : "password"}
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={
                      isRegister ? "new-password" : "current-password"
                    }
                    maxLength={72}
                    required
                  />

                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>

                {isRegister && (
                  <p className="password-hint">
                    Use at least 8 characters for your password.
                  </p>
                )}
              </>
            )}

            {isVerify && (
              <>
                <label>Six-Digit OTP</label>
                <input
                  type="text"
                  placeholder="Enter verification code"
                  value={otp}
                  onChange={(e) =>
                    setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                />
              </>
            )}

            {notice && <div className="login-success">{notice}</div>}
            {error && <div className="login-error">{error}</div>}
            {message && <div className="login-success">{message}</div>}

            <button
              className="login-submit"
              type="submit"
              disabled={loading}
            >
              {loading
                ? "Please wait..."
                : isVerify
                  ? "Verify Email"
                  : isRegister
                    ? "Create Account"
                    : "Login"}
              <span>→</span>
            </button>

            {isVerify && (
              <>
                <button
                  type="button"
                  className="secondary"
                  style={{ width: "100%", marginTop: "12px" }}
                  onClick={handleResendOtp}
                  disabled={loading}
                >
                  Resend OTP
                </button>

                <button
                  type="button"
                  className="secondary"
                  style={{ width: "100%", marginTop: "10px" }}
                  onClick={() => changeMode("register")}
                >
                  Back to Register
                </button>
              </>
            )}
          </form>

          <div className="login-footer">
            Your security. Your privacy. Your CHiPER.
          </div>
        </div>

        <div className="login-bottom">
          <span>CHiPER SECURITY SYSTEM</span>
          <span>END-TO-END PRIVACY</span>
        </div>
      </div>
    </div>
  );
}
