import { useState } from "react";
import { AppShell, type SectionId } from "./components/AppShell";
import { PlannedSection } from "./components/PlannedSection";
import { Dashboard } from "./features/dashboard/Dashboard";
import { GuestProvider } from "./features/guests/guestStore";
import { GuestsPage } from "./features/guests/GuestsPage";
import { SeatingPlanner } from "./features/seating/SeatingPlanner";
import { SeatingOptimizationProvider } from "./features/seating/seatingStore";
import { VenueWorkspace } from "./features/venue/VenueWorkspace";
import { VenueProvider } from "./features/venue/venueStore";

export default function App() {
  const [section, setSection] = useState<SectionId>("overview");

  return (
    <VenueProvider>
      {/* Guests nest inside the venue so the 3D view can read both stores. */}
      <GuestProvider>
      <SeatingOptimizationProvider>
      <AppShell active={section} onNavigate={setSection}>
        {section === "overview" && <Dashboard onNavigate={setSection} />}
        {section === "venue" && <VenueWorkspace />}
        {section === "guests" && <GuestsPage />}
        {section === "seating" && <SeatingPlanner onNavigate={setSection} />}
        {section === "guest-experience" && (
          <PlannedSection
            title="Guest experience"
            checkpoint="C4"
            summary="Publish the plan and let guests find their own seats."
            items={[
              "Draft, review and published states with revision history",
              "QR / shareable link lookup with an invitation code",
              "Table and seat result with simplified directions on the venue map",
            ]}
          />
        )}
        {section === "exports" && (
          <PlannedSection
            title="Exports"
            checkpoint="C4"
            summary="Operational outputs for the wedding day."
            items={[
              "Venue seating chart (PDF)",
              "Alphabetical guest assignment list (PDF and CSV)",
              "Table-wise guest list (PDF and CSV)",
            ]}
          />
        )}
      </AppShell>
      </SeatingOptimizationProvider>
      </GuestProvider>
    </VenueProvider>
  );
}
