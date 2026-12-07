"use client";

/** D-srv: where does a run happen: My Chrome (the extension, the default) or the FINORCH browser (our server's Chrome). */
import { useEffect, useId, useState } from "react";
import { BROWSER_TERMS as B } from "@orchesh/shared";
import { getWhere, setWhere, type Where } from "@/lib/browser/where";

export function WhereChoice({ onChange }: { onChange?: (w: Where) => void }) {
  const id = useId();
  const [w, setW] = useState<Where>("local");
  useEffect(() => { setW(getWhere()); }, []);
  return (
    <label className="run-where" htmlFor={id}>
      {B.where}
      <select id={id} value={w} onChange={(e) => { const n = e.target.value === "server" ? "server" : "local"; setW(n); setWhere(n); onChange?.(n); }}>
        <option value="local">{B.myChrome}</option>
        <option value="server">{B.finorchBrowser}</option>
      </select>
    </label>
  );
}
