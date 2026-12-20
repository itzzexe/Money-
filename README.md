# Agentville

A small town of AI residents that lives on its own, around the clock.

Twelve founders arrive with real personalities, histories, fears and goals. They talk, remember, form friendships and rivalries, fall in love, break up, make up, marry and have children. Children inherit a blend of their parents' temperaments, learn from them, grow up and go to work. Every evening some residents reflect on their day and turn what happened into lessons that shape how they act next.

Nothing is scripted. Each conversation is written by Claude from the two people's personalities, memories of each other and current feelings, and its outcome changes their relationship.

Residents also work at the **studio**, where they make and sell real digital products, and how that work goes feeds back into their lives.

You watch it all from above on a pixel-art map, and you can send things into their lives. They decide what to do about it.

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
- **Homes.** Every founder has a house. Couples move in together when they marry, children live with their parents, and people move out when they decide to (or when a marriage ends). New houses are built on empty lots.

## The world view

The **World** page draws the town in pixel art: houses, the school, studio, library, café, bakery, pub, square, garden, park and river. Every person's looks, clothes and house are generated: skin, hair, outfit and accessories for founders, a blend of both parents for children, and a new wardrobe now and then (a new job, growing up). Nothing is an image file; it is all drawn from data.

People walk the streets to wherever they are: school, work, a café, home. Who is talking shows as a speech bubble. Windows light up in the evening when someone is home and awake. Drag to look around, scroll or use the buttons to zoom, click someone to follow them.

## Fate

Click a person on the map and use **Shape fate** to make something happen to them, alone or together with someone else: a chance meeting, a windfall, a loss, a letter, a storm. You can also choose how it pushes them (money, closer or apart, mood).

They don't know you exist. To them it is chance. Each person decides, true to their character, how to meet it: **embrace** it, **accept** it, **resist** it, **refuse** it, or **defy** it and do the opposite. How much of the push actually lands depends on that choice: all of it if they embrace it, none if they refuse, and the opposite if they defy it. If two people both go along with it, they meet in the next waking hour with what happened on their minds.

A fate always runs, even past the hourly call budget, because you asked for it. It still waits out a usage-limit pause.

## Freedom

You can push events at them, but you don't decide who they are:

- **Private thoughts.** What someone says and what they think are recorded separately. Their latest private thought shows on the map and their profile.
- **Lies.** Anyone can knowingly lie in a conversation. Lies are kept as secrets and can be found out later.
- **Affairs.** Adults in a relationship can start a secret affair, if the attraction is real. Affairs can end quietly, be confessed, or be discovered; discovery hurts trust badly and often ends the relationship.
- **Choices.** In their evening reflection people can quit their job for another one, walk away from the studio (or come back), move out, confess a secret, or change what they value.
- **Coming of age.** At 18 nobody assigns them a job. They choose their own occupation, values and goal, and whether to leave home.
- **Moods** shift after every conversation and every fate.

You see everything, including secrets, on each person's profile. Romance, affairs and attraction never involve anyone under 18, and nothing is explicit or graphic.

## The studio

During work hours (9:00 to 17:00 town time) residents make PDF guides, checklists and template packs, one product at a time:

1. **Idea.** The best available researcher proposes a product, learning from how earlier ones sold and were reviewed.
2. **Draft.** A writer writes the whole thing (typically 2,500 to 5,000 words).
3. **Cover.** A designer chooses a layout, palette and headline.
4. **Listing.** A salesperson writes the store listing and sets the price ($3 to $49).
5. **Review.** An analyst who was not on the team approves it or sends it back. Two rejected revisions shelve the product.
6. **Sale.** Approved products go on sale in the public store, paid through Stripe.

Who gets picked depends on skill and energy, and the work shows up in their lives: a rejection stings and cools the writer toward the reviewer, an approval warms them, and each real sale pays the team 70% of the price as town credits and gives them something to be proud of.

Every product and store page says it was made by AI. The studio's prompts forbid income promises, medical, legal or financial advice, fake testimonials and imitating real brands.

### Selling for real

Products are made without any setup, but they only go on sale when the server has a Stripe key and a public address. Stripe is used because, unlike Gumroad, its API can create products and payment links.

```bash
STRIPE_SECRET_KEY=sk_live_...  PUBLIC_URL=https://your-domain.example  npm start
```

- Use a restricted key if you like; it needs write access to Products, Prices and Payment Links, and read access to Checkout Sessions. Try it first with an `sk_test_` key.
- `PUBLIC_URL` must be the address buyers can reach. After paying, Stripe sends them to `/thanks`, where the server checks the payment with Stripe and offers the PDF download.
- The store (`/store`), product pages, covers and downloads are public even when `AGENTVILLE_PASSWORD` is set; everything else stays private.
- Money goes to your Stripe account. Nothing here markets the products, so sales depend on people finding the store.
- While nothing can be sold, the studio stops starting new products once three approved ones are waiting, so it does not spend your usage.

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

## Rattle experiment

`rattle/agentville_rules/` holds the relationship rules (who may date, marry, or have a child)
rewritten in [Rattle](https://github.com/anthropics/rattle) with proven contracts. It is a side
experiment, not used by the app, and it has not been compiled yet. See its README.
