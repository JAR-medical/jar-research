// Data adapters for the access-management panel (admin.js).
//   supabaseAdminAdapter: the real RPCs of the JAR Corporate project, scoped to one project id.
//   fakeAdminAdapter: in-memory sample data for the local demo mode (?demo=admin, localhost only).

/** `getClient` returns the signed-in supabase-js client; `project` is the project id, as in projects.json. */
export function supabaseAdminAdapter(getClient, project) {
  if (!project) throw new Error("supabaseAdminAdapter needs a project id");
  return {
    async overview() {
      const { data, error } = await getClient().rpc("research_admin_overview", { p_project: project });
      if (error) throw error;
      return data;
    },
    async decide(id, decision) {
      const { error } = await getClient().rpc("research_decide_request", { p_request_id: id, p_decision: decision });
      if (error) throw error;
    },
    async revoke(userId) {
      const { error } = await getClient().rpc("research_revoke_access", { p_user_id: userId, p_project: project });
      if (error) throw error;
    },
  };
}

/**
 * Fake members and requests for layout testing. `messages` lets a page use
 * request texts that fit its project: { first, member } (both optional).
 */
export function fakeAdminAdapter(messages = {}) {
  const iso = (minAgo) => new Date(Date.now() - minAgo * 60_000).toISOString();
  const db = {
    members: [
      { user_id: "u-1", email: "member.one@example.invalid", full_name: "Demo Member One", organization: "JAR medical", granted_at: iso(60 * 24 * 6) },
      { user_id: "u-2", email: "member.two@example.invalid", full_name: "Demo Member Two", organization: "Example University", granted_at: iso(60 * 24 * 2) },
      { user_id: "u-3", email: "no-name@example.invalid", full_name: "", organization: "", granted_at: iso(60 * 5) },
    ],
    requests: [
      { id: "r-1", user_id: "u-4", email: "applicant.a@example.invalid", full_name: "Demo Applicant A", organization: "Example Lab", message: messages.first || "I would like to try this project.", status: "pending", created_at: iso(60 * 3), decided_at: null },
      { id: "r-2", user_id: "u-5", email: "applicant.b@example.invalid", full_name: "Demo Applicant B", organization: "", message: "", status: "pending", created_at: iso(40), decided_at: null },
      { id: "r-3", user_id: "u-2", email: "member.two@example.invalid", full_name: "Demo Member Two", organization: "Example University", message: messages.member || "Interested in the project.", status: "approved", created_at: iso(60 * 24 * 3), decided_at: iso(60 * 24 * 2) },
      { id: "r-4", user_id: "u-6", email: "applicant.c@example.invalid", full_name: "Demo Applicant C", organization: "Example Corp", message: "A very long message to check wrapping: " + "lorem ipsum ".repeat(30).trim(), status: "rejected", created_at: iso(60 * 24 * 4), decided_at: iso(60 * 24 * 3) },
    ],
  };
  const wait = () => new Promise((r) => setTimeout(r, 250));
  return {
    async overview() { await wait(); return JSON.parse(JSON.stringify(db)); },
    async decide(id, decision) {
      await wait();
      const r = db.requests.find((x) => x.id === id);
      if (!r || r.status !== "pending") throw { code: "22023", message: "invalid-input" };
      r.status = decision;
      r.decided_at = new Date().toISOString();
      if (decision === "approved" && !db.members.some((m) => m.user_id === r.user_id)) {
        db.members.push({ user_id: r.user_id, email: r.email, full_name: r.full_name, organization: r.organization, granted_at: r.decided_at });
      }
    },
    async revoke(userId) {
      await wait();
      db.members = db.members.filter((m) => m.user_id !== userId);
    },
  };
}
