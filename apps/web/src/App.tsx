import { useEffect, useState } from "react";

type ApiHealth = { status: string; service: string; timestamp?: string };

export default function App() {
  const [apiHealth, setApiHealth] = useState<ApiHealth | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${import.meta.env.VITE_API_BASE_URL ?? "/api"}/health`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`API returned HTTP ${response.status}`);
        return response.json() as Promise<ApiHealth>;
      })
      .then(setApiHealth)
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setApiError(error instanceof Error ? error.message : "Unknown API error");
      });
    return () => controller.abort();
  }, []);

  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="ShaadiSe home">
          <span className="brand-mark">S</span><span>ShaadiSe</span>
        </a>
        <span className="phase-label">IMPLEMENTATION · C1</span>
      </header>

      <section className="hero">
        <p className="eyebrow">THE WEDDING SEATING WORKSPACE</p>
        <h1>Thoughtful seating.<br /><span>One shared space.</span></h1>
        <p className="intro">
          The local development workspace is running. Product workflows will be
          built against shared contracts and clear workstream ownership.
        </p>
      </section>

      <section className="status-grid" aria-label="Local service status">
        <article className="status-card">
          <div className="card-heading"><span>WEB APPLICATION</span><span className="status-dot status-live" /></div>
          <strong>Vite is running</strong><p>React + TypeScript workspace</p>
        </article>
        <article className="status-card">
          <div className="card-heading"><span>NODE API</span><span className={apiHealth ? "status-dot status-live" : "status-dot status-pending"} /></div>
          <strong>{apiHealth ? "API connected" : apiError ? "API unavailable" : "Checking API…"}</strong>
          <p>{apiHealth ? apiHealth.service : apiError ?? "Waiting for the local Hono server"}</p>
        </article>
        <article className="status-card">
          <div className="card-heading"><span>PYTHON OPTIMIZER</span><span className="status-dot status-pending" /></div>
          <strong>Independent service</strong>
          <p><a href="http://127.0.0.1:8000/health" target="_blank" rel="noreferrer">Open local health endpoint ↗</a></p>
        </article>
      </section>

      <footer className="workspace-footer">
        <span>Architecture A · Serverless</span>
        <span>Local scaffold only · AWS integrations not yet verified</span>
      </footer>
    </main>
  );
}
