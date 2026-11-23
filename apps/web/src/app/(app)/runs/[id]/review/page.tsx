import { redirect } from "next/navigation";
import { z } from "zod";

/**
 * Field review now lives on the run page (FX6.2: /runs/[id] shows "check fields" when the run is ready to submit).
 * This route stays for old links (chat card, activity panel) and sends them there.
 */
export default async function RunReviewRedirect({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  redirect(id.success ? `/runs/${id.data}` : "/runs");
}
