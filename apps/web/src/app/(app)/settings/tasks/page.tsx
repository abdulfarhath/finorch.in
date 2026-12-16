import type { Metadata } from "next";
import { SHELL_TERMS } from "@orchesh/shared";
import { taskSettingsOf } from "@/lib/browser/task-settings";
import { withRequestUser } from "@/lib/session";
import { TaskSettings } from "./TaskSettings";

export const metadata: Metadata = { title: SHELL_TERMS.settings.sections.tasks };

/** D-cloudrun6: Settings › Tasks: where tasks run (ask by default) and "stay signed in on the live browser" per site (off by default). */
export default async function SettingsTasksPage() {
  const s = await withRequestUser((tx, u) => taskSettingsOf(tx, u.id));
  return <TaskSettings initialWhere={s.defaultWhere} initialSites={s.keepSignedIn} />;
}
