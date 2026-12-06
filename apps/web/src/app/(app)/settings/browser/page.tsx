import type { Metadata } from "next";
import { SETTINGS_TERMS as T, SHELL_TERMS } from "@orchesh/shared";
import { extensionId } from "@/lib/extension-id";
import { DownloadsToggle } from "../DownloadsToggle";

export const metadata: Metadata = { title: SHELL_TERMS.settings.sections.browser };

/** D-168 / U10: Settings › This browser: the extension connects by itself (no pairing to do), and the downloads switch. */
export default function SettingsBrowserPage() {
  return (
    <section className="panel" id="browser" aria-labelledby="browser-h">
      <div className="section-head"><h2 id="browser-h">{T.sections.browser}</h2></div>
      <div className="well card">
        <p className="note">{T.extensionHelp}</p>
        <DownloadsToggle extensionId={extensionId()} />
      </div>
    </section>
  );
}
