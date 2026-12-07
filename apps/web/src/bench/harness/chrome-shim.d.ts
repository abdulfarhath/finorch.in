// The extension's device.ts is imported by the bench (ext-build.bench.ts) with a fake `chrome` on globalThis. Only the
// parts device.ts reads are typed; the extension's own build uses the real chrome types.
declare const chrome: {
  storage: { session: { get(keys: string | string[]): Promise<Record<string, unknown>>; set(patch: object): Promise<void>; remove(keys: string | string[]): Promise<void> } };
  runtime: { getManifest(): { version: string } };
};
