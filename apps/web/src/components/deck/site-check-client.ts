"use client";

/**
 * Starts the slow automatic site check (A-88) for hosts a server action returned in `checking`. It is a route, not a
 * server action, so the order box stays usable while the terms are read; the rule card lands in the chat.
 */
/** `chatId` (M8): the chat the order came from; the rule card goes there (else to the newest chat). */
export async function checkSites(hosts: string[], chatId?: string): Promise<boolean> {
  try {
    const res = await fetch("/api/site-check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hosts, ...(chatId ? { chatId } : {}) }),
      redirect: "error",
    });
    return res.ok;
  } catch {
    return false;
  }
}
