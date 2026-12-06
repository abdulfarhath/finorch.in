import type { Metadata } from "next";
import { SETTINGS_TERMS, SHELL_TERMS } from "@orchesh/shared";
import { requireUser } from "@/lib/session";
import { OldAnchor } from "./OldAnchor";
import { SavedDetails } from "./SavedDetails";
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
      <SavedDetails />
      <ThemeChoice />
    </>
  );
}
