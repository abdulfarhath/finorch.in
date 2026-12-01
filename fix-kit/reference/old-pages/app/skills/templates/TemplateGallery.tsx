"use client";

import { useState } from "react";
import { ENUMS, TEMPLATE_GALLERY_TERMS as T } from "@orchesh/shared";
import { TemplateCard, type OnTemplateAction } from "@/components/templates";
import { SAMPLES } from "./samples";

/** Every template from the registry, in plan order, rendered with fake sample data. Buttons only announce "sample only". */
export function TemplateGallery() {
  const [said, setSaid] = useState("");
  const onAction: OnTemplateAction = (a) => setSaid(T.sampleAction(a.type));

  return (
    <>
      <p className="note">{T.sampleNote}</p>
      <div role="status" aria-live="polite" className="note">{said}</div>
      <ol style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 360px), 1fr))", gap: 16, listStyle: "none", margin: 0, padding: 0 }}>
        {ENUMS.template.map((t, i) => (
          <li key={t} className="well card" aria-labelledby={`tpl-${t}`}>
            <span className="readout" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
            <h2 id={`tpl-${t}`} className="row-title">{t}</h2>
            <span className="small muted">{T.describe[t]}</span>
            <TemplateCard card={SAMPLES[t]} onAction={onAction} />
          </li>
        ))}
      </ol>
    </>
  );
}
