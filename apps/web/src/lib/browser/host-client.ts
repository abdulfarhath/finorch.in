/** D-srv: the :3100 server's calls to the browser-host (internal network, shared secret). */
export interface HostClient {
  start(o: { userId: string; start: Record<string, unknown>; pairCode?: string }): Promise<{ ok: boolean; error?: string }>;
  takeover(o: { userId: string; runId: string; on: boolean }): Promise<boolean>;
  end(o: { userId: string; runId: string }): Promise<void>;
  streamUrl(o: { userId: string; runId: string }): string;
  headers(): Record<string, string>;
}

export function hostConfig(env: Record<string, string | undefined> = process.env): { url: string; secret: string } | null {
  const secret = env.BROWSER_HOST_SECRET;
  if (!secret || secret.length < 16) return null;
  return { url: (env.BROWSER_HOST_URL ?? "http://127.0.0.1:4300").replace(/\/$/, ""), secret };
}

export function httpHostClient(cfg: { url: string; secret: string }, fetchImpl: typeof fetch = fetch): HostClient {
  const headers = { "content-type": "application/json", "x-host-secret": cfg.secret };
  const post = async (path: string, body: unknown): Promise<unknown> => {
    const r = await fetchImpl(`${cfg.url}/${path}`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(45_000) });
    if (!r.ok) throw new Error(`browser host ${path} ${r.status}`);
    return r.json();
  };
  return {
    start: async ({ userId, start, pairCode }) => {
      const r = (await post("sessions/start", { userId, start, ...(pairCode ? { pairCode } : {}) })) as { ok?: boolean; error?: string } | undefined;
      return { ok: r?.ok === true, ...(r?.error ? { error: r.error } : {}) };
    },
    takeover: async (o) => ((await post("sessions/takeover", o)) as { ok?: boolean }).ok === true,
    end: async (o) => void (await post("sessions/end", o)),
    streamUrl: ({ userId, runId }) => `${cfg.url.replace(/^http/, "ws")}/stream?userId=${encodeURIComponent(userId)}&runId=${encodeURIComponent(runId)}`,
    headers: () => ({ "x-host-secret": cfg.secret }),
  };
}
