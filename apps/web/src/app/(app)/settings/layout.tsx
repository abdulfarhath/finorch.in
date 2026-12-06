import { SETTINGS_TERMS as T } from "@orchesh/shared";
import { SettingsNav } from "./SettingsNav";

/**
 * D-168 / U10 (owner, 6 Dec night): settings in one place, like Claude and ChatGPT settings: the left list of sections
 * (sections.ts) and the section open now beside it. On a phone the list is a row of tabs above the section.
 */
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div className="section-head settings-title"><h1>{T.pageTitle}</h1></div>
      <div className="settings-grid">
        <SettingsNav />
        <div className="settings-body">{children}</div>
      </div>
    </>
  );
}
