const view = document.getElementById("view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function api(path, body) {
  const res = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const personLink = (p) => `<a href="#/person/${p.id}">${esc(p.name)}</a>`;

/** Replaces actor names in a summary with links to their pages. */
function linkNames(text, actors) {
  let out = esc(text);
  const seen = new Set();
  for (const a of [...actors].sort((x, y) => y.name.length - x.name.length)) {
    for (const n of [a.name, a.name.split(" ")[0]]) {
      if (seen.has(n)) continue;
      seen.add(n);
      const re = new RegExp(`(^|[^\\w>])(${esc(n).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?![\\w<])`);
      if (re.test(out)) {
        out = out.replace(re, `$1<a href="#/person/${a.id}">$2</a>`);
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Header

let state = null;
async function refreshHeader() {
  try {
    state = await api("/api/state");
  } catch {
    return;
  }
  document.getElementById("clock").textContent = state.time;
  const status = document.getElementById("status");
  const quiet = state.engine.pausedUntil;
  status.className = "status " + (state.running ? (quiet ? "quiet" : "live") : "");
  status.textContent = state.running ? (quiet ? "Resting" : "Live") : "Paused";
  status.title = quiet ? "Usage limit reached; conversations resume shortly" : "";
  document.getElementById("toggle").textContent = state.running ? "Pause" : "Resume";
}
document.getElementById("toggle").addEventListener("click", async () => {
  await api("/api/control", { action: state?.running ? "pause" : "start" });
  refreshHeader();
});

// ---------------------------------------------------------------------------
// Town

const FILTERS = {
  All: [],
  Conversations: ["conversation"],
  Relationships: ["friendship", "conflict", "reconciliation", "drift", "romance", "breakup", "marriage"],
  Family: ["romance", "marriage", "expecting", "birth"],
  Work: ["pitch", "studio", "review", "launch", "sale"],
  Life: ["milestone", "birthday", "goal", "founding", "system"],
};
const BIG = new Set(["romance", "marriage", "birth", "breakup", "expecting", "reconciliation", "launch", "sale"]);
const KIND_LABEL = {
  conversation: "", friendship: "Friendship", conflict: "Conflict", reconciliation: "Made up", drift: "Drift", romance: "Romance",
  breakup: "Break-up", marriage: "Wedding", expecting: "Expecting", birth: "Birth", milestone: "Milestone", birthday: "Birthday",
  goal: "New goal", founding: "Founding", system: "System",
  pitch: "Pitch", studio: "Studio", review: "Review", launch: "Launch", sale: "Sale",
};
let townFilter = "All";
const opened = new Set();

function eventRow(e) {
  const kind = KIND_LABEL[e.type] ?? e.type;
  const open = e.type === "conversation"
    ? `<button class="open" data-open="${e.id}">${opened.has(e.id) ? "Hide" : "Read"}</button>` : "";
  return `<li class="event ${BIG.has(e.type) ? "big" : ""}" data-id="${e.id}">
    <time>${esc(e.time)}</time>
    <div class="text">
      ${kind ? `<span class="kind ${e.type}">${esc(kind)}</span>` : ""}<span class="summary">${linkNames(e.summary, e.actorNames)}</span>${open}
      <div class="dlg" id="dlg-${e.id}"></div>
    </div>
  </li>`;
}

function renderDialogue(e) {
  const d = e.detail || {};
  const shifts = Object.entries(d.feelings || {}).map(([name, f]) => {
    const parts = [["warmth", f.affinity], ["trust", f.trust], ["attraction", f.attraction]]
      .filter(([, v]) => v)
      .map(([k, v]) => `<span class="${v > 0 ? "up" : "down"}">${k} ${v > 0 ? "+" : ""}${v}</span>`);
    return parts.length ? `<span>${esc(name.split(" ")[0])}: ${parts.join(", ")}</span>` : "";
  }).filter(Boolean);
  return `<div class="dialogue">
    ${d.setting ? `<div class="setting">${esc(d.setting)}</div>` : ""}
    ${(d.dialogue || []).map((l) => `<p class="line"><span class="who">${esc(l.speaker.split(" ")[0])}</span>${esc(l.line)}</p>`).join("")}
    ${shifts.length ? `<div class="shift">${shifts.join("")}</div>` : ""}
  </div>`;
}

async function toggleDialogue(id) {
  const box = document.getElementById(`dlg-${id}`);
  const btn = document.querySelector(`[data-open="${id}"]`);
  if (opened.has(id)) {
    opened.delete(id);
    box.innerHTML = "";
    btn.textContent = "Read";
    return;
  }
  opened.add(id);
  btn.textContent = "Hide";
  box.innerHTML = renderDialogue(await api(`/api/event?id=${id}`));
}

async function town() {
  const [events, people] = await Promise.all([
    api(`/api/feed?limit=80&types=${FILTERS[townFilter].join(",")}`),
    api("/api/people"),
  ]);
  const awake = people.filter((p) => p.activity !== "asleep");
  const s = state || {};
  view.innerHTML = `<div class="town">
    <div>
      <div class="filters">${Object.keys(FILTERS).map((f) => `<button class="chip ${f === townFilter ? "on" : ""}" data-filter="${f}">${f}</button>`).join("")}</div>
      <ul class="feed" id="feed">${events.map(eventRow).join("") || `<li class="empty">Nothing has happened yet.</li>`}</ul>
      ${events.length >= 80 ? `<button class="btn more" id="more">Older</button>` : ""}
    </div>
    <aside class="side">
      <section>
        <h2>Town</h2>
        <div class="stats">
          <div class="stat"><b>${s.population ?? people.length}</b><span>residents</span></div>
          <div class="stat"><b>${s.children ?? 0}</b><span>children</span></div>
          <div class="stat"><b>${s.couples ?? 0}</b><span>couples</span></div>
          <div class="stat"><b>${s.married ?? 0}</b><span>marriages</span></div>
          <div class="stat"><b>${s.births ?? 0}</b><span>born here</span></div>
          <div class="stat"><b>${s.day ?? 1}</b><span>days lived</span></div>
        </div>
      </section>
      <section>
        <h2>Right now</h2>
        <ul class="now">${(awake.length ? awake : people).slice(0, 14).map((p) => `<li>${personLink(p)}<span>${esc(p.activity)}</span></li>`).join("")}</ul>
      </section>
    </aside>
  </div>`;
  for (const id of opened) {
    const box = document.getElementById(`dlg-${id}`);
    if (box) api(`/api/event?id=${id}`).then((e) => (box.innerHTML = renderDialogue(e)));
  }
}

view.addEventListener("click", async (ev) => {
  const t = ev.target;
  if (t.dataset.open) return toggleDialogue(Number(t.dataset.open));
  if (t.dataset.filter) {
    townFilter = t.dataset.filter;
    return town();
  }
  if (t.id === "more") {
    const last = [...document.querySelectorAll("#feed .event")].pop();
    const older = await api(`/api/feed?limit=80&before=${last.dataset.id}&types=${FILTERS[townFilter].join(",")}`);
    document.getElementById("feed").insertAdjacentHTML("beforeend", older.map(eventRow).join(""));
    if (older.length < 80) t.remove();
  }
});

// ---------------------------------------------------------------------------
// People

async function people() {
  const list = await api("/api/people");
  view.innerHTML = `<h1>People</h1>
    <p class="muted" style="margin-top:6px">${list.length} residents. Click anyone to see their mind.</p>
    <table class="table" style="margin-top:20px">
      <thead><tr><th>Name</th><th>Age</th><th>Work</th><th>Partner</th><th>Mood</th><th>Now</th></tr></thead>
      <tbody>${list.map((p) => `<tr>
        <td class="name">${personLink(p)}</td>
        <td>${p.age}</td>
        <td>${esc(p.occupation || (p.stage === "adult" ? "—" : p.stage))}</td>
        <td>${p.partner ? `${personLink(p.partner)} <span class="faint">${p.partner.status === "married" ? "married" : "dating"}</span>` : `<span class="faint">—</span>`}</td>
        <td>${esc(p.mood)}</td>
        <td class="muted">${esc(p.activity)}</td>
      </tr>`).join("")}</tbody>
    </table>`;
}

function bar(value, max = 100) {
  return `<div class="bar-track"><div class="bar-fill" style="width:${Math.max(0, Math.min(100, (value / max) * 100))}%"></div></div>`;
}
function divergeBar(v) {
  const w = Math.min(50, Math.abs(v) / 2);
  const left = v >= 0 ? 50 : 50 - w;
  return `<div class="bar-track diverge"><div class="bar-fill ${v < 0 ? "neg" : ""}" style="left:${left}%;width:${w}%"></div></div>`;
}

async function person(id) {
  const p = await api(`/api/person?id=${id}`);
  const fam = [
    ...p.family.parents.map((x) => ["Parent", x]),
    ...(p.partner ? [[p.partner.status === "married" ? "Spouse" : "Partner", p.partner]] : []),
    ...p.family.children.map((x) => ["Child", x]),
  ];
  const known = p.relationships.filter((r) => r.interactions > 0 || r.label !== "stranger");
  view.innerHTML = `
    <div class="person-head">
      <div>
        <h1>${esc(p.name)}</h1>
        <div class="meta">${p.age}, ${esc(p.gender)}${p.occupation ? `, ${esc(p.occupation)}` : ""} · generation ${p.generation} · feeling ${esc(p.mood)} · ${esc(p.activity)}</div>
      </div>
      <div class="goal"><span class="faint">Goal</span><br>${esc(p.goal)}</div>
    </div>
    <div class="cols">
      <div>
        <h2>About</h2>
        <p>${esc(p.backstory)}</p>
        <dl class="kv" style="margin-top:14px">
          <dt>Values</dt><dd>${esc(p.values)}</dd>
          <dt>Fears</dt><dd>${esc(p.fears)}</dd>
          <dt>Savings</dt><dd>${p.wealth} credits</dd>
          <dt>Energy</dt><dd>${p.energy}/100</dd>
        </dl>
        <h2>Personality</h2>
        <div class="bars">${Object.entries(p.traits).map(([k, v]) => `<span>${k}</span>${bar(v)}<span class="mono">${v}</span>`).join("")}</div>
        <h2>Skills</h2>
        <div class="bars">${Object.entries(p.skills).map(([k, v]) => `<span>${k}</span>${bar(v)}<span class="mono">${v}</span>`).join("")}</div>
        <h2>Family</h2>
        ${fam.length ? `<dl class="kv">${fam.map(([k, x]) => `<dt>${k}</dt><dd>${personLink(x)}</dd>`).join("")}</dl>` : `<p class="muted">No family yet.</p>`}
      </div>
      <div>
        <h2>Relationships</h2>
        <ul class="rels">${known.slice(0, 24).map((r) => `<li>
          <span>${personLink(r)}</span><span class="label">${esc(r.label)}${r.attraction >= 40 && !["parent", "child", "sibling"].includes(r.label) ? " · drawn to" : ""}</span>${divergeBar(r.affinity)}
        </li>`).join("") || `<li class="muted">Keeps to themselves so far.</li>`}</ul>
      </div>
    </div>
    <h2>Memories and lessons</h2>
    <ul class="memories">${p.memories.map((m) => `<li class="${m.kind}"><time>${esc(m.time)}</time><span>${m.kind !== "observation" ? `<b>${m.kind === "lesson" ? "Learned" : "Realised"}:</b> ` : ""}${esc(m.content)}</span></li>`).join("") || `<li class="muted">No memories yet.</li>`}</ul>
    <h2>Life so far</h2>
    <ul class="feed">${p.events.map((e) => eventRow({ ...e, actorNames: [] })).join("") || `<li class="empty">Nothing yet.</li>`}</ul>`;
}

// ---------------------------------------------------------------------------
// Families

async function families() {
  const { people, bonds } = await api("/api/families");
  const byId = new Map(people.map((p) => [p.id, p]));
  const kids = (a, b) => people.filter((c) => (c.parent_a === a && c.parent_b === b) || (c.parent_a === b && c.parent_b === a));
  const node = (p) => {
    const own = bonds.filter((b) => b.status !== "ended" && (b.a_id === p.id || b.b_id === p.id));
    const sub = own.flatMap((b) => kids(b.a_id, b.b_id));
    return `<li>${personLink(p)} <span class="faint">${p.age ? `age ${p.age}` : "newborn"}</span>${sub.length ? `<ul class="tree">${sub.map(node).join("")}</ul>` : ""}</li>`;
  };
  const households = bonds.filter((b) => byId.has(b.a_id) && byId.has(b.b_id) && (b.status !== "ended" || kids(b.a_id, b.b_id).length));
  const ended = bonds.filter((b) => b.status === "ended" && !kids(b.a_id, b.b_id).length);
  const paired = new Set(bonds.filter((b) => b.status !== "ended").flatMap((b) => [b.a_id, b.b_id]));
  const single = people.filter((p) => !paired.has(p.id) && !p.parent_a);
  view.innerHTML = `<h1>Families</h1>
    <p class="muted" style="margin-top:6px">Couples, marriages and the children born in town.</p>
    <h2>Households</h2>
    ${households.map((b) => {
      const a = byId.get(b.a_id), c = byId.get(b.b_id);
      const children = kids(b.a_id, b.b_id);
      return `<div class="family">
        <div class="couple">${personLink(a)} &amp; ${personLink(c)}<span class="tag">${b.status === "married" ? "married" : b.status === "ended" ? "separated" : "together"} since ${esc(b.since)}${b.expecting_until ? " · expecting" : ""}</span></div>
        ${children.length ? `<ul class="tree">${children.map(node).join("")}</ul>` : ""}
      </div>`;
    }).join("") || `<p class="muted">No couples yet. Give it time.</p>`}
    <h2>Single founders</h2>
    <p>${single.map(personLink).join(", ") || `<span class="muted">Everyone is spoken for.</span>`}</p>
    ${ended.length ? `<h2>Past relationships</h2><p class="muted">${ended.map((b) => `${esc(byId.get(b.a_id)?.name ?? "?")} &amp; ${esc(byId.get(b.b_id)?.name ?? "?")}`).join(" · ")}</p>` : ""}`;
}

// ---------------------------------------------------------------------------
// Studio

const STAGE = { drafting: "Writing", designing: "Cover design", listing: "Listing", review: "In review", ready: "Approved", published: "On sale", shelved: "Shelved" };
const money = (n) => `$${Number(n).toFixed(2)}`;

async function studio() {
  const s = await api("/api/studio");
  const inWork = s.products.filter((p) => ["drafting", "designing", "listing", "review"].includes(p.stage));
  const done = s.products.filter((p) => !inWork.includes(p));
  const row = (p) => `<tr>
    <td class="name"><a href="#/product/${p.id}">${esc(p.title)}</a><div class="faint" style="font-size:13px">${esc(p.kind)} for ${esc(p.audience)}</div></td>
    <td>${esc(STAGE[p.stage] ?? p.stage)}${p.revisions ? ` <span class="faint">· rev ${p.revisions}</span>` : ""}${p.error ? ` <span class="down" title="${esc(p.error)}">· error</span>` : ""}</td>
    <td>${Object.values(p.team).filter(Boolean).map(personLink).join(", ")}</td>
    <td class="mono">$${p.price}</td><td class="mono">${p.sales}</td><td class="mono">${money(p.revenue)}</td>
  </tr>`;
  const table = (list) => `<table class="table"><thead><tr><th>Product</th><th>Stage</th><th>Team</th><th>Price</th><th>Sold</th><th>Revenue</th></tr></thead><tbody>${list.map(row).join("")}</tbody></table>`;
  view.innerHTML = `<h1>Studio</h1>
    <p class="muted" style="margin-top:6px">Residents research, write, design, price and review digital guides. Real sales pay the team in town credits.</p>
    <div class="stats" style="grid-template-columns:repeat(4,1fr);margin:24px 0">
      <div class="stat"><b>${money(s.totals.revenueCents / 100)}</b><span>real revenue</span></div>
      <div class="stat"><b>${s.totals.sales}</b><span>sales</span></div>
      <div class="stat"><b>${s.products.filter((p) => p.stage === "published").length}</b><span>on sale</span></div>
      <div class="stat"><b>${inWork.length}</b><span>in the works</span></div>
    </div>
    ${s.canSell ? `<div class="notice">Selling through Stripe${s.stripeTestMode ? " in <b>test mode</b>" : ""}. Public store: <a href="/store" target="_blank">${esc(s.publicUrl)}/store</a></div>`
      : `<div class="notice warn">Not selling yet. Products are made and reviewed, then wait as "Approved". To sell them, start the server with <span class="mono">STRIPE_SECRET_KEY</span> and <span class="mono">PUBLIC_URL</span> (see README).</div>`}
    <h2>In the works</h2>${inWork.length ? table(inWork) : `<p class="muted">${s.products.filter((p) => p.stage === "ready").length >= 3 ? "Paused: three approved products are waiting to go on sale, so the studio saves your usage until they do." : "Nothing right now. The studio works 9:00 to 17:00, town time."}</p>`}
    <h2>Catalogue</h2>${done.length ? table(done) : `<p class="muted">No finished products yet.</p>`}`;
}

async function product(id) {
  const p = await api(`/api/product?id=${id}`);
  const title = p.listing?.title ?? p.idea.title;
  view.innerHTML = `<div class="person-head"><div><h1>${esc(title)}</h1>
      <div class="meta">${esc(STAGE[p.stage] ?? p.stage)} · ${esc(p.idea.kind)} for ${esc(p.idea.audience)} · started ${esc(p.created)}${p.words ? ` · ${p.words} words` : ""}</div></div>
      <div class="goal">${p.link_url ? `<a class="btn primary" href="/store/${esc(p.slug)}" target="_blank">Store page</a>` : ""}
      ${p.stage === "ready" ? `<button class="btn" id="publish">Publish now</button>` : ""}
      ${p.content ? `<a class="btn" href="/api/product/pdf?id=${p.id}" target="_blank">PDF</a>` : ""}</div></div>
    ${p.error ? `<div class="notice warn">${esc(p.error)}</div>` : ""}
    <div class="cols"><div>
      <h2>Team</h2><dl class="kv">${Object.entries(p.team).map(([role, m]) => `<dt>${esc(role)}</dt><dd>${personLink(m)}</dd>`).join("")}</dl>
      <h2>The idea</h2><p>${esc(p.idea.problem)}</p><p class="muted">“${esc(p.idea.pitch)}”</p>
      <h2>Outline</h2><ol>${p.idea.outline.map((s) => `<li>${esc(s.heading)}</li>`).join("")}</ol>
      ${p.review_notes ? `<h2>Review${p.review_score ? ` · ${p.review_score}/10` : ""}</h2><p>${esc(p.review_notes)}</p>` : ""}
    </div><div>
      ${p.cover ? `<h2>Cover</h2><img src="/api/product/cover?id=${p.id}" alt="" style="width:240px;border:1px solid var(--line);border-radius:4px">` : ""}
      ${p.listing ? `<h2>Listing · $${p.listing.priceUsd}</h2><p><b>${esc(p.listing.tagline)}</b></p><p style="white-space:pre-line">${esc(p.listing.description)}</p>` : ""}
      ${p.salesList.length ? `<h2>Sales</h2><ul class="now">${p.salesList.map((s) => `<li><span class="mono">${esc(s.at.slice(0, 16).replace("T", " "))}</span><span>${money(s.amount)}</span></li>`).join("")}</ul>` : ""}
    </div></div>`;
  document.getElementById("publish")?.addEventListener("click", async (ev) => {
    ev.target.disabled = true;
    try { await api("/api/product/publish", { id: p.id }); product(id); } catch (e) { alert(e.message); ev.target.disabled = false; }
  });
}

// ---------------------------------------------------------------------------
// Settings

async function settings() {
  const s = await api("/api/state");
  const st = s.settings;
  const radio = (v, label, note) => `<label class="radio"><input type="radio" name="engine" value="${v}" ${st.engine === v ? "checked" : ""}> ${label} <small>${note}</small></label>`;
  view.innerHTML = `<h1>Settings</h1>
    ${s.engine.pausedUntil ? `<div class="notice warn">Usage limit reached. Conversations resume at ${new Date(s.engine.pausedUntil).toLocaleTimeString()}.</div>` : ""}
    ${s.engine.lastError ? `<div class="notice warn">Last model error: ${esc(s.engine.lastError)}</div>` : ""}
    <form class="settings" id="settings">
      <div class="field"><label>Mind engine<small>${s.engine.callsLastHour} calls in the last hour</small></label><div>
        ${radio("claude-cli", "Claude subscription", s.engine.cliAvailable ? "via Claude Code on this machine" : "Claude Code not found on this machine")}
        ${radio("api", "Anthropic API", "uses ANTHROPIC_API_KEY, billed per token")}
        ${radio("mock", "Offline", "scripted behaviour, no model")}
      </div></div>
      <div class="field"><label>Call budget<small>Model calls per hour. Keeps a subscription inside its limits.</small></label><input type="number" name="maxCallsPerHour" value="${st.maxCallsPerHour}" min="1"></div>
      <div class="field"><label>Seconds per hour<small>Real seconds for one hour in town.</small></label><input type="number" name="tickSeconds" value="${st.tickSeconds}" min="2"></div>
      <div class="field"><label>Conversations per hour<small>Per hour in town, while people are awake.</small></label><input type="number" name="conversationsPerTick" value="${st.conversationsPerTick}" min="0" max="6"></div>
      <div class="field"><label>Reflections per day<small>Evening reflections that turn memories into lessons.</small></label><input type="number" name="reflectionsPerDay" value="${st.reflectionsPerDay}" min="0" max="30"></div>
      <div class="field"><label>Subscription models<small>Everyday talk / deep thinking</small></label><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><input type="text" name="cliChatModel" value="${esc(st.cliChatModel)}"><input type="text" name="cliDeepModel" value="${esc(st.cliDeepModel)}"></div></div>
      <div class="field"><label>API models<small>Everyday talk / deep thinking</small></label><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><input type="text" name="apiChatModel" value="${esc(st.apiChatModel)}"><input type="text" name="apiDeepModel" value="${esc(st.apiDeepModel)}"></div></div>
      <div class="field"><label>Studio<small>Residents make products during work hours.</small></label><div>
        <label class="radio"><input type="radio" name="studioEnabled" value="on" ${st.studioEnabled ? "checked" : ""}> Open</label>
        <label class="radio"><input type="radio" name="studioEnabled" value="off" ${st.studioEnabled ? "" : "checked"}> Closed</label></div></div>
      <div class="field"><span></span><div><button class="btn primary" type="submit">Save</button> <span id="saved" class="muted"></span></div></div>
    </form>
    <h2>Danger zone</h2>
    <p class="muted">Start a brand-new town with the twelve founders. Everything that happened is lost.</p>
    <button class="btn danger" id="reset" type="button">Reset town</button>`;
  document.getElementById("settings").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const body = Object.fromEntries(new FormData(ev.target));
    await api("/api/settings", body);
    document.getElementById("saved").textContent = "Saved.";
    refreshHeader();
  });
  document.getElementById("reset").addEventListener("click", async () => {
    if (prompt('Type RESET to start a new town.') !== "RESET") return;
    await api("/api/reset", { confirm: "RESET" });
    location.hash = "#/";
  });
}

// ---------------------------------------------------------------------------
// Router

const routes = [
  [/^#?\/?$/, "town", town],
  [/^#\/people$/, "people", people],
  [/^#\/person\/(\d+)$/, "people", (m) => person(m[1])],
  [/^#\/families$/, "families", families],
  [/^#\/studio$/, "studio", studio],
  [/^#\/product\/(\d+)$/, "studio", (m) => product(m[1])],
  [/^#\/settings$/, "settings", settings],
];
let current = "town";

async function route() {
  const hash = location.hash || "#/";
  for (const [re, nav, fn] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    current = nav;
    document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === nav));
    try {
      await fn(m);
    } catch (e) {
      view.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
    }
    window.scrollTo(0, 0);
    return;
  }
  location.hash = "#/";
}

window.addEventListener("hashchange", route);
await refreshHeader();
await route();

// Live updates: header every few seconds, the town feed when something new happens.
let lastTop = null;
setInterval(async () => {
  await refreshHeader();
  if (current !== "town" || (location.hash || "#/").length > 2) return;
  const top = await api(`/api/feed?limit=1&types=${FILTERS[townFilter].join(",")}`).catch(() => []);
  const id = top[0]?.id ?? null;
  if (lastTop !== null && id !== lastTop && window.scrollY < 200) town();
  lastTop = id;
}, 4000);
