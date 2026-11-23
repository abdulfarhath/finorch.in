"use client";

/**
 * Starts the slow automatic site check (A-88) for hosts a server action returned in `checking`. It is a route, not a
 * server action, so the order box stays usable while the terms are read; the rule card lands in the chat.
 */
export async function checkSites(hosts: string[]): Promise<boolean> {
  try {
    const res = await fetch("/api/site-check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hosts }),
      redirect: "error",
    });
    return res.ok;
  } catch {
    return false;
  }
}
