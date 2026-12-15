// Queue address for the join steps and worker prompt. It arrives only in the access-gated
// snapshot (queue.url), so the public HTML keeps the <queue-url> placeholder.
const str = (v) => (typeof v === "string" ? v : "");

const QUEUE_URL = /^https?:\/\/[a-z0-9.-]{1,200}(:\d{1,5})?$/i;

/** The queue address from the snapshot (only readable with access), or "" if missing or malformed. */
export function queueUrl(v) {
  const s = str(v).trim();
  return QUEUE_URL.test(s) ? s : "";
}

const URL_PLACEHOLDER = "<queue-url>";
const HINT_FILLED = "The queue address is filled in for you; it only works from a device the JAR team has approved and tagged.";
const HINT_EMPTY = "Signed in with access, you see the queue address filled in; otherwise the team sends it with your approval.";

/** Puts the queue address into the join steps and the worker prompt, or restores the placeholder. */
export function fillQueueUrl(url, root = document) {
  const value = queueUrl(url);
  for (const node of root.querySelectorAll(".queue-url")) node.textContent = value || URL_PLACEHOLDER;
  const hint = root.getElementById ? root.getElementById("queue-url-hint") : null;
  if (hint) hint.textContent = value ? HINT_FILLED : HINT_EMPTY;
}
