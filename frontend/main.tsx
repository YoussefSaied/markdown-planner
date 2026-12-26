import { createRoot } from "react-dom/client";
import { useCallback, useState, type FormEvent } from "react";
import Planner, { endpoint } from "../app/planner";
import "../app/globals.css";

const storageKey = "markdown-planner-session-v1";

function PocketPlanner() {
  const [token, setToken] = useState(() => localStorage.getItem(storageKey) ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useCallback(() => {
    localStorage.removeItem(storageKey);
    setToken("");
  }, []);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const password = new FormData(event.currentTarget).get("password");
    setError("");
    setBusy(true);
    try {
      const response = await fetch(`${endpoint}/api/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const result = await response.json() as { token?: string; error?: string };
      if (!response.ok || !result.token) {
        setError(result.error ?? "Couldn’t unlock Planner.");
        return;
      }
      localStorage.setItem(storageKey, result.token);
      setToken(result.token);
    } catch {
      setError("Couldn’t reach Planner. Try again when you’re online.");
    } finally {
      setBusy(false);
    }
  }

  if (token) return <Planner token={token} lock={lock} />;

  return <main className="login">
    <img src="/planner-192.png" alt="" width="62" height="62" />
    <h1>Planner</h1>
    <form onSubmit={unlock} className="login-form">
      <label htmlFor="password">Password</label>
      <input id="password" name="password" type="password" autoComplete="current-password"
        autoCapitalize="none" spellCheck={false} required maxLength={128} disabled={busy} />
      {error && <p className="notice" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? "Unlocking…" : "Unlock"}</button>
    </form>
  </main>;
}

createRoot(document.getElementById("root")!).render(<PocketPlanner />);
