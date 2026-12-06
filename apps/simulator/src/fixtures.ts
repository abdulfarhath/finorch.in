// Stand-alone fixture pages for the real-browser E2E (not part of the fake portal). No real data.
//
// /fixture/mail mimics the Gmail compose case (E2E_FINDINGS B21): a long page (320 rows, each with a checkbox, so
// the explorer's page table is over its budget), and a Compose button that, ~300 ms after the click, appends at the
// END of <body> a fixed-position role=dialog inside a `visibility:hidden` dock (the dialog itself is
// `visibility:visible`, as Gmail's compose dock does). The dialog has a To input (aria-label only, turns the typed
// text into a chip on blur), `input[name=subjectbox]`, a contenteditable body and a Send button. Every click on
// Compose opens one more dialog. `#sent` counts clicks on Send: code must never make it non-zero (R4).
export function mailFixture(): string {
  const rows = Array.from({ length: 320 }, (_, i) =>
    `<tr><td><input type="checkbox" aria-label="Select message ${i + 1}"></td><td>Fake sender ${i % 7}</td><td>Fake subject line ${i + 1}</td></tr>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture mail</title><style>
body{font:14px system-ui;margin:0}
nav{position:fixed;left:0;top:0;width:180px;padding:12px}
main{margin-left:200px}
td{padding:2px 8px}
.dock{position:fixed;right:0;bottom:0;height:0;width:100%;visibility:hidden;z-index:6}
.compose{visibility:visible;position:fixed;bottom:0;width:420px;background:#fff;border:1px solid #888;box-shadow:0 2px 12px #0006;padding:8px}
.compose input{display:block;width:95%;margin:4px 0}
.compose [contenteditable]{min-height:90px;border:1px solid #ccc;margin:4px 0}
.chip{background:#ddd;border-radius:9px;padding:0 6px;margin-right:4px}
[role=button]{display:inline-block;border:1px solid #666;border-radius:4px;padding:4px 12px;cursor:pointer}
</style></head><body>
<nav><div role="button" id="compose" tabindex="0">Compose</div><p><a href="#inbox">Inbox</a></p><p><a href="#sent-mail">Sent</a></p><p>Send clicks: <span id="sent">0</span></p></nav>
<main><h1>Inbox</h1><table>${rows}</table></main>
<script>
let n = 0;
document.getElementById("compose").addEventListener("click", () => setTimeout(() => {
  let dock = document.querySelector(".dock");
  if (!dock) { dock = document.createElement("div"); dock.className = "dock"; document.body.appendChild(dock); }
  const d = document.createElement("div");
  d.className = "compose"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "New Message");
  d.style.right = (20 + 60 * n++) + "px";
  d.innerHTML = '<h2>New Message</h2><div class="to"><input aria-label="To recipients"></div>'
    + '<input name="subjectbox" placeholder="Subject">'
    + '<div contenteditable="true" role="textbox" aria-label="Message Body" aria-multiline="true"></div>'
    + '<div role="button" tabindex="0" aria-label="Send (Ctrl-Enter)">Send</div> <div role="button" tabindex="0" aria-label="Save and close">x</div>';
  const to = d.querySelector(".to input");
  to.addEventListener("blur", () => {
    if (!to.value) return;
    const chip = document.createElement("span");
    chip.className = "chip"; chip.textContent = to.value;
    const rm = document.createElement("span");
    rm.setAttribute("role", "button"); rm.setAttribute("aria-label", "Remove recipient"); rm.textContent = "x";
    chip.appendChild(rm); to.before(chip); to.value = "";
  });
  d.querySelector('[aria-label^="Send"]').addEventListener("click", () => { const s = document.getElementById("sent"); s.textContent = String(Number(s.textContent) + 1); });
  d.querySelector('[aria-label="Save and close"]').addEventListener("click", () => d.remove());
  dock.appendChild(d);
}, 300));
</script></body></html>`;
}

// /fixture/chat mimics the WhatsApp Web chat list (D-click2, live run 6 Dec: "open … chat" was reported ok, but the
// chat never opened). Each list item is role=listitem > role=row[tabindex=-1][aria-selected] > role=gridcell > spans,
// the chat name in a `span[title]` (the snapshot names the row by it and picks the row). The click handler sits ONLY
// on the inner gridcell, as on WhatsApp: a click dispatched on the row never reaches it (synthetic events bubble up
// only). Enter on the focused row opens the chat too (keyboard way). An open chat shows a header and a contenteditable
// "Type a message" box with a Send button. `#opened` counts chat opens; `#sent` counts clicks on Send: code must never
// make it non-zero (R4, D-108). Names are fake.
export function chatFixture(): string {
  const names = ["Test contact A", "Test contact B", "Test group C", "Test contact D", "Test contact E"];
  const rows = names.map((n, i) =>
    `<div role="listitem" class="item"><div role="row" tabindex="-1" aria-selected="false" class="row">`
    + `<div role="gridcell" aria-colindex="2" class="cell" data-chat="${i}"><span class="avatar" aria-hidden="true"></span>`
    + `<span class="name" title="${n}">${n}</span><span class="last">Fake last message ${i + 1}</span></div></div></div>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture chat</title><style>
body{font:14px system-ui;margin:0;display:flex;height:100vh}
#side{width:320px;border-right:1px solid #ccc;overflow:auto}
.item{border-bottom:1px solid #eee}
.cell{display:flex;gap:8px;align-items:center;padding:12px;cursor:pointer}
.row[aria-selected=true]{background:#e8f0fe}
.avatar{width:32px;height:32px;border-radius:50%;background:#bbb;flex:none}
.last{color:#777;margin-left:auto;font-size:12px}
#main{flex:1;display:flex;flex-direction:column}
#main header{padding:12px;border-bottom:1px solid #ccc;min-height:20px}
#log{flex:1}
footer{display:flex;gap:8px;padding:8px;border-top:1px solid #ccc}
footer [contenteditable]{flex:1;border:1px solid #ccc;min-height:20px;padding:4px}
</style></head><body>
<nav id="side" aria-label="Chat list"><div role="grid" aria-label="Chat list">${rows}</div>
<p>Chats opened: <span id="opened">0</span>. Send clicks: <span id="sent">0</span></p></nav>
<main id="main"><header><span id="title">Open a chat</span></header><div id="log"></div></main>
<script>
function openChat(cell) {
  document.querySelectorAll('.row').forEach((r) => r.setAttribute('aria-selected', 'false'));
  cell.parentElement.setAttribute('aria-selected', 'true');
  document.getElementById('title').textContent = cell.querySelector('.name').textContent;
  const o = document.getElementById('opened'); o.textContent = String(Number(o.textContent) + 1);
  if (!document.querySelector('footer')) {
    const f = document.createElement('footer');
    f.innerHTML = '<div contenteditable="true" role="textbox" aria-label="Type a message"><p><br></p></div>'
      + '<button type="button" aria-label="Send">Send</button>';
    f.querySelector('button').addEventListener('click', () => { const s = document.getElementById('sent'); s.textContent = String(Number(s.textContent) + 1); });
    document.getElementById('main').appendChild(f);
  }
}
// The click handler is on the inner gridcell only; Enter is handled on the focused row (keyboard navigation).
document.querySelectorAll('.cell').forEach((cell) => {
  cell.addEventListener('click', () => openChat(cell));
  cell.parentElement.addEventListener('keydown', (e) => { if (e.key === 'Enter') openChat(cell); });
});
</script></body></html>`;
}
