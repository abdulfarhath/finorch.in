/**
 * D-stop (15 Dec 2026, owner): Settings › Security › Saved logins. The owner's own write path for a site login: a user name and a
 * password per site host, stored as encrypted profile values (putProfileValue: the vault) under the names code types them by:
 * `session.username_<host>` (usernameNameFor) and `session.password_<host>` (secretNameFor). The password is write-only: it is never
 * read back here, never echoed to the page, a log, an audit row or a model. The list shows the host and the user name only.
 */
import { forgetProfileValue, profileNameOf, profileValueRows, putProfileValue, readProfileValueForTyping, type Tx } from "@orchesh/db";
import { secretNameFor, usernameNameFor } from "@orchesh/shared";
import { auditAs } from "./audit";

/** A site host the owner typed: "https://Login.Example.com:443/x" -> "login.example.com". null = not a host. */
export function loginHostOf(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  if (!t || t.length > 253) return null;
  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(t) ? t : `https://${t}`).hostname;
  } catch {
    return null;
  }
  return /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/.test(host) ? host : null;
}

const USER_LABEL = "User name for ";
const PASS_LABEL = "Password for ";

/** Saves (or replaces) one site login. The values go only into the vault; the audit row names the host. */
export async function saveSiteLogin(tx: Tx, userId: string, i: { host: string; username: string; password: string }): Promise<boolean> {
  const host = loginHostOf(i.host);
  if (!host || !i.username.trim() || !i.password) return false;
  await putProfileValue(tx, { userId, name: usernameNameFor(host), value: i.username.trim(), source: "you", label: `${USER_LABEL}${host}` });
  await putProfileValue(tx, { userId, name: secretNameFor(host), value: i.password, source: "you", label: `${PASS_LABEL}${host}` });
  await auditAs(tx, { userId, actor: "user" }, "profile.login.save", userId, host);
  return true;
}

/** The saved logins: host and user name. Never a password (it is not read). */
export async function savedLogins(tx: Tx, userId: string): Promise<{ host: string; username: string | null }[]> {
  const rows = await profileValueRows(tx, userId);
  const out: { host: string; username: string | null }[] = [];
  // shortcut: the host is read back from the password row's label (checked against the row's name) — upgrade: a saved_logins table (host, username name, secret name)
  for (const r of rows) {
    if (!r.name.startsWith("profile.password_") || !r.label.startsWith(PASS_LABEL)) continue;
    const host = loginHostOf(r.label.slice(PASS_LABEL.length));
    if (!host || profileNameOf(secretNameFor(host)) !== r.name) continue;
    const user = await readProfileValueForTyping(tx, userId, profileNameOf(usernameNameFor(host))).catch(() => null);
    out.push({ host, username: user?.value ?? null });
  }
  return out;
}

/** Forgets one site login (both values and their vault rows). */
export async function forgetSiteLogin(tx: Tx, userId: string, rawHost: string): Promise<boolean> {
  const host = loginHostOf(rawHost);
  if (!host) return false;
  const a = await forgetProfileValue(tx, userId, usernameNameFor(host));
  const b = await forgetProfileValue(tx, userId, secretNameFor(host));
  if (a || b) await auditAs(tx, { userId, actor: "user" }, "profile.login.forget", userId, host);
  return a || b;
}
