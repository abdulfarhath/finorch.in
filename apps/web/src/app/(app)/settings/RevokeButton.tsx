"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { revokeDevice } from "./actions";

/** Revoke one extension device. The error text is read out through the live region. */
export function RevokeButton({ id, label }: { id: string; label: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function onClick() {
    setPending(true);
    setError("");
    try {
      const res = await revokeDevice(id);
      if (!res.ok) setError(res.error);
    } catch {
      setError("Could not revoke. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <Button size="sm" disabled={pending} onClick={onClick} aria-label={`Revoke ${label}`}>
        {pending ? "Revoking…" : "Revoke"}
      </Button>
      <span role="alert" className="text-xs text-red empty:hidden">
        {error}
      </span>
    </span>
  );
}
