"use client";
/**
 * U5/U6 (D-166): the Agents chart. FINORCH on top, its agents in a row below, an agent's skills open under it as a
 * branch. CSS boxes and lines only (agent-tree.css; no chart library). Keyboard and screen reader: a WAI-ARIA tree
 * (role tree / treeitem / group, aria-expanded, roving tabindex; keys in lib/agent-tree.ts `treeKey`).
 * A learned skill opens its page (run, history, forget). A grey ready-made skill opens a new chat with its order
 * filled in (`/?fill=`, the old library "use"); nothing runs until the user sends it.
 * On a phone the same list is drawn as an indented tree (CSS only).
 */
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AGENTS_TERMS as T, TERMS } from "@orchesh/shared";
import { newChat } from "@/app/(app)/chat/actions";
import { Avatar, SubagentCircle } from "@/components/Avatar";
import { treeChanged, treeKey, visibleIds, type TreeAgent, type TreeSkill } from "@/lib/agent-tree";

function Chevron() {
  return (
    <svg className="atree-chev" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

export function AgentTree({ tree, initialOpen }: { tree: TreeAgent[]; initialOpen?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(initialOpen && tree.some((a) => a.id === initialOpen) ? [initialOpen] : []));
  const [focus, setFocus] = useState(() => (initialOpen && tree.some((a) => a.id === initialOpen) ? initialOpen : tree[0]?.id ?? ""));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const items = useRef(new Map<string, HTMLLIElement>());
  const byKey = useRef(false);

  // Keyboard moves focus to the new item once it is drawn (opening an agent draws its skills first).
  useEffect(() => {
    if (!byKey.current) return;
    byKey.current = false;
    items.current.get(focus)?.focus();
  }, [focus, open]);

  // A focused skill hidden by closing its agent hands focus back to the agent.
  const shown = visibleIds(tree, open);
  const tabStop = shown.includes(focus) ? focus : (tree.find((a) => a.skills.some((s) => s.id === focus))?.id ?? shown[0]);

  function activate(s: TreeSkill) {
    setError(null);
    if (s.learned) { router.push(s.href); return; }
    start(async () => {
      const r = await newChat({});
      if (r.error) { setError(T.startFailed); return; }
      router.push(`/?fill=${encodeURIComponent(s.order)}`);
      router.refresh();
    });
  }

  function toggle(id: string) {
    const next = new Set(open);
    if (next.has(id)) next.delete(id); else next.add(id);
    setOpen(next);
    setFocus(id);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLUListElement>) {
    const id = (e.target as HTMLElement).dataset.id;
    if (!id || e.altKey || e.ctrlKey || e.metaKey) return;
    const r = treeKey(tree, { focus: id, open }, e.key);
    if (!r) return;
    e.preventDefault();
    // D-rev16: only a real change re-renders, so only then may the effect move focus (else the flag would stay set
    // and a later mouse toggle would move focus).
    if (treeChanged({ focus, open }, r)) {
      byKey.current = true;
      setOpen(r.open);
      setFocus(r.focus);
    }
    if (r.activate) {
      const s = tree.flatMap((a) => a.skills).find((x) => x.id === r.activate);
      if (s) activate(s);
    }
  }

  const ref = (id: string) => (el: HTMLLIElement | null) => {
    if (el) items.current.set(id, el); else items.current.delete(id);
  };

  return (
    <div className="atree">
      <div className="atree-scroll">
        <div className="atree-inner">
          <div className="atree-root">
            <Avatar role="orchestrator" size={28} decorative />
            <span>{TERMS.orchestrator}</span>
          </div>
          <ul role="tree" aria-label={T.treeLabel} className="atree-agents" onKeyDown={onKeyDown}>
            {tree.map((a, i) => {
              const isOpen = open.has(a.id);
              const learnedCount = a.skills.filter((s) => s.learned).length;
              return (
                <li
                  key={a.id}
                  ref={ref(a.id)}
                  data-id={a.id}
                  role="treeitem"
                  aria-level={1}
                  aria-setsize={tree.length}
                  aria-posinset={i + 1}
                  aria-expanded={a.skills.length > 0 ? isOpen : undefined}
                  aria-labelledby={`${a.id}-name ${a.id}-sub`}
                  tabIndex={tabStop === a.id ? 0 : -1}
                  className={a.learned ? "atree-agent" : "atree-agent is-grey"}
                  onFocus={(e) => { if (e.target === e.currentTarget) setFocus(a.id); }}
                >
                  <div className="atree-node" onClick={() => toggle(a.id)}>
                    {a.learned
                      ? <Avatar role="agent" palette={a.palette} working={a.state === "working"} size={28} decorative />
                      : <span className="atree-ghost" aria-hidden="true" />}
                    <span className="atree-text">
                      <span className="atree-name" id={`${a.id}-name`} title={a.name}>{a.name}</span>
                      <span className="atree-sub" id={`${a.id}-sub`}>
                        {a.learned ? T.skillCount(learnedCount) : <>{T.readyTasks(a.skills.length)}<span className="sr-only">, {T.notLearned}</span></>}
                        {a.state !== "idle" && <>, <span className={`atree-state is-${a.state}`}>{T.state[a.state]}</span></>}
                      </span>
                    </span>
                    {a.skills.length > 0 && <Chevron />}
                  </div>
                  {isOpen && (
                    <ul role="group" className="atree-skills">
                      {a.skills.map((s, j) => (
                        <li
                          key={s.id}
                          ref={ref(s.id)}
                          data-id={s.id}
                          role="treeitem"
                          aria-level={2}
                          aria-setsize={a.skills.length}
                          aria-posinset={j + 1}
                          aria-busy={!s.learned && pending ? true : undefined}
                          tabIndex={tabStop === s.id ? 0 : -1}
                          className={s.learned ? "atree-skill" : "atree-skill is-grey"}
                          onFocus={(e) => { if (e.target === e.currentTarget) setFocus(s.id); }}
                        >
                          <div className="atree-node" onClick={() => { setFocus(s.id); activate(s); }}>
                            {s.learned
                              ? <SubagentCircle palette={a.palette} size={20} decorative />
                              : <span className="atree-ghost is-sm" aria-hidden="true" />}
                            <span className="atree-text">
                              <span className="atree-name" title={s.name}>{s.name}</span>
                              {!s.learned && <span className="atree-sub">{T.notLearned}<span className="sr-only">, {T.startHint}</span></span>}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <p className="atree-status" role="status">{pending ? T.starting : error}</p>
    </div>
  );
}
