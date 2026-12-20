import { useEffect, useState } from "react";
import { AppShell, type SectionId } from "./components/AppShell";
import { Dashboard } from "./features/dashboard/Dashboard";
import { ExportsPage } from "./features/exports/ExportsPage";
import { GuestProvider } from "./features/guests/guestStore";
import { GuestsPage } from "./features/guests/GuestsPage";
import { GuestLookup } from "./features/publish/GuestLookup";
import { PublishPage } from "./features/publish/PublishPage";
import { RevisionProvider } from "./features/publish/revisionStore";
import { SeatingPlanner } from "./features/seating/SeatingPlanner";
import { TeamPage } from "./features/team/TeamPage";
import { SeatingOptimizationProvider } from "./features/seating/seatingStore";
import { VenueWorkspace } from "./features/venue/VenueWorkspace";
import { VenueProvider } from "./features/venue/venueStore";
import { EventGate } from "./features/events/EventGate";
import { ApiTargetProvider } from "./lib/apiTarget";
import { EventProvider, useEventContext } from "./lib/eventContext";

/** `#/find` is the guest-facing seat lookup (the shared link and QR code); everything else is the owner app. */
const isLookupRoute = () => window.location.hash.startsWith("#/find");
/** Set when the organiser opens the guest view from the app; guests arriving by link or QR code never have it. */
const OWNER_PREVIEW_KEY = "shaadise.web.ownerLookupPreview";

export default function App() {
  const [section, setSection] = useState<SectionId>("overview");
  const [lookup, setLookup] = useState(isLookupRoute);

  useEffect(() => {
    const onHash = () => setLookup(isLookupRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  if (lookup) {
    // Guests never load the owner stores: the lookup page reads only the published revision.
    const fromPlanner = sessionStorage.getItem(OWNER_PREVIEW_KEY) === "1";
    return <GuestLookup onExit={fromPlanner ? () => { sessionStorage.removeItem(OWNER_PREVIEW_KEY); window.location.hash = ""; } : undefined} />;
  }

  return (
    <ApiTargetProvider>
      <EventProvider>
        <EventScope section={section} onNavigate={setSection} />
      </EventProvider>
    </ApiTargetProvider>
  );
}

/**
 * Event-scoped stores mount only once the shared event context has resolved one event, and
 * remount when it changes, so no store can load or save under another event's ID.
 */
function EventScope({ section, onNavigate }: { section: SectionId; onNavigate: (section: SectionId) => void }) {
  const { status, event } = useEventContext();
  if (status !== "ready" || !event) {
    return (
      <AppShell active={section} onNavigate={onNavigate}>
        <EventGate />
      </AppShell>
    );
  }
  return (
    <VenueProvider key={event.eventId}>
      {/* Guests nest inside the venue so the 3D view can read both stores. */}
      <GuestProvider>
        <SeatingOptimizationProvider>
          <RevisionProvider>
            <AppShell active={section} onNavigate={onNavigate}>
              {section === "overview" && <Dashboard onNavigate={onNavigate} />}
              {section === "venue" && <VenueWorkspace />}
              {section === "guests" && <GuestsPage />}
              {section === "seating" && <SeatingPlanner onNavigate={onNavigate} />}
              {section === "guest-experience" && <PublishPage onNavigate={onNavigate} onOpenLookup={() => { sessionStorage.setItem(OWNER_PREVIEW_KEY, "1"); window.location.hash = "#/find"; }} />}
              {section === "exports" && <ExportsPage onNavigate={onNavigate} />}
              {section === "team" && <TeamPage />}
            </AppShell>
          </RevisionProvider>
        </SeatingOptimizationProvider>
      </GuestProvider>
    </VenueProvider>
  );
}
