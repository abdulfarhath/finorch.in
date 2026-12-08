# lane/free — review state (8 Dec 2026)

Head: WIP 9567e01 (round 4 paused, NOT gated). Last gated: 4663047 (round 3). Base: a2b69fa.
**Owner decision (8 Dec, final): "Pay stays mine."** Free mode sends/submits on ordinary sites without asking. PAYMENT (even a saved card), government-portal Submit, OTP, captcha, card/CVV/PIN, DSC/EVC, Aadhaar stay the user's.

## Review history
- Round 1 (9e4c786): NEEDS-FIX, 2 HIGH (payment buttons not recognised; ask-rules about pay dropped). Fixed in round 2.
- Round 2 (4e37584): OK, MEDs on false/missed payment labels.
- Round 3 (4663047): OK to merge. One MED regression found.

## Round 4 (done in code, awaiting Opus delta review; items below were the pending list)
1. MED: short-word anchor in `packages/snapshot/src/gates.ts` misses labels with a prefix/suffix: "🔒 Buy now", "🛒 Checkout", "Buy now - ₹499", "Secure checkout", "Proceed to checkout", "Subscribe to channel", "Upgrade to Pro", "Book now and save". Fix: allow a leading run of non-letters (`^[^\p{L}]*`, u flag), a separator before the price, and phrases "(proceed to|secure|express|go to) check ?out", "subscribe to …", "upgrade to …". Negatives must stay negative ("Check out this video", "Transfer chat", "Payments"). Unit test each.
2. LOW: `submit(ting)?` in PAY_PHRASE so the rule "ask before submitting the order" is kept in free mode (memory test).
3. LOW: bench row: training starts on a non-gov host, snapshot host becomes x.gov.in, Submit still asks in free mode (must fail if training.ts:1562 uses a constant host).
4. LOW: loop.ts:1396 keeps an older st.host when a snapshot omits it.

## Round 5 (Opus round-4 review fixes; gated locally, not pushed)
- H1: amount anywhere in a label is PAYMENT (`Send ₹500`, `Submit transaction`). M1: trailing non-letters allowed, amount forms covered. L1: anchored transfer/transaction/subscription phrases, `proceed to buy`, 1-click. L2: `normLabel` (NFKC, Cf stripped, ZWSP = space). M2: soft phrases guard their own control only (`opens:false`). L3: `hostOverride` hook; redirect row no longer has the gov host in tr.domains.
- Proofs (fix removed, row red): gates.test.ts 2 tests red with old gates.ts; normLabel as identity turns the L2 labels red; free-mode bench 4 rows red with old gates.ts (send-₹500, submit-transaction, buy-now-→, upgrade-banner); redirect-to-gov row red when training.ts:1562 uses a constant host.
- Open: L5 (memory asksBeforeSend drops "GST return" / "MCA portal" ask rules; only a word list would fix it). Bare `Subscribe` / `Upgrade` buttons still open a page-wide gate (round 3 design).

### Round 5b (Opus re-review of f12d7f9 NEEDS-FIX; gated locally)
- HIGH-1 own-label cap ran before money / SEND fallback: fixed (normalised label first; money in a non-own button = PAYMENT opens:false). MED-1 soft checkbox declaration: fixed. MED-2 replay of a saved SUBMIT step with a live money label: `livePaymentOnPage` makes it ask. LOW: `500 INR` shape; money checkbox guards only itself.
- Proofs: gates.test.ts 3 new tests red on the f12d7f9 gates.ts; bench `free-mode-nested-send-with-amount-asks` red on old gates.ts; `free-mode-replay-live-label-with-amount-still-asks` red with livePay forced false.

### Round 5c (Opus OK of 48c6f6d with one MED; gated locally)
- MED: a long `<a>` with an amount that sends or pays is PAYMENT opens:false. LOW: replay with a live payment opens a PAYMENT gate (pay turn card), `livePaymentOnPage` unit tested in the snapshot package, dead code removed.
- Proofs: link rule removed -> gates test and bench `free-mode-link-send-with-amount-asks` red; pay-turn line disabled -> `free-mode-replay-live-label-with-amount-still-asks` red. Note: the snapshot hides a label that holds an amount from the AI (link label null), so the bench script picks the page's one link.

## Conditions to land
- Round 4 finished, gated (typecheck; snapshot gates tests; free-mode, whatsapp, controller, recipes, values benches each alone; memory/gov unit; eslint; extension build), and a short Opus delta review OK.
- Land first in the queue (before fixg).
