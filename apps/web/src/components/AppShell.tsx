import type { ReactNode } from "react";
import { demoEvent } from "../mocks/demoVenue";
import { useApiTarget } from "../lib/apiTarget";

export const SECTIONS = [
  { id: "overview", label: "Overview", icon: "◈" },
  { id: "guests", label: "Guests", icon: "◉" },
  { id: "venue", label: "Venue", icon: "▦" },
  { id: "seating", label: "Seating planner", icon: "✦" },
  { id: "guest-experience", label: "Guest experience", icon: "◎" },
  { id: "exports", label: "Exports", icon: "⇩" },
  { id: "team", label: "Team", icon: "♧" },
] as const;

export type SectionId = (typeof SECTIONS)[number]["id"];

interface AppShellProps {
  active: SectionId;
  onNavigate: (section: SectionId) => void;
  children: ReactNode;
}

export function AppShell({ active, onNavigate, children }: AppShellProps) {
  const api = useApiTarget();
  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Main navigation">
        <a className="brand" href="/" aria-label="ShaadiSe home">
          <span className="brand-mark">S</span>
          <span>ShaadiSe</span>
        </a>
        <nav className="nav">
          {SECTIONS.map((section) => (
            <button
              key={section.id}
              type="button"
              className={section.id === active ? "nav-item active" : "nav-item"}
              aria-current={section.id === active ? "page" : undefined}
              onClick={() => onNavigate(section.id)}
            >
              <span className="nav-icon" aria-hidden>
                {section.icon}
              </span>
              {section.label}
            </button>
          ))}
        </nav>
        <p className="sidebar-note">Intelligent wedding seating</p>
      </aside>

      <div className="workspace">
        <header className="workspace-header">
          <div>
            <p className="eyebrow">Wedding workspace</p>
            <h1 className="event-name">{demoEvent.name}</h1>
          </div>
          <div className="header-meta">
            <span
              className="pill pill-muted"
              title={`Guest and venue data are synthetic and stored in this browser; seating is calculated by ${api.mode === "aws" ? "the deployed AWS workflow (API Gateway, Step Functions, optimizer Lambda)" : "the local Node and Python services"}`}
            >
              Synthetic data · {api.mode === "aws" ? (api.signedInAs ? "AWS API, signed in" : "AWS API, not signed in") : "local services"}
            </span>
            <span className="avatar" aria-label={api.signedInAs ? `Signed in as ${api.signedInAs}` : "Demo owner (not signed in)"} title={api.signedInAs ?? "Demo owner (not signed in)"}>
              {api.signedInAs ? api.signedInAs.slice(0, 2).toUpperCase() : "LA"}
            </span>
          </div>
        </header>
        <main className="workspace-main">{children}</main>
      </div>
    </div>
  );
}
