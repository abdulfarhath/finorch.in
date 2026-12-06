import type { UploadScope } from "@/lib/session-upload";

/**
 * Client side of a session upload (POST /api/sessions/:id/files, multipart `name` + `file`). `route` is
 * SESSION_UPLOAD_ROUTE (lib/sessions-api.ts) with `:id` in it. CORE2-1b: `scope` names the order the file is given
 * for (the run of a missing_data card, or the chat with no run open), so the values read from it go to that order.
 * Returns an error text or null.
 */
export async function uploadToSession(
  route: string, sessionId: string, name: string, file: File, onProgress?: (loaded: number) => void, scope: UploadScope = {},
): Promise<string | null> {
  const body = new FormData();
  body.set("name", name);
  body.set("file", file);
  if (scope.runId) body.set("runId", scope.runId);
  else if (scope.chatId) body.set("chatId", scope.chatId);
  if (onProgress) return postWithProgress(route.replace(":id", encodeURIComponent(sessionId)), body, onProgress);
  try {
    const res = await fetch(route.replace(":id", encodeURIComponent(sessionId)), { method: "POST", body, redirect: "error" });
    if (res.ok) return null;
    const j = (await res.json().catch(() => null)) as { error?: string } | null;
    return j?.error ?? "The file was not attached.";
  } catch {
    return "The file was not attached.";
  }
}

/**
 * The same POST through XMLHttpRequest, because fetch does not report upload progress (VCFO Suite `ask-api.ts`).
 * A redirect is refused like `redirect: "error"` above: the final address must be the one asked for.
 */
function postWithProgress(url: string, body: FormData, onProgress: (loaded: number) => void): Promise<string | null> {
  const failed = "The file was not attached.";
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onerror = () => resolve(failed);
    xhr.onabort = () => resolve(failed);
    xhr.onload = () => {
      if (xhr.responseURL && new URL(xhr.responseURL).pathname !== new URL(url, location.href).pathname) return resolve(failed);
      if (xhr.status >= 200 && xhr.status < 300) return resolve(null);
      try {
        const j = JSON.parse(xhr.responseText) as { error?: unknown } | null;
        resolve(typeof j?.error === "string" ? j.error : failed);
      } catch {
        resolve(failed);
      }
    };
    xhr.send(body);
  });
}

/** The name the AI sees for a file attached from the order box: `file.<base name>` (the user can rename it on the session page). */
export function fileNameOf(f: File): string {
  // shortcut: the order box names the file after its base name, not by asking the user — upgrade: ask for the name (Session.html "name it")
  const base = f.name.replace(/\.[^.]*$/, "").toLowerCase().normalize("NFKC").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
  return `file.${base || "upload"}`;
}
