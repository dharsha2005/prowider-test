"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
export async function api(path, options = {}) {
  const response = await fetch("/api/" + path, {
    ...options,
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await response
    .json()
    .catch(() => ({ error: "Unexpected response from the server." }));
  if (!response.ok) {
    const e = new Error(data.error || "Request failed.");
    e.status = response.status;
    e.code = data.code;
    throw e;
  }
  return data;
}
export function post(path, data) {
  return api(path, { method: "POST", body: JSON.stringify(data) });
}
export function formatDate(value) {
  return value
    ? new Intl.DateTimeFormat("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Kolkata",
      }).format(new Date(value))
    : "—";
}
export function Badge({ status, children }) {
  return (
    <span className={"badge badge-" + status}>
      {children || status.replaceAll("_", " ")}
    </span>
  );
}
export function Empty({ children }) {
  return (
    <div className="empty">
      <div className="empty-icon">□</div>
      {children}
    </div>
  );
}
export function AccessGate({ children }) {
  const [authenticated, setAuthenticated] = useState(null);
  const [visible, setVisible] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api("auth/session")
      .then((d) => setAuthenticated(d.authenticated))
      .catch((e) => {
        setAuthenticated(false);
        setError(e.message);
      });
  }, []);
  async function signIn(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await post("auth/login", { password });
      setVisible(false);
      setAuthenticated(true);
      setPassword("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function signOut() {
    try {
      await post("auth/logout", {});
      setAuthenticated(false);
    } catch (err) {
      setError(err.message);
    }
  }
  if (authenticated === null)
    return <div className="card gate">Checking access…</div>;
  if (!authenticated)
    return (
      <section className="access card">
        <div className="route-panel">
          <span className="section-kicker">Lead distribution</span>
          <h1>Provider workspace</h1>
          <p>
            Review incoming enquiries, monitor provider quotas and follow each
            assignment.
          </p>
          <svg
            viewBox="0 0 420 185"
            role="img"
            aria-label="One enquiry routes to three providers"
          >
            <g stroke="#91bcff" fill="none" strokeWidth="2">
              <path d="M72 92H312M130 92C219 92 175 27 260 27H312M130 92C219 92 175 157 260 157H312" />
              <rect
                x="10"
                y="64"
                width="61"
                height="56"
                rx="13"
                fill="#255bb7"
              />
              <path d="M26 81H56V103H26ZM26 81L41 94L56 81" stroke="white" />
            </g>
            {[27, 92, 157].map((y, i) => (
              <g key={y} transform={`translate(312 ${y})`}>
                <rect
                  x="0"
                  y="-22"
                  width="98"
                  height="44"
                  rx="10"
                  fill="#ffffff18"
                  stroke="#ffffff55"
                />
                <circle cx="20" cy="0" r="9" fill="#7af0d2" />
                <path
                  d="M16 0l3 3 5-6"
                  stroke="#142e54"
                  strokeWidth="2"
                  fill="none"
                />
                <text x="40" y="5" fill="white" fontSize="14">
                  P–0{i + 1}
                </text>
              </g>
            ))}
          </svg>
        </div>
        <div className="access-form">
          <span className="section-kicker">Restricted access</span>
          <h2>Sign in</h2>
          <p className="muted">
            Use the access password to open the dashboard and test tools.
          </p>
          <form onSubmit={signIn}>
            <label htmlFor="password">Access password</label>
            <div className="reveal">
              <input
                id="password"
                type={visible ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                placeholder="Enter password"
              />
              <button type="button" onClick={() => setVisible(!visible)}>
                {visible ? "Hide" : "Show"}
              </button>
            </div>
            {error && (
              <div className="alert error" role="alert">
                {error}
              </div>
            )}
            <button className="primary full" disabled={busy || !password}>
              {busy ? "Signing in…" : "Sign in →"}
            </button>
          </form>
          <Link href="/request-service">
            Submit a service request instead →
          </Link>
        </div>
      </section>
    );
  return (
    <>
      <div className="session-bar">
        <span>
          <i className="live-dot" /> Signed in
        </span>
        {error && <span role="alert">{error}</span>}
        <button className="link-button" onClick={signOut}>
          Sign out
        </button>
      </div>
      {children({ onExpired: () => setAuthenticated(false) })}
    </>
  );
}
