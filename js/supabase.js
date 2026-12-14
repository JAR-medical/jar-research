// Supabase client for the J.A.R. Corporate project (vendored supabase-js, no CDN).
// Sessions are per origin: people sign in here with their J.A.R. Corporate account.
import { createClient } from "../vendor/supabase/supabase-js.js";
import { CONFIG } from "./config.js";

let client = null;

/** The shared client; created on first use. Throws if the config is unusable. */
export function getClient() {
  if (client) return client;
  if (!/^https:\/\//.test(CONFIG.SUPABASE_URL) || !CONFIG.SUPABASE_KEY) {
    throw new Error("Supabase is not configured");
  }
  client = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  return client;
}
