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
import { ApiTargetProvider } from "./lib/apiTarget";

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
    <VenueProvider>
      {/* Guests nest inside the venue so the 3D view can read both stores. */}
      <GuestProvider>
        <SeatingOptimizationProvider>
          <RevisionProvider>
            <AppShell active={section} onNavigate={setSection}>
              {section === "overview" && <Dashboard onNavigate={setSection} />}
              {section === "venue" && <VenueWorkspace />}
              {section === "guests" && <GuestsPage />}
              {section === "seating" && <SeatingPlanner onNavigate={setSection} />}
              {section === "guest-experience" && <PublishPage onNavigate={setSection} onOpenLookup={() => { sessionStorage.setItem(OWNER_PREVIEW_KEY, "1"); window.location.hash = "#/find"; }} />}
              {section === "exports" && <ExportsPage onNavigate={setSection} />}
              {section === "team" && <TeamPage />}
            </AppShell>
          </RevisionProvider>
        </SeatingOptimizationProvider>
      </GuestProvider>
    </VenueProvider>
    </ApiTargetProvider>
  );
}
