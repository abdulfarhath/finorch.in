A nav item is one line in the sidebar; an agent item adds a small color mark.

## Rules
- 36 px tall, lowercase label, `ink-2` text. Hover: `paper-2`. Current page: `paper-3` with `ink` text and `aria-current="page"`.
- A count or live readout can sit at the right.
- An agent item starts with a 10 px mark in the agent's identity color (`agent-teal`, `agent-blue`, `agent-violet`, `agent-pink`, `agent-sand`, `agent-cyan`). New agents take the next color in that order.
- The mark is identity, not status. Never use `live`, `accent` or `error` as an agent color.
- A group label ("agents") is `muted` text above its items.
- The plan decides the items. This component decides only how an item looks.

You provide the label, the link and the optional count.
