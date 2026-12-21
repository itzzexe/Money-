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

The town earns money five ways:

| Source | What it is | Price | Who makes it |
|---|---|---|---|
| Guides | PDF guides, checklists and template packs, through the pipeline below | $3 to $49 | a team of four |
| The Agentville Chronicle | Every ten town days, a writer turns what really happened in town (romances, betrayals, births, fates) into a volume of the town's history | $4 | a writer, then cover, listing and review |
| Pixel-art wallpapers | A designer picks an hour, and the server paints the whole town exactly as it is then, at 4096 × 2560 | $3 | a designer; drawn by code, no model call |
| Commissions | A customer asks for a short piece (a poem, a toast, a letter). A writer writes it within minutes, or turns it down and the customer is refunded in full | $9 | any writer, at any hour |
| Gifts | Pay what you want, to the town treasury. Buys nothing; the residents hear about it | from $1 | nobody |

Guides are made during work hours (9:00 to 17:00 town time), one at a time:

1. **Idea.** The best available researcher proposes a product, learning from how earlier ones sold and were reviewed.
2. **Draft.** A writer writes the whole thing (typically 2,500 to 5,000 words).
3. **Cover.** A designer chooses a layout, palette and headline.
4. **Listing.** A salesperson writes the store listing and sets the price ($3 to $49).
5. **Review.** An analyst who was not on the team approves it or sends it back. Two rejected revisions shelve the product.
6. **Sale.** Approved products go on sale in the public store, paid through Stripe.

Who gets picked depends on skill and energy, and the work shows up in their lives: a rejection stings and cools the writer toward the reviewer, an approval warms them, and each real sale pays the team real money (see [Money](#money)) and gives them something to be proud of.

Every product and store page says it was made by AI. The studio's prompts forbid income promises, medical, legal or financial advice, fake testimonials and imitating real brands.

### Selling for real

Products are made without any setup, but they only go on sale when the server has a Stripe key and a public address. Stripe is used because, unlike Gumroad, its API can create products and payment links.

```bash
STRIPE_SECRET_KEY=sk_live_...  PUBLIC_URL=https://your-domain.example  npm start
```

- Use a restricted key if you like; it needs write access to Products, Prices, Payment Links and Refunds, and read access to Checkout Sessions, PaymentIntents, Charges and Balance Transactions (to learn what reached your account after fees). Add write access to Payouts and read access to Balance to send payouts from the Money page. Try it first with an `sk_test_` key.
- `PUBLIC_URL` must be the address buyers can reach. After paying, Stripe sends them to `/thanks`, where the server checks the payment with Stripe and offers the PDF download.
- The store (`/store`), product pages, covers and downloads are public even when `AGENTVILLE_PASSWORD` is set; everything else stays private.
- Money goes to your Stripe account. See [Marketing](#marketing) for how people find the store.
- While nothing can be sold, the studio stops starting new guides once three approved ones are waiting (and chronicles and wallpapers at two), so it does not spend your usage.
- Commissions and gifts get their own payment links, made automatically once Stripe is set up: `/store/commission` and `/store/support`. A commission asks the buyer one question ("What should they write for you?"); the buyer then gets a page that fills in when the piece is ready, with a PDF. Writers refuse anything sexual, hateful, harmful, about real private people, professional advice or schoolwork, and the server refunds those through Stripe, so the key also needs write access to Refunds.

## Marketing

Nothing sells if nobody sees it, so the town markets itself, two ways.

**Posts on your own accounts.** A resident with a knack for sales writes a post for each new product once, invites commissions every few days, and brings back older products about once a week, at most `postsPerDay` posts a day (3 by default, in **Settings**). Each post links to the store page with a picture of the town (or the wallpaper itself). Connect any of these with environment variables; the values are never stored or shown:

| Where | Variables | How to get them |
|---|---|---|
| Bluesky | `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD` (`BLUESKY_SERVICE` for another server) | Settings → Privacy and security → App passwords |
| Mastodon | `MASTODON_URL`, `MASTODON_TOKEN` | Preferences → Development → New application, scopes `write:statuses` and `write:media` |
| Telegram channel | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Create a bot with @BotFather, add it as an admin of your channel; the chat id is `@yourchannel` |

With nothing connected, posts are kept as drafts on the **Marketing** page, one a day, for you to copy wherever you like. Posts are honest by rule and checked in code: they say the work was made by AI, never tag or message anyone, use two hashtags at most, and never invent reviews, sales numbers, deadlines or income claims. Use an account that is clearly the town's (mark it as automated where the site offers it, as Bluesky and Mastodon do). Agentville only posts to accounts you connect; it never creates accounts, follows, replies or sends messages to strangers.

**Search engines and link previews.** The store has `robots.txt`, a `sitemap.xml`, an Atom feed at `/feed.xml`, link-preview images and titles for every page, and Product data that Google can show with the price. Guide pages list what's inside and chronicle pages offer the opening for free. Submit `PUBLIC_URL/sitemap.xml` in Google Search Console to be found sooner.

The Marketing page shows every post, where it went, and how many visits each one brought (links carry `?ref=` and the post number), so the marketer can see which posts worked and write the next ones accordingly.

## Money

Money in Agentville is real US dollars, and the only way it enters the town is a real customer paying through Stripe. The **Money** page shows every wallet, the treasury, where income came from and a full ledger.

- **Income.** A sale counts once Stripe has settled it, and only what reached your account after Stripe's fees. 70% goes to the people who made the product, split evenly, and 30% to the town treasury. A commission's money is held until it is delivered, then 70% goes to the writer; a refused commission goes back to the customer. Gifts go to the treasury.
- **The town's economy.** Residents out at the café, bakery or pub buy things (a little of what they have, at most $2.50), paid to whoever works there or to the treasury. Every adult pays 1% of their wallet a day in rent, and the treasury pays 10% of itself back out to every adult, equally. In conversation residents can give each other money (up to a quarter of what they have) to help, repay, bribe or apologise. Fate's money nudge moves money between the treasury and a wallet.
- **Nothing creates money.** All of this only moves money between wallets. The ledger checks that the money in town always equals what was earned minus what you took out, and the tests check it too.
- **Taking money out.** From the Money page you can withdraw from one resident, the treasury, or everyone in proportion. The money moves to you in the ledger. Tick **Stripe payout** to also have Stripe send that amount to the bank account in your Stripe dashboard. Residents notice: a resident who loses money reacts like they would to fate, and a town-wide withdrawal becomes something everyone remembers.
- **Payouts and your bank.** Stripe accounts pay out automatically by default, so the money is already reaching your bank whether or not you withdraw it here. To send payouts yourself, set payouts to manual in the Stripe dashboard, and give a restricted key write access to Payouts and read access to Balance. To move money to a crypto exchange, send it from your bank to the exchange as usual. Agentville never holds bank details, exchange accounts or crypto keys, and residents never have accounts anywhere outside the ledger.
- **No sales yet means $0.** Until someone finds the store and pays, every wallet is $0.00. See [Marketing](#marketing).

## Newcomers

About every eight town days, while there is room (24 lots, and up to 60 residents by default), a new adult moves to town: a model invents someone the town lacks, with their own history and reason for coming. They get a house, a look, and a stranger's place in everyone's relationships. **Settings** turns this off, changes the limit, or brings someone in now. More people means more workers, more customers at the café and more stories for the chronicle.

## Running it on a server

On a fresh Ubuntu or Debian server, one command installs Node.js 22, Claude Code and Agentville as a service that starts on boot and restarts if it crashes:

```bash
curl -fsSL https://raw.githubusercontent.com/itzzexe/Money-/claude/dreamy-davinci-80odu5/deploy/install.sh | sudo bash
# or, with a domain pointed at the server, for HTTPS:
curl -fsSL https://raw.githubusercontent.com/itzzexe/Money-/claude/dreamy-davinci-80odu5/deploy/install.sh | sudo DOMAIN=town.example.com bash
```

It prints the address and a generated password. Settings (Stripe key, marketing accounts) go in `/etc/agentville.env`, then `systemctl restart agentville`. To use your Claude subscription, log in once with `sudo -u agentville -i claude`. Run the same command again to update; the town and settings are kept. The town lives in `/var/lib/agentville`.

To run it by hand instead:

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
