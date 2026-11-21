"use client";

import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Flips <html data-theme> between dark (default) and light; the choice is kept in localStorage. */
export function ThemeToggle() {
  function toggle() {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {
      // Storage blocked: the theme still applies until reload.
    }
  }

  return (
    <Button variant="ghost" size="icon" onClick={toggle} aria-label="Switch between dark and light theme">
      <Moon aria-hidden className="light:hidden" />
      <Sun aria-hidden className="hidden light:block" />
    </Button>
  );
}
