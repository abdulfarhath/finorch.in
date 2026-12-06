\set ON_ERROR_STOP 1
DO $$
DECLARE n int; ok boolean;
BEGIN
  -- Backfill: runs.chat_id from chat_task_state.run_id and a paused parked run; chats.agent_id / subagent_id from the run's skill.
  SELECT count(*) INTO n FROM runs WHERE chat_id = '00000000-0000-7000-8000-000000000021';
  IF n <> 2 THEN RAISE EXCEPTION 'backfill runs.chat_id: % rows', n; END IF;
  SELECT count(*) INTO n FROM chats WHERE id = '00000000-0000-7000-8000-000000000021'
    AND agent_id = '00000000-0000-7000-8000-000000000031' AND subagent_id = '00000000-0000-7000-8000-000000000041';
  IF n <> 1 THEN RAISE EXCEPTION 'backfill chats.agent_id/subagent_id'; END IF;
  -- Trigger: running -> needs_repair -> running is legal; needs_repair -> done is not.
  UPDATE runs SET status = 'needs_repair' WHERE id = '00000000-0000-7000-8000-000000000061';
  UPDATE runs SET status = 'running' WHERE id = '00000000-0000-7000-8000-000000000061';
  UPDATE runs SET status = 'needs_repair' WHERE id = '00000000-0000-7000-8000-000000000061';
  ok := false;
  BEGIN UPDATE runs SET status = 'done' WHERE id = '00000000-0000-7000-8000-000000000061';
  EXCEPTION WHEN others THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'trigger let needs_repair -> done through'; END IF;
  -- Per-chat slot: a second active run in chat A is refused; a run in chat B is fine; paused does not hold the slot.
  ok := false;
  BEGIN INSERT INTO runs (id, user_id, session_id, chat_id, mode, status) VALUES ('00000000-0000-7000-8000-000000000063', '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000011', '00000000-0000-7000-8000-000000000021', 'replay', 'queued');
  EXCEPTION WHEN unique_violation THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'per-chat unique index did not refuse a second active run'; END IF;
  INSERT INTO runs (id, user_id, session_id, chat_id, mode, status) VALUES ('00000000-0000-7000-8000-000000000064', '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000011', '00000000-0000-7000-8000-000000000022', 'replay', 'queued');
  SELECT count(*) INTO n FROM pg_indexes WHERE indexname = 'runs_one_active_per_session';
  IF n <> 0 THEN RAISE EXCEPTION 'old per-session index still there'; END IF;
  -- runs.tab_origin exists.
  UPDATE runs SET tab_id = 41, tab_origin = 'web.whatsapp.com' WHERE id = '00000000-0000-7000-8000-000000000064';
END $$;

-- controller_events as the app role under RLS: claim once; the second claim is a no-op; another user sees nothing.
SET ROLE orchesh_app;
SELECT set_config('app.user_id', '00000000-0000-7000-8000-000000000001', false);
DO $$
DECLARE n int;
BEGIN
  WITH c AS (INSERT INTO controller_events (event_id, chat_id) VALUES ('ev-1', '00000000-0000-7000-8000-000000000021') ON CONFLICT DO NOTHING RETURNING event_id) SELECT count(*) INTO n FROM c;
  IF n <> 1 THEN RAISE EXCEPTION 'first claim: %', n; END IF;
  WITH c AS (INSERT INTO controller_events (event_id, chat_id) VALUES ('ev-1', '00000000-0000-7000-8000-000000000021') ON CONFLICT DO NOTHING RETURNING event_id) SELECT count(*) INTO n FROM c;
  IF n <> 0 THEN RAISE EXCEPTION 'second claim of the same event: %', n; END IF;
  SELECT count(*) INTO n FROM controller_events WHERE user_id = '00000000-0000-7000-8000-000000000001';
  IF n <> 1 THEN RAISE EXCEPTION 'user_id default app_user_id()'; END IF;
END $$;
SELECT set_config('app.user_id', '00000000-0000-7000-8000-000000000002', false);
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM controller_events;
  IF n <> 0 THEN RAISE EXCEPTION 'RLS: another user sees % rows', n; END IF;
  -- The key is per user: B's own row with the same event id is new. (A foreign key check does not go through RLS, so
  -- claimEvent checks the chat under RLS first; here the row only proves the per-user key and B cannot see A's row.)
  WITH c AS (INSERT INTO controller_events (event_id, chat_id) VALUES ('ev-1', '00000000-0000-7000-8000-000000000021') ON CONFLICT DO NOTHING RETURNING user_id) SELECT count(*) INTO n FROM c WHERE user_id = '00000000-0000-7000-8000-000000000002';
  IF n <> 1 THEN RAISE EXCEPTION 'per-user key'; END IF;
  -- RLS WITH CHECK: B cannot write a row owned by A.
  BEGIN
    INSERT INTO controller_events (event_id, user_id, chat_id) VALUES ('ev-9', '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000021');
    RAISE EXCEPTION 'RLS let user B write a row of user A';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
DO $$
DECLARE n int;
BEGIN
  -- Chat delete cascades to its events; created_at index exists.
  DELETE FROM chat_task_state; UPDATE runs SET chat_id = NULL; DELETE FROM chats WHERE id = '00000000-0000-7000-8000-000000000021';
  SELECT count(*) INTO n FROM controller_events;
  IF n <> 0 THEN RAISE EXCEPTION 'chat delete did not cascade: %', n; END IF; -- both users' rows of that chat
  SELECT count(*) INTO n FROM pg_indexes WHERE indexname = 'controller_events_created_at_idx';
  IF n <> 1 THEN RAISE EXCEPTION 'created_at index missing'; END IF;
END $$;
