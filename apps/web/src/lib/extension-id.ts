/**
 * The extension id from EXTENSION_ORIGIN (`chrome-extension://<id>`), for `chrome.runtime.sendMessage`
 * from an app page (externally_connectable). The id is public (it is in the origin); no secret is exposed.
 * Unset or malformed → null, and the page tells the user to open the extension instead.
 */
export function extensionId(): string | null {
  return /^chrome-extension:\/\/([a-p]{32})$/.exec(process.env.EXTENSION_ORIGIN ?? "")?.[1] ?? null;
}
