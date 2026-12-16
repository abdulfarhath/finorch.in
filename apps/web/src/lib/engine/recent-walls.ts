/**
 * Live run 8 (ae-search-l1 then ae-contact-l1, and the same at L4): automationexercise.com kept this browser on its "your request
 * is being verified" page (the run stopped plainly at the bot wall); the next run's start page on the same site never loaded in
 * the run tab, and that run waited at a setup card whose last words were "A safety rule stopped me". The site had refused this
 * browser minutes before, so a start page there that does not load is the same refusal: said plainly, the run stops like a bot
 * wall (training.ts). In memory of this server only (one browser per server in this product); never saved, no page text.
 * Pure (no `@/` imports).
 */

/** A wall older than this says nothing about the site now. */
export const RECENT_WALL_MS = 30 * 60_000;
const MAX_HOSTS = 200;

const walls = new Map<string, number>();

/** "www.x.com" and "x.com" are one site here. */
const siteKey = (host: string) => host.toLowerCase().replace(/:\d+$/, "").replace(/^www\./, "");

/** Notes that `host` showed this browser a bot wall at `now`. */
export function noteWall(host: string | null | undefined, now = Date.now()): void {
  if (!host) return;
  const k = siteKey(host);
  walls.delete(k);
  walls.set(k, now);
  while (walls.size > MAX_HOSTS) walls.delete(walls.keys().next().value!);
}

/** True when `host` showed this browser a bot wall within RECENT_WALL_MS before `now`. */
export function recentWall(host: string | null | undefined, now = Date.now()): boolean {
  if (!host) return false;
  const at = walls.get(siteKey(host));
  return at !== undefined && now - at >= 0 && now - at <= RECENT_WALL_MS;
}

/** Tests only. */
export function clearWalls(): void { walls.clear(); }
