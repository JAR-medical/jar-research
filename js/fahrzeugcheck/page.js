// Fahrzeugcheck project page: the shared access gate decides whether the
// "Open Fahrzeugcheck" panel is shown. The app itself lives in app/ (a
// separate static bundle) and reads the same Supabase session from this
// origin; when someone is signed out or lacks access it links back to #zugang.
//
// Demo mode (localhost only): ?demo=1 shows the access state, ?demo=admin adds
// the access-management panel on fake data.
import { demoMode } from "../config.js";
import { $ } from "../dom.js";
import { errorMessage } from "../errors.js";
import { createAccessGate } from "../access/gate.js";
import { fakeAdminAdapter } from "../access/adapters.js";

const PROJECT = "fahrzeugcheck";

const openPanel = $("open-app");
if (!openPanel) throw new Error("Fahrzeugcheck page: #open-app is missing");

const gate = createAccessGate({
  project: PROJECT,
  onAccess: () => { openPanel.hidden = false; },
  onReset: () => { openPanel.hidden = true; },
});

const mode = demoMode();
if (mode) {
  gate.startDemo({
    label: mode === "admin"
      ? "Demo mode (admin): access is simulated and the access requests are fake. Sign-in is skipped."
      : "Demo mode: access is simulated. Sign-in is skipped.",
    adminAdapter: mode === "admin"
      ? fakeAdminAdapter({
        first: "I coordinate the vehicle checks at our station and would like to test the prototype.",
        member: "Katastrophenschutz unit, testing the check list.",
      })
      : null,
  });
  openPanel.hidden = false;
} else {
  gate.start().catch((err) => {
    gate.disable(`Sign-in failed to start. ${errorMessage(err, "Sign-in")}`);
  });
}
