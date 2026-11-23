/**
 * Client side of a session upload (POST /api/sessions/:id/files, multipart `name` + `file`). `route` is
 * SESSION_UPLOAD_ROUTE (lib/sessions-api.ts) with `:id` in it. Returns an error text or null.
 */
export async function uploadToSession(route: string, sessionId: string, name: string, file: File): Promise<string | null> {
  const body = new FormData();
  body.set("name", name);
  body.set("file", file);
  try {
    const res = await fetch(route.replace(":id", encodeURIComponent(sessionId)), { method: "POST", body, redirect: "error" });
    if (res.ok) return null;
    const j = (await res.json().catch(() => null)) as { error?: string } | null;
    return j?.error ?? "The file was not attached.";
  } catch {
    return "The file was not attached.";
  }
}

/** The name the AI sees for a file attached from the order box: `file.<base name>` (the user can rename it on the session page). */
export function fileNameOf(f: File): string {
  // shortcut: the order box names the file after its base name, not by asking the user — upgrade: ask for the name (Session.html "name it")
  const base = f.name.replace(/\.[^.]*$/, "").toLowerCase().normalize("NFKC").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
  return `file.${base || "upload"}`;
}
