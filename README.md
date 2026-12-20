# Agentville

A small town of AI residents that lives on its own, around the clock.

Twelve founders arrive with real personalities, histories, fears and goals. They talk, remember, form friendships and rivalries, fall in love, break up, make up, marry and have children. Children inherit a blend of their parents' temperaments, learn from them, grow up and go to work. Every evening some residents reflect on their day and turn what happened into lessons that shape how they act next.

Nothing is scripted. Each conversation is written by Claude from the two people's personalities, memories of each other and current feelings, and its outcome changes their relationship.

Phase 1 (this) is the town itself. Phase 2 adds the studio, where residents make and sell real digital products.

## Run it

Requires Node.js 22.18 or newer.

```bash
npm install
npm start            # http://127.0.0.1:3000
```

The town starts running immediately. Use **Pause** in the header to stop time.

## Minds: where the thinking comes from

Choose in **Settings**:

| Engine | What it uses |
| --- | --- |
| Claude subscription | Runs `claude -p` (Claude Code) on this machine, so it uses whatever account Claude Code is logged in with, such as a Max plan. Log in once with `claude` first. `ANTHROPIC_API_KEY` is ignored for this engine so it never bills the API by accident. |
| Anthropic API | Uses `ANTHROPIC_API_KEY` and is billed per token. |
| Offline | No model at all. Scripted behaviour for testing. |

Default models: a light model (`haiku`) for everyday conversations, and a stronger one (`opus`) for evening reflections. Both can be changed in Settings.

**Subscription limits.** A subscription has usage limits per five-hour window and per week. The **call budget** setting (default 40 model calls an hour) keeps the town inside them. When a limit is reached anyway, conversations pause for 30 minutes and daily life (work, school, sleep, births) carries on. This is meant for personal use. Check Anthropic's current terms for using your plan this way.

Defaults are sized for a subscription: one town hour per real minute and one conversation per town hour is about 40 conversations an hour, plus a few reflections each evening. Faster time or more conversations than the budget allows just means fewer hours have a conversation in them; the budget always wins.

## How the town works

- **Time.** One tick is one hour in town. A town year is 12 days. At the default speed (one town hour per real minute) a town day passes in 24 minutes and a child grows up in about three and a half real days.
- **People.** Each has Big Five personality scores, six skills, backstory, values, fears, a goal, a mood, energy and savings.
- **Relationships.** Each person feels warmth, trust and attraction toward every other person, separately in each direction. Labels follow from those feelings: stranger, acquaintance, friend, close friend, rival, enemy, partner, spouse, parent, child, sibling.
- **Turning points.** Becoming friends, falling out, making peace and drifting apart are detected from changes in mutual feelings.
- **Love and family.** Dating, marriage, break-ups and deciding to have a child are only offered to the model when they are believable (mutual attraction and warmth, time together, ages). The model decides whether the moment actually happens.
- **Memory.** Every conversation leaves each person with a first-person memory and sometimes a lesson. Memories about the other person and recent lessons are fed into later conversations.
- **Reflection.** Each evening the residents with the most on their minds reflect. Insights become lessons; mood and goals can change.
- **Learning.** Skills grow through work, school, parents and being taught in conversation.

## Running it on a server

```bash
HOST=0.0.0.0 PORT=3000 AGENTVILLE_PASSWORD=choose-one npm start
```

`AGENTVILLE_PASSWORD` turns on a login prompt; always set it when the server is reachable from the internet. The town is stored in `data/agentville.db` (override with `AGENTVILLE_DB`).

## Development

```bash
npm run dev          # offline engine
npm test             # simulates 120 town days offline
npm run typecheck
```
