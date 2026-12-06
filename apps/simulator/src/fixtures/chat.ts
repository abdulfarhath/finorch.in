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
