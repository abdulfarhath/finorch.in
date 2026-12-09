// Chrome-free and config-free on purpose: the bench fake extension and a unit test import it.

/**
 * Fix allow-loop (run 01a25c98): the cached allow-list can predate a site rule the server wrote mid-run (free mode
 * auto-allow; with site access `all` no permissions.onAdded ever fires). On a miss the cache is dropped and the list is
 * fetched ONCE more; the URL is refused only when the fresh list lacks it too. `load` returns the cached list, `drop`
 * forgets it. Returns the list that decided.
 */
export async function allowedWithRefetch(url: string, load: () => Promise<string[]>, drop: () => void, isAllowedUrl: (url: string, hosts: string[]) => boolean): Promise<{ ok: boolean; hosts: string[] }> {
  const cached = await load();
  if (isAllowedUrl(url, cached)) return { ok: true, hosts: cached };
  drop();
  const fresh = await load();
  return { ok: isAllowedUrl(url, fresh), hosts: fresh };
}
