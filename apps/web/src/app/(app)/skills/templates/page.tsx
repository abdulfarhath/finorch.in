import type { Metadata } from "next";
import { ENUMS, TEMPLATE_GALLERY_TERMS as T } from "@orchesh/shared";
import { requireUser } from "@/lib/session";
import { TemplateGallery } from "./TemplateGallery";

export const metadata: Metadata = { title: T.pageTitle };

/** Templates gallery (FX8.5, Templates.html): all 17 answer templates from the registry, with obviously fake sample data. */
export default async function TemplatesPage() {
  await requireUser();
  return (
    <>
      <div className="section-head">
        <h1>{T.pageTitle}</h1>
        <span className="readout">{T.summary(ENUMS.template.length)}</span>
      </div>
      <TemplateGallery />
    </>
  );
}
