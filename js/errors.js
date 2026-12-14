// Maps errors from supabase-js (Auth, PostgREST, or a thrown TypeError on
// network failure) to messages people can act on. Only the error code and
// message are inspected; nothing is logged and no token is ever shown.

/** `context` names the feature for "not set up yet" messages, e.g. "Access requests". */
export function errorMessage(error, context) {
  const code = String(error?.code ?? "");
  const msg = String(error?.message ?? "");
  const status = Number(error?.status ?? 0);
  if (code === "invalid_credentials" || /invalid login credentials/i.test(msg)) {
    return "Email or password is wrong. Use your J.A.R. Corporate account.";
  }
  if (code === "email_not_confirmed" || /email not confirmed/i.test(msg)) {
    return "This email address is not confirmed yet. Open the confirmation link from your registration email first.";
  }
  if (code === "user_banned") return "This account is blocked. Contact the J.A.R. team.";
  if (code.startsWith("over_") || status === 429 || /rate limit|limit-reached/i.test(msg)) {
    return "Too many attempts. Wait a minute, then try again.";
  }
  if (error?.name === "AuthRetryableFetchError" || error instanceof TypeError || /failed to fetch|network|load failed/i.test(msg)) {
    return "Could not reach the server. Check your connection and try again.";
  }
  if (code === "PGRST301" || code === "session_not_found" || /jwt expired|auth session missing|not-signed-in/i.test(msg)) {
    return "Your session has expired. Sign in again.";
  }
  if (code === "PGRST202" || code === "PGRST205" || code === "42883" || code === "42P01") {
    return `${context || "This feature"} is not set up on the server yet.`;
  }
  if (code === "42501" || /forbidden|permission denied/i.test(msg)) {
    return "You do not have permission for this action.";
  }
  if (code === "23505" || /duplicate/i.test(msg)) return "This request already exists.";
  if (code === "22023" || code === "23514" || code === "22P02" || /invalid/i.test(msg)) {
    return "The server rejected the input. Check it and try again.";
  }
  return "Something went wrong on the server. Try again in a moment.";
}
