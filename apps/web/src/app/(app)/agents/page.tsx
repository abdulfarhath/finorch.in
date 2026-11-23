import { redirect } from "next/navigation";

/** Old agents list: the Officers page is /skills (FX8.2). */
export default function AgentsPage() {
  redirect("/skills");
}
