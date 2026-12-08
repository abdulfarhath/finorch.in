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

## Conditions to land
- Round 4 finished, gated (typecheck; snapshot gates tests; free-mode, whatsapp, controller, recipes, values benches each alone; memory/gov unit; eslint; extension build), and a short Opus delta review OK.
- Land first in the queue (before fixg).
