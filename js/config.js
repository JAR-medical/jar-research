// Site configuration. Both Supabase values are public by design: the
// publishable key only grants what the row-level-security policies of the
// J.A.R. Corporate project allow. Never put a secret key here.
export const CONFIG = {
  SUPABASE_URL: "https://kocfxyrqajrleihfbevq.supabase.co",
  SUPABASE_KEY: "sb_publishable_cJxJTjEmeBrrjnh9lu7ABA_Ps0wzLYz",
  // J.A.R. Corporate pages on the main site (accounts live there).
  CORPORATE_REGISTER_URL: "https://jar-medical.tech/corporate/#register",
  CORPORATE_FORGOT_URL: "https://jar-medical.tech/corporate/#forgot",
};

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** True only when the page is served from a local development host. */
export function isLocalDev() {
  try {
    return typeof location !== "undefined" && LOCAL_HOST.test(location.hostname);
  } catch {
    return false;
  }
}

/**
 * Demo mode for layout testing: `?demo=1` (sample data) or `?demo=admin`
 * (sample data plus a fake access-management panel). Only on a local
 * development host; on the real domain this always returns null.
 */
export function demoMode() {
  if (!isLocalDev()) return null;
  const q = new URLSearchParams(location.search).get("demo");
  if (q === "1") return "data";
  if (q === "admin") return "admin";
  return null;
}
