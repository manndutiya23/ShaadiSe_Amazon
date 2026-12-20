import { useState, type FormEvent } from "react";
import { AWS_CONFIG, AWS_ONLY, useApiTarget } from "../../lib/apiTarget";
import { useApiHealth } from "../../hooks/useServiceHealth";

/** Owner sign-in (Cognito) and the choice between the local API and the deployed AWS API. */
export function ApiConnectionCard() {
  const api = useApiTarget();
  const health = useApiHealth(api.mode === "aws" ? AWS_CONFIG.apiBaseUrl : "/api");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(null);
    const problem = api.pendingNewPassword ? await api.setNewPassword(newPassword) : await api.signIn(username, password);
    setBusy(false);
    setPassword(""); setNewPassword("");
    setError(problem);
  };

  return (
    <section className="api-card" aria-labelledby="api-card-title">
      <div className="api-card-head">
        <div>
          <p className="eyebrow">API connection</p>
          <h2 id="api-card-title">{api.mode === "aws" ? "Deployed AWS API" : "Local API"}</h2>
          <p className="muted small">
            <span className={`status-dot ${health.state === "up" ? "status-live" : "status-pending"}`} />{" "}
            {health.state === "checking" ? "Checking…" : health.state === "up" ? `Reachable · ${api.baseLabel}` : `Not reachable · ${health.detail}`}
          </p>
        </div>
        <div className="segmented" role="radiogroup" aria-label="Which API runs the optimizer" hidden={AWS_ONLY}>
          {(["local", "aws"] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={api.mode === m} className={api.mode === m ? "active" : ""} onClick={() => api.setMode(m)}>
              {m === "local" ? "Local" : "AWS"}
            </button>
          ))}
        </div>
      </div>

      {api.mode === "local" ? (
        <p className="muted small">Optimizer runs go to the local Node API and FastAPI optimizer on this computer. No sign-in needed.</p>
      ) : api.awsConfigProblem ? (
        <p className="notice notice-warning">{api.awsConfigProblem}</p>
      ) : api.signedInAs ? (
        <div className="api-signed-in">
          <p className="small">Signed in as <strong>{api.signedInAs}</strong>. Optimizer runs go through API Gateway, Step Functions and the optimizer Lambda.</p>
          <button type="button" className="btn btn-ghost btn-small" onClick={api.signOut}>Sign out</button>
        </div>
      ) : (
        <form className="api-sign-in" onSubmit={submit}>
          {api.pendingNewPassword ? (
            <label>
              <span>Choose a new password (first sign-in)</span>
              <input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={8} />
            </label>
          ) : (
            <>
              <label>
                <span>Username or email</span>
                <input autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
              </label>
              <label>
                <span>Password</span>
                <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </label>
            </>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Signing in…" : api.pendingNewPassword ? "Set password" : "Sign in"}</button>
          {error && <p className="field-error" role="alert">{error}</p>}
          <p className="muted small">Owner accounts are created by the team in Cognito (no self sign-up). Your password is checked with SRP and never sent to the API.</p>
        </form>
      )}
    </section>
  );
}
