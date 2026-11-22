import Link from "next/link";
import { SETTINGS_TERMS as T } from "@orchesh/shared";

const HREF = { keys: "/settings", rules: "/settings/rules", account: "/settings/security" } as const;

/** The three settings tabs (SettingsKeys.html). Server component: plain links, aria-current on the open one. */
export function SettingsTabs({ current }: { current: keyof typeof HREF }) {
  return (
    <>
      <div className="section-head"><h1>{T.pageTitle}</h1></div>
      <nav className="tabs" aria-label={T.tabsLabel}>
        {(Object.keys(HREF) as (keyof typeof HREF)[]).map((k) => (
          <Link key={k} className="tab" href={HREF[k]} aria-current={current === k ? "page" : undefined}>
            {T.tabs[k]}
          </Link>
        ))}
      </nav>
    </>
  );
}
