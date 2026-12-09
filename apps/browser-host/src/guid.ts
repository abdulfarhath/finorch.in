// Chrome's download ids: UUID-like. Anything else is never turned into a path. (Its own file: the root launcher imports it and nothing else of downloads.ts.)
export const GUID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/;
