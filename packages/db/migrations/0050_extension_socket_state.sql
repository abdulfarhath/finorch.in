-- D-startcard6 (SHORTCUTS 415 closed): "Your Chrome is connected" from the extension's live socket, not only "seen in 30 min".
-- extension_sessions.socket_state: the device's last run socket as the WebSocket gateway saw it: 'open' (a socket is up; the
--   process holding it refreshes last_seen every 30 s), 'closed' (closed cleanly: 1000 or an app close code; the Chrome was
--   there), 'dropped' (the socket went away: 1001, 1005, 1006; the Chrome was closed or lost its network).
-- extension_sessions.socket_at: when that state was written. Null both: no socket seen yet (the 30 min rule applies).
-- RLS: extension_sessions stays owned (owner_only); orchesh_secure_tables() is run again as every migration does.
-- Rollback (by hand): ALTER TABLE extension_sessions DROP CONSTRAINT extension_sessions_socket_state, DROP COLUMN socket_at, DROP COLUMN socket_state.
ALTER TABLE "extension_sessions" ADD COLUMN "socket_state" text;--> statement-breakpoint
ALTER TABLE "extension_sessions" ADD COLUMN "socket_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "extension_sessions" ADD CONSTRAINT "extension_sessions_socket_state" CHECK ("socket_state" IS NULL OR "socket_state" IN ('open', 'closed', 'dropped'));--> statement-breakpoint
SELECT orchesh_secure_tables();
