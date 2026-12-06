"use client";

import { usePathname } from "next/navigation";
import { sectionOfPath } from "./sections";
import { SettingsNavView } from "./SettingsNavView";

/** The settings section list with the section open now marked (from the path). */
export function SettingsNav() {
  return <SettingsNavView current={sectionOfPath(usePathname())} />;
}
