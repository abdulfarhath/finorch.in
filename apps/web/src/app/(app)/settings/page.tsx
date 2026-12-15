import type { Metadata } from "next";
import { eq, TRAIL_RETENTION_DAYS, users } from "@orchesh/db";
import { SETTINGS_TERMS, SHELL_TERMS } from "@orchesh/shared";
import { requireUser, withRequestUser } from "@/lib/session";
import { freeMode, stopFinalOf } from "@/lib/policy";
import { FreeModeToggle } from "./FreeModeToggle";
import { StopFinalToggle } from "./StopFinalToggle";
import { OldAnchor } from "./OldAnchor";
import { SavedDetails } from "./SavedDetails";
import { TrailRetention } from "./TrailRetention";
import { ThemeChoice } from "./ThemeChoice";

export const metadata: Metadata = { title: SETTINGS_TERMS.pageTitle };

const T = SHELL_TERMS.settings;

/**
 * D-168 / U10: Settings › Profile (the menu's avatar + name opens it): the user's name and email, the theme, and
 * (CORE2-1b) the saved details: the user's profile values by name, change and forget.
 * The other sections are routes beside it (sections.ts); old `/settings#anchor` links move there (OldAnchor).
 */
export default async function SettingsProfilePage() {
  const user = await requireUser();
  const free = await withRequestUser((tx, u) => freeMode(tx, u.id));
  const stop = await withRequestUser((tx, u) => stopFinalOf(tx, u.id));
  const trailDays = await withRequestUser(async (tx, u) => {
    const [row] = await tx.select({ s: users.settings }).from(users).where(eq(users.id, u.id)).limit(1);
    return row?.s.trailRetentionDays ?? TRAIL_RETENTION_DAYS;
  });
  return (
    <>
      <OldAnchor />
      <section className="panel" id="profile" aria-labelledby="profile-h">
        <div className="section-head"><h2 id="profile-h">{T.sections.profile}</h2></div>
        <dl className="well kv settings-kv">
          <dt>{T.name}</dt><dd>{user.name}</dd>
          <dt>{T.email}</dt><dd>{user.email}</dd>
        </dl>
      </section>
      <StopFinalToggle initial={stop} />
      <FreeModeToggle initial={free} />
      <SavedDetails />
      <TrailRetention initial={trailDays} />
      <ThemeChoice />
    </>
  );
}
