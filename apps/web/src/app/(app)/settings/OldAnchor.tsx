"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { sectionHref, sectionOfHash } from "./sections";

/**
 * D-168: an old link to loop 9.8's one long settings page (`/settings#sites`, `#memory` …) opens the section that
 * holds that content now. The hash never reaches the server, so this runs in the browser.
 */
export function OldAnchor() {
  const router = useRouter();
  useEffect(() => {
    const s = sectionOfHash(window.location.hash);
    if (s && s !== "profile") router.replace(`${sectionHref(s)}${window.location.search}`);
  }, [router]);
  return null;
}
