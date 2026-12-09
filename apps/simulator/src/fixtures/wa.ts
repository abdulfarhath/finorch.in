// whatsapp.test: a WhatsApp-Web-like page for the CORE2-0 scenario bench (apps/web/src/bench) and, later, the
// simulator. Synthetic only: fake contact names, no real data, no network. One page ("/", a single-page app):
//   - a search box ("Search") that filters the chat list after a 150 ms debounce (as WhatsApp does);
//   - the chat list (role=grid "Chat list" > row[tabindex=-1][aria-selected] > gridcell): the click handler sits ONLY
//     on the inner gridcell (the D-click2 quirk: a click dispatched on the row never reaches it);
//   - the list ROTATES on every page load, and a new unread chat is on top (`newOnTop`), so a recorded position or
//     "the first row" is wrong on the next load;
//   - an open chat shows a header with the contact's name, a Lexical-like message box ("Type a message") and a Send
//     button. The box renders from its own model: a direct DOM write (textContent / a text node) is reverted; only
//     `beforeinput` insertText / insertFromPaste changes it (`ignoreInput`: it takes nothing, a broken editor);
//   - Send (button or Enter in the box) appends an outgoing bubble with the text and empties the box (`deadSend`:
//     the Send button does nothing, a page whose send failed).
// Every typed text, open and send is reported to `window.__fixture.log(kind, data)` when the host page defines it
// (the bench does; a real browser does not, then nothing is reported).

export interface WaOptions {
  contacts?: readonly string[];
  /** A new unread chat ("New chat <n>") on top of the list on every load. Default true. */
  newOnTop?: boolean;
  /** The list order rotates by one on every load. Default true. */
  rotate?: boolean;
  /** The message box takes no input at all (rich editor that ignores every way). */
  ignoreInput?: boolean;
  /** A click on a chat row highlights it and shows "Loading chat" (the page changes), but the chat never opens. */
  deadRows?: boolean;
  /** The Send button does nothing. */
  deadSend?: boolean;
  /** Send stays visible on an empty box (sites like Teams or Slack; real WhatsApp hides it). Default false. */
  sendAlways?: boolean;
  /** The search box takes nothing (a script empties it on every input): a search that never sticks. */
  deadSearch?: boolean;
  /** Label of the search box (a site update renames it). Default "Search". */
  searchLabel?: string;
  /**
   * This chat is open at the FIRST page load ("chat already open" in the user's tab). A reload shows the intro pane,
   * as WhatsApp Web does (CORE2-3: a learning run reloads its start page first, RC-4).
   */
  openAtLoad?: string;
  /**
   * L2: a slow page. The chat list and the search box stay hidden ("Loading chats") until the page has been waited for
   * this many ms (the extension's WAIT `wait_ms` calls `window.__wake(ms)`; a load starts again from 0). Default 0 = ready.
   */
  slowMs?: number;
  /** D-rev36: messages already in every opened chat, oldest first: `["in" | "out", text]`. Default none. */
  history?: readonly (readonly ["in" | "out", string])[];
  /** Q7 scorecard: the message box and Send draw this many ms AFTER the chat opens (a slow page). Default 0 (at once). */
  slowOpenMs?: number;
  /** Q7 scorecard: Send sits in the chat header, before the message box in the page (a moved button). Default false. */
  sendMoved?: boolean;
  /**
   * Send is an icon-only arrow like WhatsApp's: `named` = an inner `data-icon` name only ("send"), `unnamed` = a bare svg arrow
   * with no name at all (site-written test id only). Default off: the button reads "Send".
   */
  iconSend?: "named" | "unnamed";
}

export interface WaState {
  readonly opts: Required<Omit<WaOptions, "openAtLoad" | "history" | "iconSend">> & { iconSend: NonNullable<WaOptions["iconSend"]> | "" } & { history: NonNullable<WaOptions["history"]> } & { openAtLoad?: string };
  /** Page loads so far (the rotation and the unread chat number). */
  loads: number;
}

export const WA_CONTACTS = ["Amma", "chinnu", "Office group", "husn", "Ravi", "chinnuuu", "Test contact"] as const;

export function waWorld(o: WaOptions = {}): WaState {
  return {
    opts: {
      contacts: o.contacts ?? WA_CONTACTS, newOnTop: o.newOnTop ?? true, rotate: o.rotate ?? true, ignoreInput: o.ignoreInput ?? false,
      deadRows: o.deadRows ?? false, deadSend: o.deadSend ?? false, sendAlways: o.sendAlways ?? false, deadSearch: o.deadSearch ?? false, searchLabel: o.searchLabel ?? "Search", history: o.history ?? [], slowMs: o.slowMs ?? 0, slowOpenMs: o.slowOpenMs ?? 0, sendMoved: o.sendMoved ?? false, iconSend: o.iconSend ?? "",
      ...(o.openAtLoad ? { openAtLoad: o.openAtLoad } : {}),
    },
    loads: 0,
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The list order of this load: rotated by the load count, the new unread chat first. */
export function waListOrder(s: WaState): string[] {
  const c = [...s.opts.contacts];
  const k = s.opts.rotate && c.length ? s.loads % c.length : 0;
  const list = [...c.slice(k), ...c.slice(0, k)];
  return s.opts.newOnTop ? [`New chat ${s.loads + 1}`, ...list] : list;
}

/** The HTML of one load of "/". Increments the load count. */
export function waPage(s: WaState): string {
  const names = waListOrder(s);
  s.loads += 1;
  const rows = names.map((n, i) =>
    `<div role="listitem" class="item"><div role="row" tabindex="-1" aria-selected="false" class="row">`
    + `<div role="gridcell" aria-colindex="2" class="cell" style="cursor:pointer" data-i="${i}"><span class="avatar" aria-hidden="true"></span>`
    + `<span class="name" title="${esc(n)}">${esc(n)}</span>${i === 0 && s.opts.newOnTop ? `<span class="unread" aria-label="1 unread message">1</span>` : ""}</div></div></div>`).join("");
  const cfg = JSON.stringify({ ignoreInput: s.opts.ignoreInput, deadRows: s.opts.deadRows, deadSend: s.opts.deadSend, sendAlways: s.opts.sendAlways, deadSearch: s.opts.deadSearch, history: s.opts.history, slowMs: s.opts.slowMs, slowOpenMs: s.opts.slowOpenMs, sendMoved: s.opts.sendMoved, iconSend: s.opts.iconSend, openAtLoad: s.loads === 1 ? s.opts.openAtLoad ?? null : null });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>WhatsApp test</title><style>
body{font:14px system-ui;margin:0;display:flex;height:100vh}
#side{width:340px;border-right:1px solid #ccc;overflow:auto}
.item{border-bottom:1px solid #eee}
.cell{display:flex;gap:8px;align-items:center;padding:12px;cursor:pointer}
.row[aria-selected=true]{background:#e8f0fe}
.avatar{width:32px;height:32px;border-radius:50%;background:#bbb;flex:none}
#main{flex:1;display:flex;flex-direction:column}
#main header{padding:12px;border-bottom:1px solid #ccc;min-height:20px}
#log{flex:1;overflow-y:auto;display:flex;flex-direction:column}
.mrow{display:flex;width:100%}
.msg{max-width:60%;width:fit-content;margin:4px 8px;padding:6px 10px;border-radius:8px;background:#fff}
.msg.out{margin-left:auto;background:#d9fdd3}
footer{display:flex;gap:8px;padding:8px;border-top:1px solid #ccc}
footer [contenteditable]{flex:1;border:1px solid #ccc;min-height:20px;padding:4px}
</style></head><body>
<nav id="side" aria-label="Chats"${s.opts.slowMs > 0 ? " hidden" : ""}><div class="search"><input type="text" aria-label="${esc(s.opts.searchLabel)}" autocomplete="off"></div>
<div role="grid" aria-label="Chat list">${rows}</div></nav>
<main id="main"><div id="pane"><h2 id="intro">${s.opts.slowMs > 0 ? "Loading your chats" : "WhatsApp test"}</h2><p>Open a chat to send a message.</p></div></main>
<script>
(() => {
  const cfg = ${cfg};
  const log = (kind, data) => { try { window.__fixture && window.__fixture.log(kind, data); } catch (e) { /* the host's hook */ } };
  let current = null;
  let model = "";
  let rendering = false;
  let box = null;
  const render = () => {
    if (!box) return;
    rendering = true;
    box.textContent = "";
    const p = document.createElement("p");
    if (model) p.textContent = model; else p.appendChild(document.createElement("br"));
    box.appendChild(p);
    rendering = false;
    // Like real WhatsApp: no Send button while the box is empty (D-rev34).
    const sb = document.querySelector("#main button[data-send]"); // by a fixed marker: a page may relabel the button (ext-y)
    if (sb) sb.hidden = !cfg.sendAlways && !model.trim();
  };
  const selectsAll = () => {
    const sel = window.getSelection && window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    const r = sel.getRangeAt(0);
    return !r.collapsed && box.contains(r.commonAncestorContainer) && r.toString().length >= (box.textContent || "").length;
  };
  // A bubble the way WhatsApp nests it: log > scroller > div[role=application] > full-width row > bubble (D-rev37).
  const addBubble = (cls, text, top) => {
    const t = document.getElementById("thread");
    if (!t) return null;
    const row = document.createElement("div");
    row.className = "mrow";
    row.setAttribute("role", "row");
    const b = document.createElement("div");
    b.className = "msg " + cls;
    if (cls === "out") b.setAttribute("data-out", "1");
    b.textContent = text;
    row.appendChild(b);
    if (top) t.insertBefore(row, t.firstChild); else t.appendChild(row);
    return b;
  };
  window.__bubble = addBubble;
  const send = () => {
    const text = model.trim();
    if (!text || !current) return;
    addBubble("out", text, false);
    log("sent", { contact: current, text });
    model = "";
    render();
  };
  // An incoming message (a test hook: the other side writes). Left-aligned, never a data-out bubble.
  window.__receive = (text) => addBubble("in", text, false);
  const openChat = (name, row) => {
    document.querySelectorAll(".row").forEach((r) => r.setAttribute("aria-selected", "false"));
    if (row) row.setAttribute("aria-selected", "true");
    current = name;
    model = "";
    const main = document.getElementById("main");
    const ARROW = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M2 21l21-9L2 3v7l15 2-15 2z"/></svg>';
    const sendBtn = cfg.iconSend === "named" ? '<button type="button" data-send="1"><span data-icon="wds-ic-send-filled">' + ARROW + '</span></button>'
      : cfg.iconSend === "unnamed" ? '<button type="button" data-send="1" data-testid="compose-btn">' + ARROW + '</button>'
      : '<button type="button" data-send="1" aria-label="Send">Send</button>';
    const footer = '<footer><div contenteditable="true" role="textbox" aria-label="Type a message" data-lexical-editor="true"></div>' + (cfg.sendMoved ? "" : sendBtn) + '</footer>';
    main.innerHTML = '<header><h2 id="title"></h2>' + (cfg.sendMoved ? sendBtn : "") + '</header><div id="log" role="log" aria-label="Messages"><div class="scroller"><div id="thread" role="application"></div></div></div>'
      + (cfg.slowOpenMs > 0 ? "" : footer);
    document.getElementById("title").textContent = name;
    if (cfg.slowOpenMs > 0) setTimeout(() => { main.insertAdjacentHTML("beforeend", footer); finish(); }, cfg.slowOpenMs); else finish();
    function finish() {
    box = main.querySelector("[contenteditable]");
    for (const h of cfg.history || []) addBubble(h[0], h[1], false);
    render();
    box.addEventListener("beforeinput", (e) => {
      e.preventDefault();
      if (cfg.ignoreInput) return;
      if (e.inputType === "insertText" || e.inputType === "insertFromPaste") {
        const data = e.data || "";
        model = selectsAll() ? data : model + data;
        render();
        log("typed", { box: "message", contact: current, text: model });
      } else if (e.inputType === "deleteContentBackward" || e.inputType === "deleteContent") {
        model = selectsAll() ? "" : model.slice(0, -1);
        render();
      }
    });
    // Lexical-like: the DOM follows the model. A direct write is put back on the next microtask.
    new MutationObserver(() => { if (!rendering && (box.textContent || "") !== model) render(); })
      .observe(box, { childList: true, characterData: true, subtree: true });
    box.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
    main.querySelector("button[data-send]").addEventListener("click", () => {
      if (!model.trim()) { log("send_empty", { contact: current }); return; }
      if (!cfg.deadSend) send();
    });
    log("opened", { contact: name });
    }
  };
  document.querySelectorAll(".cell").forEach((cell) => {
    const name = cell.querySelector(".name").getAttribute("title");
    cell.addEventListener("click", () => {
      if (!cfg.deadRows) return openChat(name, cell.parentElement);
      document.querySelectorAll(".row").forEach((r) => r.setAttribute("aria-selected", "false"));
      cell.parentElement.setAttribute("aria-selected", "true");
      document.getElementById("main").innerHTML = '<div id="pane"><h2>Loading chat</h2><p>Keep your phone connected.</p></div>';
    });
    cell.parentElement.addEventListener("keydown", (e) => { if (e.key === "Enter" && !cfg.deadRows) openChat(name, cell.parentElement); });
  });
  // Search: filter after a 150 ms debounce (rows that do not match are hidden).
  const search = document.querySelector(".search input");
  let t = null;
  search.addEventListener("input", () => {
    if (cfg.deadSearch) { search.value = ""; return; }
    clearTimeout(t);
    t = setTimeout(() => {
      const q = search.value.trim().toLowerCase();
      document.querySelectorAll(".item").forEach((item) => {
        const n = item.querySelector(".name").getAttribute("title").toLowerCase();
        item.hidden = q.length > 0 && !n.includes(q);
      });
      log("typed", { box: "search", text: search.value });
    }, 150);
  });
  // L2: a slow page shows its chats only after it has been waited for cfg.slowMs ms (a test hook: the host calls __wake).
  let waited = 0;
  window.__wake = (ms) => {
    waited += ms;
    if (cfg.slowMs > 0 && waited >= cfg.slowMs) {
      document.getElementById("side").hidden = false;
      const intro = document.getElementById("intro");
      if (intro) intro.textContent = "WhatsApp test";
    }
  };
  if (cfg.openAtLoad) {
    const cell = [...document.querySelectorAll(".cell")].find((c) => c.querySelector(".name").getAttribute("title") === cfg.openAtLoad);
    openChat(cfg.openAtLoad, cell ? cell.parentElement : null);
  }
})();
</script></body></html>`;
}
