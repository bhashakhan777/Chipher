
import { useState } from "react";
import "./Login.css";

export default function Login({ onAuthenticate }) {
  const [mode, setMode] = useState("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const isRegister = mode === "register";

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setMessage("");

    const cleanUsername = username.trim().toLowerCase();

    if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
      setError(
        "Username must be 3–24 characters and use only letters, numbers, or underscores."
      );
      return;
    }

    if (password.length < 8 || password.length > 72) {
      setError("Password must be between 8 and 72 characters.");
      return;
    }

    try {
      setLoading(true);

      await onAuthenticate({
        mode,
        username: cleanUsername,
        password,
      });

      setMessage(
        isRegister
          ? "Account created successfully!"
          : "Login successful!"
      );
    } catch (err) {
      setError(err.message || "Authentication failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const changeMode = (newMode) => {
    setMode(newMode);
    setUsername("");
    setPassword("");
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
            <span className="login-tag">
              SECURE COMMUNICATION
            </span>

            <h1>
              {isRegister
                ? "Create your account."
                : "Welcome back."}
            </h1>

            <p>
              {isRegister
                ? "Create your CHiPER identity and keep your conversations private."
                : "Enter your username and password to access your secure space."}
            </p>
          </div>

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

          <form onSubmit={handleSubmit}>
            <label>Username</label>

            <input
              type="text"
              placeholder="Enter your username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              maxLength={24}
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

            {error && (
              <div className="login-error">{error}</div>
            )}

            {message && (
              <div className="login-success">{message}</div>
            )}

            <button
              className="login-submit"
              type="submit"
              disabled={loading}
            >
              {loading
                ? "Please wait..."
                : isRegister
                  ? "Create Account"
                  : "Login"}
              <span>→</span>
            </button>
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
