import { profileValueRows } from "@orchesh/db";
import { withRequestUser } from "@/lib/session";
import { SavedDetailControls } from "./SavedDetailControls";
import { SavedDetailsView, canChange, plainLabel } from "./SavedDetailsView";

/** CORE2-1b: the saved-details section with the caller's profile values (RLS: own rows; names and sources only). */
export async function SavedDetails() {
  const rows = await withRequestUser((tx, user) => profileValueRows(tx, user.id));
  return (
    <SavedDetailsView
      rows={rows.map((r) => ({ name: r.name, label: r.label, source: r.source, valid: r.valid }))}
      controls={(r) => <SavedDetailControls name={r.name} label={plainLabel(r.label)} changeable={canChange(r.name)} />}
    />
  );
}
