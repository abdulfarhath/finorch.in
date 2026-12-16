"use client";

/**
 * D-srv / D-cloudrun6: where does a run happen: My Chrome (the extension) or the FINORCH live browser. Shown as a choice only when
 * the account's "Where tasks run" is "Ask me every time" (Settings › Tasks); otherwise the account's choice holds.
 */
import { useEffect, useId, useState } from "react";
import { BROWSER_TERMS as B } from "@orchesh/shared";
import { getWhere, loadDefaultWhere, setWhere, type Where } from "@/lib/browser/where";

export function WhereChoice({ onChange }: { onChange?: (w: Where) => void }) {
  const id = useId();
  const [w, setW] = useState<Where>("local");
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    let off = false;
    void Promise.all([loadDefaultWhere(), getWhere()]).then(([d, now]) => {
      if (off) return;
      setAsk(d === "ask");
      setW(now);
      onChange?.(now);
    });
    return () => { off = true; };
  }, [onChange]);
  if (!ask) return null;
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
