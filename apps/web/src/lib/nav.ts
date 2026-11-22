import { ChartColumn, GraduationCap, House, Puzzle, Settings, Bot, type LucideIcon } from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon };

/** Side nav sections (docs/09 §2). Also used by the top bar breadcrumb. */
export const MAIN_NAV: NavItem[] = [
  { href: "/", label: "Orchestrator", icon: House },
  { href: "/teach", label: "Teach", icon: GraduationCap },
];
export const AGENTS_NAV: NavItem = { href: "/agents", label: "Agents", icon: Bot };
export const WORKSPACE_NAV: NavItem[] = [
  { href: "/skills", label: "Skills", icon: Puzzle },
  { href: "/usage", label: "Usage", icon: ChartColumn },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function navLabel(pathname: string): string {
  const all = [...MAIN_NAV, AGENTS_NAV, ...WORKSPACE_NAV];
  const segment = "/" + (pathname.split("/")[1] ?? "");
  return all.find((item) => item.href === segment)?.label ?? "Orchestrator";
}
