// CORE2-6 (D-live1): the side panel footer line: this extension's version and the app's build id (GET /api/build,
// CONTRACT.md §2). When the app sets MIN_EXTENSION_VERSION above ours, the line asks for an update instead.
import { BUILD_TERMS as W, type BuildInfo, buildSha, EXT_BUILD_DIFFERS_LINE, EXT_OUTDATED_LINE, PROTOCOL_VERSION, versionBelow, zBuildInfo } from "@orchesh/shared";

/** The /api/build answer, checked (trust boundary). Anything else = null (shown as "app not reachable"). */
export const parseBuild = (raw: unknown): BuildInfo | null => {
  const r = zBuildInfo.safeParse(raw);
  return r.success ? r.data : null;
};

export function buildLine(extVersion: string, app: BuildInfo | null, extBuild = "", protocol = PROTOCOL_VERSION): { text: string; title: string; warn: boolean } {
  // A4: another protocol = this extension cannot run what the app sends: loud. Same protocol, another commit: soft.
  if (app?.protocol !== undefined && app.protocol !== protocol)
    return { text: EXT_OUTDATED_LINE, title: `${W.ext} ${W.build} ${extBuild || "?"} · ${W.app} ${W.build} ${app.id}`, warn: true };
  if (app?.min_ext_version && versionBelow(extVersion, app.min_ext_version))
    return { text: W.updateExt(app.min_ext_version), title: `${W.app} ${W.build} ${app.id}`, warn: true };
  const ext = `${W.ext} ${extVersion}${extBuild ? ` ${W.build} ${extBuild}` : ""}`;
  const mine = buildSha(extBuild);
  if (app && mine !== null && app.sha !== null && mine !== app.sha)
    return { text: `${ext} · ${EXT_BUILD_DIFFERS_LINE}`, title: `${W.app} ${W.build} ${app.id}`, warn: true };
  if (!app) return { text: `${ext} · ${W.appUnreachable}`, title: ext, warn: false };
  return {
    text: `${ext} · ${W.app} ${W.build} ${app.sha ?? W.noGit}${app.dirty ? "+" : ""}`,
    title: `${W.app} ${W.build} ${app.id}`,
    warn: false,
  };
}
