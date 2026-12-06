/**
 * U5/U6 (D-166): the Agents chart as data. FINORCH sits on top (drawn by the page); below it one node per agent,
 * and under an agent its skills. Learned skills come from the database (agents + subagents, RLS). The ready-made
 * tasks (the old library, `PAGES_TERMS.library`) are grey "not learned yet" skills under the agent they name; an
 * agent the user has not learned yet still shows, grey, so the GST tasks are always one click away.
 * Pure functions only: the page loads the rows, `AgentTree.tsx` draws them and calls `treeKey` for the keyboard.
 */
import type { AgentPalette } from "@orchesh/shared";

export type TreeState = "working" | "waiting" | "idle";

export type TreeSkill =
  | { id: string; name: string; learned: true; href: string }
  | { id: string; name: string; learned: false; order: string };

export type TreeAgent = {
  id: string;
  name: string;
  /** false = an agent from the ready-made list that the user has not learned yet (drawn grey). */
  learned: boolean;
  palette: AgentPalette;
  state: TreeState;
  skills: TreeSkill[];
};

type AgentRow = { id: string; name: string; slug: string; palette: AgentPalette; state: TreeState };
type SkillRow = { id: string; agentId: string; name: string };
type CatalogTask = { agent: string; name: string; order: string };
type CatalogAgent = { key: string; name: string; tasks: { name: string; order: string }[] };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const same = (a: string, b: string) => slug(a) === slug(b);

/** The ready-made tasks grouped by the agent they name, in list order. */
export function catalogAgents(tasks: readonly CatalogTask[]): CatalogAgent[] {
  const out: CatalogAgent[] = [];
  for (const t of tasks) {
    const key = slug(t.agent);
    let g = out.find((x) => x.key === key);
    if (!g) out.push((g = { key, name: t.agent, tasks: [] }));
    g.tasks.push({ name: t.name, order: t.order });
  }
  return out;
}

/** A learned agent takes a ready-made group when its slug holds the group's key as a whole word ("gst-returns" ← "gst"). */
const takes = (a: AgentRow, g: CatalogAgent) => `-${a.slug}-`.includes(`-${g.key}-`) || `-${slug(a.name)}-`.includes(`-${g.key}-`);

export function buildAgentTree(input: { agents: readonly AgentRow[]; skills: readonly SkillRow[]; catalog: readonly CatalogTask[] }): TreeAgent[] {
  const groups = catalogAgents(input.catalog);
  const used = new Set<string>();
  const grey = (g: CatalogAgent, learned: readonly { name: string }[]): TreeSkill[] =>
    g.tasks.flatMap((t, i) => (learned.some((l) => same(l.name, t.name)) ? [] : [{ id: `c:${g.key}:${i}`, name: t.name, learned: false as const, order: t.order }]));

  const real = input.agents.map((a): TreeAgent => {
    const own = input.skills.filter((s) => s.agentId === a.id);
    const g = groups.find((x) => !used.has(x.key) && takes(a, x));
    if (g) used.add(g.key);
    return {
      id: `a:${a.id}`, name: a.name, learned: true, palette: a.palette, state: a.state,
      skills: [
        ...own.map((s): TreeSkill => ({ id: `s:${s.id}`, name: s.name, learned: true, href: `/skills/${s.id}` })),
        ...(g ? grey(g, own) : []),
      ],
    };
  });
  const rest = groups.filter((g) => !used.has(g.key))
    .map((g): TreeAgent => ({ id: `c:${g.key}`, name: g.name, learned: false, palette: "gst", state: "idle", skills: grey(g, []) }));
  return [...real, ...rest];
}

/** Ids in screen order: every agent, and the skills of the open ones. */
export function visibleIds(tree: readonly TreeAgent[], open: ReadonlySet<string>): string[] {
  return tree.flatMap((a) => [a.id, ...(open.has(a.id) ? a.skills.map((s) => s.id) : [])]);
}

export type TreeFocus = { focus: string; open: ReadonlySet<string>; activate?: string };

/**
 * WAI-ARIA tree keys (APG "Tree View"): Up/Down move, Right opens a closed agent or goes to its first skill, Left
 * closes an open agent or goes from a skill to its agent, Home/End, Enter/Space open/close an agent or activate a
 * skill, `*` opens every agent. Returns null for a key the tree does not handle (the browser keeps it).
 */
export function treeKey(tree: readonly TreeAgent[], st: TreeFocus, key: string): TreeFocus | null {
  const ids = visibleIds(tree, st.open);
  const i = Math.max(0, ids.indexOf(st.focus));
  const agent = tree.find((a) => a.id === st.focus);
  const parent = agent ? undefined : tree.find((a) => a.skills.some((s) => s.id === st.focus));
  const toggle = (id: string) => {
    const next = new Set(st.open);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  };
  const move = (focus: string | undefined): TreeFocus => ({ focus: focus ?? st.focus, open: st.open });

  switch (key) {
    case "ArrowDown": return move(ids[Math.min(i + 1, ids.length - 1)]);
    case "ArrowUp": return move(ids[Math.max(i - 1, 0)]);
    case "Home": return move(ids[0]);
    case "End": return move(ids[ids.length - 1]);
    case "ArrowRight":
      if (!agent || agent.skills.length === 0) return move(st.focus);
      return st.open.has(agent.id) ? move(agent.skills[0]!.id) : { focus: agent.id, open: toggle(agent.id) };
    case "ArrowLeft":
      if (agent) return st.open.has(agent.id) ? { focus: agent.id, open: toggle(agent.id) } : move(st.focus);
      return move(parent?.id);
    case "Enter":
    case " ":
      if (agent) return { focus: agent.id, open: toggle(agent.id) };
      return { focus: st.focus, open: st.open, activate: st.focus };
    case "*": return { focus: st.focus, open: new Set([...st.open, ...tree.filter((a) => a.skills.length > 0).map((a) => a.id)]) };
    default: return null;
  }
}

/** D-rev16: did a key really change the focus or the open agents? (Only then may the tree move DOM focus.) */
export function treeChanged(before: TreeFocus, after: TreeFocus): boolean {
  if (before.focus !== after.focus || before.open.size !== after.open.size) return true;
  for (const id of after.open) if (!before.open.has(id)) return true;
  return false;
}
