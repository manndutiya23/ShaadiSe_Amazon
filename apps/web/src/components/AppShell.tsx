import type { ReactNode } from "react";
import { demoEvent } from "../mocks/demoVenue";
import { useApiTarget } from "../lib/apiTarget";
import { useEventContext } from "../lib/eventContext";
import { NewEventButton } from "../features/events/NewEventButton";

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
  const events = useEventContext();
  const aws = api.mode === "aws";
  const title = aws ? events.event?.name ?? "Choose an event" : demoEvent.name;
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
            <h1 className="event-name">{title}</h1>
            {aws && events.event && (
              <p className="event-meta small">
                <span className="pill pill-muted">{events.event.role === "owner" ? "Owner" : "Coordinator"}</span>
                {events.events.length > 1 && (
                  <button type="button" className="link-button" onClick={events.switchEvent}>
                    Switch event ({events.events.length})
                  </button>
                )}
                {events.event.role === "owner" && <NewEventButton />}
              </p>
            )}
          </div>
          <div className="header-meta">
            <span
              className="pill pill-muted"
              title={aws
                ? "Synthetic data. Guests and venue are stored on the deployed AWS API for this event; seating runs through API Gateway, Step Functions and the optimizer Lambda. Seating rules, drafts and published revisions are saved on the API too."
                : "Guest and venue data are synthetic and stored in this browser; seating is calculated by the local Node and Python services"}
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
