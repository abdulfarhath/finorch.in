# FINORCH extension: install guide for firm IT

This guide is for the person who manages browsers at a CA firm. It covers what the extension does, the permissions it asks for, how to install it on many PCs, how to revoke it and how to remove it.

Status (v3): the build makes an **unpacked folder only** (A-10). Nothing is packed, signed or published. Options 2 and 3 below need steps that the FINORCH owner does first. Each one is marked **Owner step**.

## 1. What the extension does and does not do

| Does | Does not |
|---|---|
| Opens a side panel that shows run steps and "Your turn" prompts | Store client values. The pairing token lives in `chrome.storage.session` and is cleared when the browser closes (A-28) |
| Reads the structure of a portal page (roles, labels, states) and sends it to the FINORCH server | Send field values to the AI. Values come from the server one at a time, at typing time, and are dropped after use |
| Fills fields and clicks controls, one server-checked act at a time | Do any gate. Login, captcha, OTP, Aadhaar, DSC, EVC, payment and final submit are always done by a person. The extension refuses to click gate-looking controls or type into password fields |
| Takes masked screenshots as evidence (value fields covered before capture) | Run on any site the FINORCH server has not allowlisted (a site rule the user confirmed in the app), or, in an `ask` build, that the user has not allowed in the side panel. It works only in the run's own tab |
| Records your own steps when training is stuck or you teach by hand (field values are hashed and dropped in the page; only the matching field name leaves the page) | Automate `*.gov.in` / `*.nic.in` while the server keeps `ORCHESH_GOV_AUTOMATION=off` (values: `off`, `fill`). There it only shows a field sheet with Copy buttons |

The extension talks only to one FINORCH server (`APP_URL`, fixed at build time) over HTTPS and WSS. Every request carries the device token. The server checks that the request `Origin` equals its `EXTENSION_ORIGIN`.

## 2. Permissions in the manifest

From `apps/extension/static/manifest.json` (Manifest V3, Chrome/Edge 116 or newer):

| Permission | Why |
|---|---|
| `sidePanel` | The FINORCH side panel (steps, gates, allowed sites, pairing) |
| `scripting` | Injects the content script into the top frame of an allowed portal tab only. There are no static content scripts |
| `storage` | `chrome.storage.session` only: device token, run state, field labels. No values |
| `alarms` | A 30-second tick that keeps the run connection alive and enforces the idle logout |
| `activeTab` | Needed by `captureVisibleTab` for masked evidence screenshots (section 3a). It gives access to one tab, only after the user clicks the FINORCH toolbar icon or presses its shortcut on that tab, and only until that tab goes to another site. No install warning |
| `commands`: `_execute_action` (manifest key, not a permission) | A keyboard shortcut for the toolbar icon (suggested `Alt+Shift+O`; change it at `chrome://extensions/shortcuts`). No install warning |
| `host_permissions`: `<APP_URL>/*` | The FINORCH server itself. In an `ask` build this is the only host granted at install |
| `optional_host_permissions`: `https://*/*`, `http://localhost/*` (`ask` build) | Not granted at install. This is only the range the extension may ask from; the user grants one portal host at a time in the side panel, and the extension never asks for a host the server has not listed. `http://localhost` is for the local simulator only |
| `host_permissions` also `https://*/*`, `http://localhost/*` (`all` build) | Granted at install, so there is no per-site Allow click. The browser then lists the extension as able to "read and change your data on all https sites"; the browser's own site-access setting can still narrow it. The extension's code still acts, reads pages, opens and records only on hosts of the server allow-list, in the run's own tab |

**Build option `ORCHESH_EXT_SITE_ACCESS`** (`all` \| `ask`, D-96). Default: `all` when `APP_URL` is a localhost URL (a developer build), `ask` for any other `APP_URL` (a firm or store build). Firms that want the per-site prompt keep `ask`.
| `externally_connectable`: `<APP_URL>/*` | Lets FINORCH web pages tell the extension to start a run or a training session. Only that origin can |

Not asked for, at install or later: `<all_urls>` (an `all` build holds `https://*/*` + `http://localhost/*`, never `<all_urls>`, never `file:`, `ftp:` or plain `http:` sites), `tabs`, `debugger`, `tabCapture`, `desktopCapture`, `cookies`, `webRequest`, `downloads`, `clipboardRead`.

The content security policy allows connections only to the FINORCH server's `https://` and `wss://` origin.

## 3. Allowed sites (allowlist)

- The FINORCH server owns the list: `GET /api/extension/allowlist`. It holds only sites whose rule a user confirmed in the app (not "stop", not "review needed"), up to 500 exact host names.
- The side panel shows each listed site under **Allowed sites**. `ask` build: the user clicks **Allow** once per site and the browser shows its own permission prompt. `all` build: a read-only list ("from your site rules") with a link to Settings › Site rules; no Allow button.
- A new site is added when the user confirms its site rule once in the FINORCH app (the `rule_confirm` card). That confirm is the user's decision to allow automation there.
- `ask` build: when a site leaves the server list, the extension removes its host grant by itself. `all` build: the install grant stays, and the site simply stops being used (the list is read fresh at every start).
- If the list cannot be fetched, no site is allowed.
- IT does not need to list portal hosts in policy. If firm policy blocks extensions on some hosts (`runtime_blocked_hosts` in `ExtensionSettings`), the extension cannot run there even if FINORCH allows it.

## 3a. Evidence screenshots: what the user is asked, and why

FINORCH keeps a masked screenshot at three moments of a run: after a form page is filled, before the final submit, and of the result page. Value fields are covered inside the page before the browser takes the picture. An unmasked picture is never taken.

Chrome and Edge let an extension screenshot a tab only in two cases: the extension holds access to **all** sites, or the user has just invoked the extension on that tab (`activeTab`). Access to the portal's own site is not enough. FINORCH does not ask for all sites, so the user does two things:

| The user does | When | Browser prompt |
|---|---|---|
| `ask` build only: clicks **Allow** for the portal site in the side panel | Once per site | Yes: "Read and change your data on `<site>`" |
| Clicks the FINORCH toolbar icon (or presses its shortcut) while the portal tab is in front | At the start of a run, and again each time the portal tab moves to another site (for example a payment or sign-in site) | None |

- The side panel shows **Evidence screenshots**: "Screenshots on", or "Screenshots off: needs you" with the step to take.
- Without the click, the run goes on but that moment has no screenshot. The side panel counts these, and the extension tells the FINORCH server which moment has none and why.
- Pin the FINORCH icon to the toolbar (puzzle icon → pin) so staff can reach it. With policy, Chrome: `ExtensionSettings` → `"<EXTENSION_ID>": { "toolbar_pin": "force_pinned" }`; Edge: `"toolbar_state": "force_shown"`. Check the current Google and Microsoft policy pages.
- The toolbar click gives FINORCH no access to other tabs or sites.

## 4. Install options

### Option 1: unpacked, for pilots (one PC at a time)

For a laptop test, build with the port from `.env`: `APP_URL=http://localhost:3100 pnpm --filter @orchesh/extension build` (site access `all`), then load `apps/extension/dist` unpacked. Brave works like Chrome (`brave://extensions`). After every rebuild, reload the extension on its card and reload the app tab: the app pairs it by itself. Set `EXTENSION_ORIGIN` in `.env` to `chrome-extension://<ID>` and restart `pnpm dev`. Do not move the `dist` folder (the ID depends on its path).

1. Get the built folder from the FINORCH owner. It is built against the firm's server URL:
   `APP_URL=https://<orchesh server> pnpm --filter @orchesh/extension build` writes `apps/extension/dist/`. `APP_URL` must be `https` unless it is `localhost`.
2. Copy the folder to a fixed path on the PC.
3. Open `chrome://extensions` (Edge: `edge://extensions`), turn on **Developer mode**, click **Load unpacked**, pick the folder.
4. Send the extension ID shown on the card to the FINORCH owner. The server's `EXTENSION_ORIGIN` must be `chrome-extension://<ID>`.

Limits: the manifest has no `key` (A-21), so the ID depends on the folder path and differs per PC. The server accepts one `EXTENSION_ORIGIN`. Use one PC per pilot server, or ask the owner to add a `key` (see 4.2, step 2). Developer mode must stay on, and Chrome may show a warning about developer-mode extensions at start-up.

### Option 2: enterprise policy, self-hosted CRX (many PCs)

**Owner steps first** (not done by the build, A-10, A-21):

1. Build `dist/` against the firm's server URL, as in Option 1.
2. Fix the extension ID. Make one private key, kept by the owner only. Put its public key, base64 encoded, in the manifest as `"key"`. The ID is derived from it, so unpacked and packed copies share one ID.
3. Add `"update_url": "https://<your host>/orchesh/update.xml"` to the manifest. Chrome uses it for later updates.
4. Pack and sign `dist/` into a `.crx` with that private key. For example, from Chrome's **Pack extension** button on `chrome://extensions`, or `chrome --pack-extension=<dist folder> --pack-extension-key=<key.pem>`.
5. Set the server's `EXTENSION_ORIGIN` (and the CDK context `extensionOrigin` in `infra/cdk.json`) to `chrome-extension://<fixed ID>`.
6. Host the `.crx` and `update.xml` over HTTPS.

`update.xml`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="<EXTENSION_ID>">
    <updatecheck codebase="https://<your host>/orchesh/orchesh-0.1.0.crx" version="0.1.0" />
  </app>
</gupdate>
```

`version` must equal `"version"` in the packed manifest (now `0.1.0`). For an update, raise the manifest version, pack again with the same key, upload the new `.crx` and change both values in `update.xml`.

**IT step: force-install by policy.** The policy value is `<EXTENSION_ID>;<update.xml URL>`.

Windows, Chrome (registry or the matching ADMX setting "Configure the list of force-installed apps and extensions"):

```reg
Windows Registry Editor Version 5.00

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist]
"1"="<EXTENSION_ID>;https://<your host>/orchesh/update.xml"
```

Windows, Edge:

```reg
Windows Registry Editor Version 5.00

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge\ExtensionInstallForcelist]
"1"="<EXTENSION_ID>;https://<your host>/orchesh/update.xml"
```

Linux, Chrome: `/etc/opt/chrome/policies/managed/orchesh.json` (Edge: `/etc/opt/edge/policies/managed/orchesh.json`):

```json
{
  "ExtensionInstallForcelist": [
    "<EXTENSION_ID>;https://<your host>/orchesh/update.xml"
  ]
}
```

macOS: set the same `ExtensionInstallForcelist` array in a configuration profile for `com.google.Chrome` or `com.microsoft.Edge`.

Notes:

- Use a free number (`"1"`, `"2"`, …) if the key already has entries.
- Chrome and Edge on Windows and macOS install off-store extensions by policy only on managed devices (domain-joined, MDM-enrolled, or enrolled in the browser's cloud management). Check the current Google and Microsoft policy pages for your setup.
- Check the result at `chrome://policy` / `edge://policy` and `chrome://extensions`. A force-installed extension cannot be turned off or removed by the user.
- `ExtensionInstallAllowlist` is needed only if the firm blocks all extensions with `ExtensionInstallBlocklist: ["*"]`. Then add the FINORCH ID to the allowlist too.

### Option 3: Chrome Web Store / Edge Add-ons (not done)

v3 is not published. If the owner publishes it later, the policy value becomes `<store ID>` with the store update URL, and the server's `EXTENSION_ORIGIN` must use the store ID.

### Version pinning

`docs/11` asks for a version pin per firm. In v3 the server records each device's extension version (shown in Settings → Extension devices) but does not reject old versions. Control versions through `update.xml`.

## 5. Pair a browser

The extension does nothing until it is paired to one FINORCH account.

**Automatic (D-96):** open the FINORCH app in the same browser profile while signed in. The app asks the extension whether it is paired; if not, it makes a one-time code for the signed-in user and hands it to the extension over the app-origin-only channel. Nothing to type. The same happens again after a browser restart or the idle logout. A line at the bottom of the app page says "Extension connected", or why not.

**By hand (fallback: another browser profile, or the app is set to another extension id):**

1. Click the FINORCH toolbar icon. The side panel opens.
2. Click **Open pairing page**, or in the FINORCH app go to Settings → Extension devices → **Pair a device**. The page shows an 8-character code. It works once and expires after 10 minutes.
3. In the side panel, type a device name (for example "Office PC 3") and the code, then click **Pair**.

Pairing is limited to 10 attempts per 10 minutes per address; the app makes at most 5 automatic codes per user per 10 minutes.

## 6. Revoke a device

- In the FINORCH app: Settings → Extension devices → **Revoke** on the device's row. The server closes its open connection at once and refuses its token from then on.
- In the side panel: **Unpair**.
- Either way, pairing again needs a new code.

## 7. Remove the extension

| Installed by | Remove by |
|---|---|
| Unpacked (Option 1) | `chrome://extensions` / `edge://extensions` → FINORCH → **Remove** |
| Policy (Option 2) | Delete the entry from `ExtensionInstallForcelist` (registry value, policy JSON or profile). The browser removes the extension at the next policy refresh (`chrome://policy` → **Reload policies**) or restart |
| Block it everywhere | Add `<EXTENSION_ID>` to `ExtensionInstallBlocklist` (same registry paths with `ExtensionInstallBlocklist` in place of `ExtensionInstallForcelist`) |

Also revoke the device in Settings → Extension devices (section 6). Removing the extension does not delete anything on the FINORCH server. There are no client values on the PC to clean up.

## 8. Shared office PCs

- **Idle logout:** after 30 minutes without side panel activity (or gate Continue), the extension drops its device token. Opening the FINORCH app (signed in) pairs it again by itself, so the app sign-in is what protects an unattended PC: lock the screen and sign out of the app. A run that waits more than 30 minutes with no user activity is logged out too.
- **Session storage only:** the token and run state are in `chrome.storage.session`. Closing the browser clears them. Nothing is kept on disk by the extension.
- **App sign-in:** the FINORCH web session also ends after 30 minutes idle by default (`SESSION_IDLE_MINUTES` on the server). There is no "trust this device".
- Use a separate browser profile per staff member. Each person pairs their own profile to their own FINORCH account.
- Gates still need the person at the PC: DSC tokens, OTP phones and Aadhaar stay with the human.
