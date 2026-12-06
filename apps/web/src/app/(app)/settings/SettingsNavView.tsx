/** @jsxRuntime automatic */
import Link from "next/link";
import { SHELL_TERMS } from "@orchesh/shared";
import { SECTIONS, sectionHref, type Section } from "./sections";

const T = SHELL_TERMS.settings;

/**
 * D-168 / U10 (owner, 6 Dec night; like Claude and ChatGPT settings): the left list of settings sections, the one open
 * now marked, then a help link (on a phone the menu has no help icon). Hook-free, so it renders in a unit test.
 */
export function SettingsNavView({ current }: { current: Section }) {
  return (
    <nav className="settings-nav" aria-label={T.listLabel}>
      <ul className="settings-nav-list">
        {SECTIONS.map((s) => (
          <li key={s}>
            <Link className="settings-nav-row" href={sectionHref(s)} aria-current={s === current ? "page" : undefined}>{T.sections[s]}</Link>
          </li>
        ))}
        <li className="settings-nav-help">
          <Link className="settings-nav-row" href="/help">{SHELL_TERMS.nav.help}</Link>
        </li>
      </ul>
    </nav>
  );
}
