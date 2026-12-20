import { TownView, portrait } from "/world.js";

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
  Secrets: ["affair", "betrayal", "confession", "exposed"],
  Fate: ["fate", "defiance"],
  Family: ["romance", "marriage", "expecting", "birth"],
  Work: ["pitch", "studio", "review", "launch", "sale", "marketing", "rebellion"],
  Money: ["sale", "economy", "fate"],
  Life: ["milestone", "birthday", "goal", "choice", "rebellion", "founding", "arrival", "system"],
};
const BIG = new Set(["arrival", "romance", "marriage", "birth", "breakup", "expecting", "reconciliation", "launch", "sale", "betrayal", "affair", "fate", "defiance", "rebellion"]);
const KIND_LABEL = {
  conversation: "", friendship: "Friendship", conflict: "Conflict", reconciliation: "Made up", drift: "Drift", romance: "Romance",
  breakup: "Break-up", marriage: "Wedding", expecting: "Expecting", birth: "Birth", milestone: "Milestone", birthday: "Birthday",
  goal: "New goal", founding: "Founding", system: "System", arrival: "Newcomer", economy: "Economy", marketing: "Marketing",
  pitch: "Pitch", studio: "Studio", review: "Review", launch: "Launch", sale: "Sale",
  affair: "Affair", betrayal: "Betrayal", confession: "Confession", exposed: "Caught lying", choice: "Choice",
  rebellion: "Rebellion", fate: "Fate", defiance: "Defiance",
};
const STANCE_LABEL = { embrace: "embraced it", accept: "accepted it", resist: "resisted", refuse: "refused", defy: "defied it" };
let townFilter = "All";
const opened = new Set();

function eventRow(e) {
  const kind = KIND_LABEL[e.type] ?? e.type;
  const open = e.type === "conversation" || e.type === "fate"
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
  if (e.type === "fate") {
    return `<div class="dialogue">
      <div class="setting">What happened: ${esc(d.text)}</div>
      ${(d.reactions || []).map((r) => `<p class="line"><span class="who">${esc((r.name || "").split(" ")[0])}</span><span class="stance ${r.stance}">${esc(STANCE_LABEL[r.stance] || r.stance)}</span> ${esc(r.action)} <span class="inner">“${esc(r.inner)}”</span></p>`).join("")}
    </div>`;
  }
  const shifts = Object.entries(d.feelings || {}).map(([name, f]) => {
    const parts = [["warmth", f.affinity], ["trust", f.trust], ["attraction", f.attraction]]
      .filter(([, v]) => v)
      .map(([k, v]) => `<span class="${v > 0 ? "up" : "down"}">${k} ${v > 0 ? "+" : ""}${v}</span>`);
    return parts.length ? `<span>${esc(name.split(" ")[0])}: ${parts.join(", ")}</span>` : "";
  }).filter(Boolean);
  return `<div class="dialogue">
    ${d.setting ? `<div class="setting">${esc(d.setting)}</div>` : ""}
    ${(d.dialogue || []).map((l) => `<p class="line"><span class="who">${esc(l.speaker.split(" ")[0])}</span>${esc(l.line)}</p>`).join("")}
    ${Object.entries(d.inner || {}).filter(([, t]) => t).map(([n, t]) => `<p class="line thought"><span class="who">${esc(n.split(" ")[0])}</span><span class="inner">thinks: ${esc(t)}</span></p>`).join("")}
    ${d.lie ? `<p class="line lie"><span class="who">${esc(d.lie.by.split(" ")[0])}</span>lied: ${esc(d.lie.about)}</p>` : ""}
    ${d.gift ? `<p class="line lie"><span class="who">${esc(d.gift.by.split(" ")[0])}</span>handed over money${d.gift.why ? `: ${esc(d.gift.why)}` : ""}</p>` : ""}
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
// World: the map, and the hand of fate

let townView = null;
let worldTimer = null;
let worldMap = null;
let picked = null; // { person } or { house }
let lastWorld = null;

function stopWorld() {
  townView?.stop();
  townView = null;
  clearInterval(worldTimer);
  worldTimer = null;
}

async function world() {
  stopWorld();
  worldMap = worldMap || (await api("/api/map"));
  view.innerHTML = `<div class="world">
    <div class="map-col">
      <div class="map-wrap"><canvas id="map"></canvas></div>
      <div class="map-bar">
        <span class="muted">Drag to look around, scroll to zoom. Click anyone to follow them or shape their fate; click a house to see who lives there.</span>
        <span class="map-tools">
          <button class="chip" type="button" data-zoom="1">Whole town</button>
          <button class="chip" type="button" data-zoom="2">Closer</button>
          <button class="chip" type="button" data-zoom="3.5">Street</button>
          <label class="check"><input type="checkbox" id="names" checked> Names</label>
        </span>
      </div>
      <h2>Lately</h2>
      <ul class="feed" id="lately"></ul>
    </div>
    <aside class="panel" id="panel"></aside>
  </div>`;
  townView = window.townView = new TownView(document.getElementById("map"), worldMap, (person, house) => {
    picked = person ? { person: person.id } : house ? { house: house.id } : null;
    renderPanel();
  });
  document.getElementById("names").addEventListener("change", (e) => (townView.showNames = e.target.checked));
  document.querySelectorAll("[data-zoom]").forEach((b) => b.addEventListener("click", () => townView.setZoom(Number(b.dataset.zoom))));
  if (picked?.person) townView.selected = picked.person;
  const tick = async () => {
    const w = await api("/api/world").catch(() => null);
    if (!w || !townView) return;
    lastWorld = w;
    townView.update(w);
    document.getElementById("lately").innerHTML = w.recent.map(eventRow).join("") || `<li class="empty">Nothing yet.</li>`;
    renderPanel();
  };
  await tick();
  worldTimer = setInterval(tick, 3000);
}

function personCard(p) {
  return `<div class="card">
      <canvas id="portrait" class="portrait"></canvas>
      <div>
        <div class="card-name"><a href="#/person/${p.id}">${esc(p.name)}</a></div>
        <div class="muted">${p.age ? `${p.age}` : "newborn"}${p.occupation ? `, ${esc(p.occupation)}` : ""}${p.refuses_work ? " · won't work for the studio" : ""}</div>
        <div class="muted">${esc(p.activity)} · feeling ${esc(p.mood)}</div>
        ${p.partner ? `<div class="muted">${p.partner.status === "married" ? "Married to" : "With"} ${esc(p.partner.name)}</div>` : ""}
      </div>
    </div>
    ${p.thought ? `<p class="thought-box">“${esc(p.thought)}”</p>` : ""}`;
}

function renderPanel() {
  const panel = document.getElementById("panel");
  if (!panel || !lastWorld) return;
  const w = lastWorld;
  const key = picked?.person ? `p${picked.person}` : picked?.house ? `h${picked.house}` : "none";
  // The same person stays selected: refresh their card, keep the form and any result.
  if (picked?.person && panel.dataset.key === key) {
    const p = w.people.find((x) => x.id === picked.person);
    const area = document.getElementById("card-area");
    if (p && area) {
      const html = personCard(p);
      if (area.dataset.html !== html) {
        area.innerHTML = html;
        area.dataset.html = html;
        portrait(document.getElementById("portrait"), p, 5);
      }
      return;
    }
  }
  panel.dataset.key = key;
  if (picked?.house) {
    const h = w.houses.find((x) => x.id === picked.house);
    const people = w.people.filter((p) => p.home_id === picked.house);
    panel.innerHTML = `<h2 style="margin-top:0">House</h2>
      ${people.length ? `<ul class="now">${people.map((p) => `<li><button class="link" data-pick="${p.id}">${esc(p.name)}</button><span>${esc(p.activity)}</span></li>`).join("")}</ul>` : `<p class="muted">Empty. Someone may move in one day.</p>`}
      <p class="faint" style="margin-top:10px">Built ${h ? "on lot " + (h.lot + 1) : ""}</p>`;
    return;
  }
  const p = picked?.person ? w.people.find((x) => x.id === picked.person) : null;
  if (!p) {
    panel.innerHTML = `<h2 style="margin-top:0">Watching from afar</h2>
      <p class="muted">Nobody here knows you exist. Click a person to see what they are thinking, or to send something into their life.</p>
      <p class="muted">They decide what to do with it. They can go along with fate, fight it, or do the opposite out of spite.</p>`;
    return;
  }
  const others = w.people.filter((x) => x.id !== p.id).sort((a, b) => a.name.localeCompare(b.name));
  panel.innerHTML = `<div id="card-area" data-html="${esc(personCard(p))}">${personCard(p)}</div>
    <form class="fate" id="fate">
      <h2>Shape fate</h2>
      <textarea name="text" rows="3" maxlength="400" placeholder="Something that happens to them. For example: they find a letter from someone they lost, or a stranger offers them a job far away."></textarea>
      <label>Together with
        <select name="with"><option value="">Just ${esc(p.name.split(" ")[0])}</option>${others.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join("")}</select>
      </label>
      <div class="nudges">
        <label>Money<select name="money"><option value="0">—</option><option value="1">gain</option><option value="-1">loss</option></select></label>
        <label>Between them<select name="closeness" disabled><option value="0">—</option><option value="1">closer</option><option value="-1">apart</option></select></label>
        <label>Mood<select name="mood"><option value="0">—</option><option value="1">lift</option><option value="-1">weigh</option></select></label>
      </div>
      <button class="btn primary" type="submit">Let it happen</button>
      <div id="fate-out"></div>
    </form>`;
  portrait(document.getElementById("portrait"), p, 5);
  const form = document.getElementById("fate");
  form.with.addEventListener("change", () => {
    form.closeness.disabled = !form.with.value;
    if (!form.with.value) form.closeness.value = "0";
  });
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const text = form.text.value.trim();
    if (text.length < 3) return;
    form.dataset.busy = "1";
    const btn = form.querySelector("button");
    btn.disabled = true;
    const out = document.getElementById("fate-out");
    out.innerHTML = `<p class="muted">Fate is unfolding. With a real model this takes a little while.</p>`;
    try {
      const targets = [p.id, ...(form.with.value ? [Number(form.with.value)] : [])];
      const res = await api("/api/fate", { targets, text, nudges: { money: form.money.value, closeness: form.closeness.value, mood: form.mood.value } });
      const nameOf = (id) => w.people.find((x) => x.id === id)?.name.split(" ")[0] ?? "?";
      out.innerHTML = `<div class="fate-result"><p>${esc(res.result.outcome)}</p>
        ${res.result.reactions.map((r) => `<p><b>${esc(nameOf(r.id))}</b> <span class="stance ${r.stance}">${esc(STANCE_LABEL[r.stance])}</span> ${esc(r.action)}<br><span class="inner">“${esc(r.inner)}”</span></p>`).join("")}</div>`;
      form.text.value = "";
    } catch (e) {
      out.innerHTML = `<p class="down">${esc(e.message)}</p>`;
    }
    btn.disabled = false;
    delete form.dataset.busy;
  });
}

view.addEventListener("click", (ev) => {
  const id = ev.target.dataset?.pick;
  if (!id) return;
  picked = { person: Number(id) };
  if (townView) townView.selected = Number(id);
  renderPanel();
});

// ---------------------------------------------------------------------------
// People

async function people() {
  const list = await api("/api/people");
  view.innerHTML = `<h1>People</h1>
    <p class="muted" style="margin-top:6px">${list.length} residents. Click anyone to see their mind.</p>
    <table class="table" style="margin-top:20px">
      <thead><tr><th>Name</th><th>Age</th><th>Work</th><th>Partner</th><th>Mood</th><th>Wallet</th><th>Now</th></tr></thead>
      <tbody>${list.map((p) => `<tr>
        <td class="name">${personLink(p)}</td>
        <td>${p.age}</td>
        <td>${esc(p.occupation || (p.stage === "adult" ? "—" : p.stage))}</td>
        <td>${p.partner ? `${personLink(p.partner)} <span class="faint">${p.partner.status === "married" ? "married" : "dating"}</span>` : `<span class="faint">—</span>`}</td>
        <td>${esc(p.mood)}</td>
        <td class="mono">${cents(p.wallet)}</td>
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
  const STATUS = { hidden: "still hidden", confessed: "confessed", discovered: "found out", over: "buried" };
  const secretText = (x) => x.kind === "affair"
    ? `${esc(x.holder.name)} is seeing ${esc(x.other.name)} behind ${esc(x.victim?.name ?? "someone")}'s back`
    : `${esc(x.holder.name)} lied to ${esc(x.other.name)}: ${esc(x.about)}`;
  view.innerHTML = `
    <div class="person-head">
      <canvas id="portrait" class="portrait big"></canvas>
      <div style="flex:1">
        <h1>${esc(p.name)}</h1>
        <div class="meta">${p.age}, ${esc(p.gender)}${p.occupation ? `, ${esc(p.occupation)}` : ""} · generation ${p.generation} · feeling ${esc(p.mood)} · ${esc(p.activity)}</div>
      </div>
      <div class="goal"><span class="faint">Goal</span><br>${esc(p.goal)}</div>
    </div>
    ${p.thought ? `<p class="thought-box">Private thought: “${esc(p.thought)}”</p>` : ""}
    <div class="cols">
      <div>
        <h2>About</h2>
        <p>${esc(p.backstory)}</p>
        <dl class="kv" style="margin-top:14px">
          <dt>Values</dt><dd>${esc(p.values)}</dd>
          <dt>Fears</dt><dd>${esc(p.fears)}</dd>
          <dt>Wallet</dt><dd>${cents(p.wallet)} <span class="faint">real</span></dd>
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
    ${p.secrets.length ? `<h2>Secrets</h2><p class="faint" style="margin-top:-6px">Only you can see these.</p>
      <ul class="memories">${p.secrets.map((x) => `<li><time>${esc(x.time)}</time><span>${secretText(x)} <span class="faint">· ${STATUS[x.status]}</span></span></li>`).join("")}</ul>` : ""}
    ${p.fates.length ? `<h2>Fate</h2><ul class="memories">${p.fates.map((f) => `<li><time>${esc(f.time)}</time><span>${esc(f.text)}${f.reaction ? ` <span class="stance ${f.reaction.stance}">${esc(STANCE_LABEL[f.reaction.stance])}</span> ${esc(f.reaction.action)}` : f.status === "failed" ? ` <span class="faint">· did not happen</span>` : ""}</span></li>`).join("")}</ul>` : ""}
    <h2>Memories and lessons</h2>
    <ul class="memories">${p.memories.map((m) => `<li class="${m.kind}"><time>${esc(m.time)}</time><span>${m.kind !== "observation" ? `<b>${m.kind === "lesson" ? "Learned" : "Realised"}:</b> ` : ""}${esc(m.content)}</span></li>`).join("") || `<li class="muted">No memories yet.</li>`}</ul>
    <h2>Life so far</h2>
    <ul class="feed">${p.events.map((e) => eventRow({ ...e, actorNames: [] })).join("") || `<li class="empty">Nothing yet.</li>`}</ul>`;
  portrait(document.getElementById("portrait"), p, 5);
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

// ---------------------------------------------------------------------------
// Money: real dollars, from real sales only

const cents = (c) => `$${(Number(c) / 100).toFixed(2)}`;
const SOURCE_LABEL = { guide: "Guides", chronicle: "Town chronicle", wallpaper: "Wallpapers", commission: "Commissions", support: "Gifts to the town" };
const LEDGER_LABEL = { guide: "Guide sale", chronicle: "Chronicle sale", wallpaper: "Wallpaper sale", commission: "Commission paid", support: "Gift to the town", pay: "Pay", release: "Commission delivered", refund: "Refund", spending: "Spending", rent: "Rent", dividend: "Dividend", gift: "Gift", fate: "Fate", withdrawal: "Withdrawal" };

async function moneyPage() {
  const m = await api("/api/money");
  const s = m.summary;
  const options = [
    `<option value="town">Town treasury · ${cents(s.treasury)}</option>`,
    `<option value="everyone">Everyone, in proportion · ${cents(s.inTown)}</option>`,
    ...m.wallets.filter((w) => w.cents > 0).map((w) => `<option value="agent:${w.id}">${esc(w.name)} · ${cents(w.cents)}</option>`),
  ].join("");
  const stripeLine = !m.stripe.configured
    ? `<div class="notice warn">Stripe is not connected, so nothing can be sold and no money can come in. Start the server with <span class="mono">STRIPE_SECRET_KEY</span> and <span class="mono">PUBLIC_URL</span> (see README). Until then no new money comes in.</div>`
    : m.stripe.error ? `<div class="notice warn">Stripe balance unavailable: ${esc(m.stripe.error)}</div>`
    : `<div class="notice">Stripe${m.stripe.testMode ? " (<b>test mode</b>, not real money)" : ""}: ${cents(m.stripe.balance.available)} available to pay out, ${cents(m.stripe.balance.pending)} pending.</div>`;
  view.innerHTML = `<h1>Money</h1>
    <p class="muted" style="margin-top:6px">Every cent here is real US dollars that real customers paid through Stripe, after Stripe's fees. Nothing creates money: it only moves between wallets until you take it out.</p>
    <div class="stats" style="grid-template-columns:repeat(4,1fr);margin:24px 0">
      <div class="stat"><b>${cents(s.earned)}</b><span>earned, after fees</span></div>
      <div class="stat"><b>${cents(s.inTown)}</b><span>in town now</span></div>
      <div class="stat"><b>${cents(s.treasury)}</b><span>town treasury</span></div>
      <div class="stat"><b>${cents(s.withdrawn)}</b><span>taken out by you</span></div>
    </div>
    ${stripeLine}
    <div class="cols"><div>
      <h2>Where it comes from</h2>
      ${m.sources.length ? `<table class="table"><thead><tr><th>Source</th><th>Sales</th><th>Paid</th><th>After fees</th></tr></thead><tbody>${m.sources.map((x) => `<tr><td>${esc(SOURCE_LABEL[x.source] ?? x.source)}</td><td class="mono">${x.sales}</td><td class="mono">${cents(x.cents)}</td><td class="mono">${cents(x.net)}</td></tr>`).join("")}</tbody></table>`
        : `<p class="muted">No sales yet. Income can come from guides, the town chronicle, pixel-art wallpapers, paid commissions and gifts.</p>`}
      ${m.offers.length ? `<p class="muted" style="margin-top:10px">Standing offers: ${m.offers.map((o) => `<a href="${esc(o.url)}" target="_blank">${o.key === "commission" ? "commission link" : "gift link"}</a>`).join(" · ")}</p>` : ""}
      <h2>Take money out</h2>
      <form id="withdraw" class="settings">
        <div class="field"><label>From</label><select name="from">${options}</select></div>
        <div class="field"><label>Amount<small>US dollars</small></label><div><input type="number" name="dollars" min="0.01" step="0.01" placeholder="10.00"> <label class="radio" style="display:inline"><input type="checkbox" name="all"> all of it</label></div></div>
        <div class="field"><label>Send to my bank<small>Asks Stripe to pay this amount out to the bank account in your Stripe dashboard.</small></label><div><label class="radio"><input type="checkbox" name="payout" ${m.stripe.configured ? "" : "disabled"}> Stripe payout</label></div></div>
        <div class="field"><span></span><div><button class="btn primary" type="submit">Withdraw</button> <span id="wd-msg" class="muted"></span></div></div>
      </form>
      <p class="faint" style="font-size:13px">Without a payout, the money is simply marked as yours; Stripe still pays your balance to your bank on its normal schedule. Residents notice when money disappears.</p>
      ${m.payouts.length ? `<h2>Your withdrawals</h2><ul class="now">${m.payouts.map((p) => `<li><span class="mono">${esc(new Date(p.at).toISOString().slice(0, 16).replace("T", " "))}</span><span>${cents(p.cents)} from ${esc(p.source)} · ${esc(p.status)}${p.error ? ` <span class="down" title="${esc(p.error)}">· ${esc(p.error.slice(0, 80))}</span>` : ""}</span></li>`).join("")}</ul>` : ""}
    </div><div>
      <h2>Wallets</h2>
      <table class="table"><thead><tr><th>Resident</th><th>Work</th><th>Wallet</th></tr></thead><tbody>
        ${m.wallets.map((w) => `<tr><td class="name"><a href="#/person/${w.id}">${esc(w.name)}</a> <span class="faint">${w.age}</span></td><td class="muted">${esc(w.occupation || "—")}</td><td class="mono">${cents(w.cents)}</td></tr>`).join("")}
      </tbody></table>
    </div></div>
    <h2>Ledger</h2>
    ${m.entries.length ? `<table class="table"><thead><tr><th>When</th><th>What</th><th>From</th><th>To</th><th>Amount</th></tr></thead><tbody>${m.entries.map((e) => `<tr><td class="mono faint">${esc(e.time)}</td><td>${esc(LEDGER_LABEL[e.kind] ?? e.kind)}<div class="faint" style="font-size:13px">${esc(e.memo)}</div></td><td>${esc(e.from)}</td><td>${esc(e.to)}</td><td class="mono">${cents(e.cents)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">Nothing has moved yet.</p>`}`;
  document.getElementById("withdraw").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const msg = document.getElementById("wd-msg");
    const body = { from: f.get("from"), dollars: Number(f.get("dollars")), all: f.get("all") === "on", payout: f.get("payout") === "on" };
    if (body.payout && !confirm(`Ask Stripe to send ${body.all ? "all of it" : `$${body.dollars.toFixed(2)}`} to your bank?`)) return;
    msg.textContent = "Working…";
    try {
      const r = await api("/api/money/withdraw", body);
      msg.textContent = `Withdrew ${cents(r.taken)}.`;
      setTimeout(moneyPage, 900);
    } catch (e) {
      msg.textContent = e.message;
    }
  });
}

// ---------------------------------------------------------------------------
// Marketing

const POST_KIND = { launch: "New on sale", reminder: "Reminder", commission: "Commissions", chronicle: "Chronicle" };
const POST_STATUS = { sent: "Posted", partial: "Partly posted", failed: "Failed", draft: "Draft, not posted" };
const CHANNEL = { bluesky: "Bluesky", mastodon: "Mastodon", telegram: "Telegram" };

async function marketingPage() {
  const m = await api("/api/marketing");
  const wait = m.nextAllowed - Date.now();
  const nextLine = !m.publicUrl ? "Waiting for PUBLIC_URL: posts need a public store to link to."
    : !m.next ? "Nothing to post about yet. Posts start once something is on sale."
    : `${m.enabled ? (wait > 0 ? `Next post in about ${Math.ceil(wait / 3600000)} h` : "Next post soon") : "Automatic posting is off"}: ${esc(POST_KIND[m.next.kind])} · ${esc(m.next.title)}`;
  const totalVisits = m.visits.reduce((s, v) => s + v.n, 0);
  view.innerHTML = `<h1>Marketing</h1>
    <p class="muted" style="margin-top:6px">A resident with a knack for sales posts about what the town makes, on your own accounts: every new product once, commissions every few days, and older products now and then. At most ${m.postsPerDay} posts a day. Posts are honest, say they were made by AI, never tag anyone, and never invent reviews or deadlines.</p>
    ${m.channels.length
      ? `<div class="notice">Posting to ${m.channels.map((c) => `<b>${esc(CHANNEL[c] ?? c)}</b>`).join(", ")}.</div>`
      : `<div class="notice warn">No accounts connected, so posts are saved here as drafts you can copy. Connect Bluesky, Mastodon or a Telegram channel with environment variables (see README).</div>`}
    <div class="stats" style="grid-template-columns:repeat(3,1fr);margin:24px 0">
      <div class="stat"><b>${m.posts.filter((p) => p.status === "sent" || p.status === "partial").length}</b><span>posts</span></div>
      <div class="stat"><b>${m.posts.reduce((s, p) => s + p.clicks, 0)}</b><span>visits from posts</span></div>
      <div class="stat"><b>${totalVisits}</b><span>store visits, 30 days</span></div>
    </div>
    <p>${nextLine} ${m.publicUrl && m.next ? `<button class="btn small" id="post-now">Post now</button> <span id="post-msg" class="muted"></span>` : ""}</p>
    <div class="cols"><div>
      <h2>Posts</h2>
      ${m.posts.length ? m.posts.map((p) => `<div class="post">
        <div class="faint" style="font-size:13px">${esc(p.time)} · ${esc(POST_KIND[p.kind] ?? p.kind)}${p.product ? ` · ${esc(p.product)}` : ""} · by ${p.author ? personLink(p.author) : "—"} · ${esc(POST_STATUS[p.status] ?? p.status)} · ${p.clicks} visits</div>
        <p style="margin:6px 0">${esc(p.text)}</p>
        ${p.status === "draft" ? `<p class="mono faint" style="font-size:12px">${esc(p.link)}</p>` : ""}
        ${p.results.map((r) => r.ok ? `<a href="${esc(r.url ?? "#")}" target="_blank">${esc(CHANNEL[r.channel] ?? r.channel)}</a>` : `<span class="down">${esc(CHANNEL[r.channel] ?? r.channel)}: ${esc(r.error)}</span>`).join(" · ")}
      </div>`).join("") : `<p class="muted">No posts yet.</p>`}
    </div><div>
      <h2>Where visitors come from</h2>
      ${m.visits.length ? `<table class="table"><thead><tr><th>Source</th><th>Visits</th></tr></thead><tbody>${m.visits.map((v) => `<tr><td>${esc(CHANNEL[v.ref] ?? v.ref)}</td><td class="mono">${v.n}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">No visits yet.</p>`}
      ${m.publicUrl ? `<h2>Found by search engines</h2><p class="muted">The store has a <a href="/sitemap.xml" target="_blank">sitemap</a>, a <a href="/feed.xml" target="_blank">feed</a>, link previews and product data for Google. Submit <span class="mono">${esc(m.publicUrl)}/sitemap.xml</span> in Google Search Console to be indexed sooner.</p>` : ""}
    </div></div>`;
  document.getElementById("post-now")?.addEventListener("click", async (ev) => {
    ev.target.disabled = true;
    document.getElementById("post-msg").textContent = "Writing…";
    try { await api("/api/marketing/post", {}); marketingPage(); } catch (e) { document.getElementById("post-msg").textContent = e.message; ev.target.disabled = false; }
  });
}

const FORMAT = { guide: "Guide", chronicle: "Chronicle", wallpaper: "Wallpaper" };
const COMMISSION = { queued: "In line", writing: "Being written", done: "Delivered", refunded: "Turned down, refunded", failed: "Needs you" };
const STAGE = { drafting: "Writing", designing: "Cover design", listing: "Listing", review: "In review", ready: "Approved", published: "On sale", shelved: "Shelved" };
const money = (n) => `$${Number(n).toFixed(2)}`;

async function studio() {
  const s = await api("/api/studio");
  const inWork = s.products.filter((p) => ["drafting", "designing", "listing", "review"].includes(p.stage));
  const done = s.products.filter((p) => !inWork.includes(p));
  const row = (p) => `<tr>
    <td class="name"><a href="#/product/${p.id}">${esc(p.title)}</a><div class="faint" style="font-size:13px">${esc(FORMAT[p.format] ?? p.format)} · ${esc(p.kind)}</div></td>
    <td>${esc(STAGE[p.stage] ?? p.stage)}${p.revisions ? ` <span class="faint">· rev ${p.revisions}</span>` : ""}${p.error ? ` <span class="down" title="${esc(p.error)}">· error</span>` : ""}</td>
    <td>${Object.values(p.team).filter(Boolean).map(personLink).join(", ")}</td>
    <td class="mono">$${p.price}</td><td class="mono">${p.sales}</td><td class="mono">${money(p.revenue)}</td>
  </tr>`;
  const table = (list) => `<table class="table"><thead><tr><th>Product</th><th>Stage</th><th>Team</th><th>Price</th><th>Sold</th><th>Revenue</th></tr></thead><tbody>${list.map(row).join("")}</tbody></table>`;
  view.innerHTML = `<h1>Studio</h1>
    <p class="muted" style="margin-top:6px">Residents make guides, write the town's chronicle every ten days, paint pixel-art wallpapers of the town, and take paid commissions. 70% of every sale (after Stripe's fees) goes to the people who made it, 30% to the town treasury. See <a href="#/money">Money</a>.</p>
    <div class="stats" style="grid-template-columns:repeat(4,1fr);margin:24px 0">
      <div class="stat"><b>${money(s.totals.revenueCents / 100)}</b><span>real revenue (${money(s.totals.netCents / 100)} after fees)</span></div>
      <div class="stat"><b>${s.totals.sales}</b><span>sales</span></div>
      <div class="stat"><b>${s.products.filter((p) => p.stage === "published").length}</b><span>on sale</span></div>
      <div class="stat"><b>${inWork.length}</b><span>in the works</span></div>
    </div>
    ${s.canSell ? `<div class="notice">Selling through Stripe${s.stripeTestMode ? " in <b>test mode</b>" : ""}. Public store: <a href="/store" target="_blank">${esc(s.publicUrl)}/store</a></div>`
      : `<div class="notice warn">Not selling yet. Products are made and reviewed, then wait as "Approved". To sell them, start the server with <span class="mono">STRIPE_SECRET_KEY</span> and <span class="mono">PUBLIC_URL</span> (see README).</div>`}
    ${s.offers.length ? `<p class="muted">Also on offer: <a href="/store/commission" target="_blank">commissions</a> ($${s.offers.find((o) => o.key === "commission")?.price ?? 9}) and <a href="/store/support" target="_blank">gifts to the town</a> (pay what you want).</p>` : ""}
    <h2>In the works</h2>${inWork.length ? table(inWork) : `<p class="muted">${s.products.filter((p) => p.stage === "ready" && p.format === "guide").length >= 3 ? "Paused: three approved guides are waiting to go on sale, so the studio saves your usage until they do." : "Nothing right now. The studio works 9:00 to 17:00, town time."}</p>`}
    <h2>Catalogue</h2>${done.length ? table(done) : `<p class="muted">No finished products yet.</p>`}
    <h2>Commissions</h2>${s.commissions.length ? `<table class="table"><thead><tr><th>Request</th><th>Writer</th><th>Status</th><th>Paid</th></tr></thead><tbody>${s.commissions.map((c) => `<tr>
      <td>${c.title ? `<a href="/api/commission/pdf?id=${c.id}" target="_blank">${esc(c.title)}</a>` : ""}<div class="faint" style="font-size:13px">“${esc(c.request.slice(0, 140))}”</div></td>
      <td>${c.writer ? personLink(c.writer) : `<span class="faint">—</span>`}</td>
      <td>${esc(COMMISSION[c.status] ?? c.status)}${c.reason ? `<div class="faint" style="font-size:13px">${esc(c.reason)}</div>` : ""}</td>
      <td class="mono">${money(c.amount)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">No commissions yet.</p>`}`;
}

async function product(id) {
  const p = await api(`/api/product?id=${id}`);
  const title = p.listing?.title ?? p.idea.title;
  view.innerHTML = `<div class="person-head"><div><h1>${esc(title)}</h1>
      <div class="meta">${esc(STAGE[p.stage] ?? p.stage)} · ${esc(p.idea.kind)} for ${esc(p.idea.audience)} · started ${esc(p.created)}${p.words ? ` · ${p.words} words` : ""}</div></div>
      <div class="goal">${p.link_url ? `<a class="btn primary" href="/store/${esc(p.slug)}" target="_blank">Store page</a>` : ""}
      ${p.stage === "ready" ? `<button class="btn" id="publish">Publish now</button>` : ""}
      ${p.content || p.art ? `<a class="btn" href="/api/product/pdf?id=${p.id}" target="_blank">${p.format === "wallpaper" ? "PNG" : "PDF"}</a>` : ""}</div></div>
    ${p.error ? `<div class="notice warn">${esc(p.error)}</div>` : ""}
    <div class="cols"><div>
      <h2>Team</h2><dl class="kv">${Object.entries(p.team).map(([role, m]) => `<dt>${esc(role)}</dt><dd>${personLink(m)}</dd>`).join("")}</dl>
      <h2>The idea</h2><p>${esc(p.idea.problem)}</p><p class="muted">“${esc(p.idea.pitch)}”</p>
      ${p.idea.outline?.length ? `<h2>Outline</h2><ol>${p.idea.outline.map((s) => `<li>${esc(s.heading)}</li>`).join("")}</ol>` : ""}
      ${p.art ? `<h2>The picture</h2><img src="/api/product/pdf?id=${p.id}" alt="" style="width:100%;image-rendering:pixelated;border:1px solid var(--line);border-radius:4px">` : ""}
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
      <div class="field"><label>Newcomers<small>Adults move to town about every 8 days while there is room.</small></label><div>
        <label class="radio"><input type="radio" name="immigration" value="on" ${st.immigration ? "checked" : ""}> Welcome</label>
        <label class="radio"><input type="radio" name="immigration" value="off" ${st.immigration ? "" : "checked"}> Closed</label>
        <div style="margin-top:8px">Up to <input type="number" name="maxPopulation" value="${st.maxPopulation}" min="10" max="120" style="width:80px"> residents · <button class="btn small" type="button" id="newcomer">Bring someone now</button> <span id="nc-msg" class="muted"></span></div></div></div>
      <div class="field"><label>Marketing<small>A resident posts about products on your connected accounts.</small></label><div>
        <label class="radio"><input type="radio" name="marketingEnabled" value="on" ${st.marketingEnabled ? "checked" : ""}> On</label>
        <label class="radio"><input type="radio" name="marketingEnabled" value="off" ${st.marketingEnabled ? "" : "checked"}> Off</label>
        <div style="margin-top:8px">At most <input type="number" name="postsPerDay" value="${st.postsPerDay}" min="1" max="12" style="width:70px"> posts a day</div></div></div>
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
  document.getElementById("newcomer").addEventListener("click", async (ev) => {
    ev.target.disabled = true;
    const msg = document.getElementById("nc-msg");
    msg.textContent = "Someone is on the way…";
    try {
      const p = await api("/api/newcomer", {});
      msg.innerHTML = `${personLink(p)} moved in.`;
    } catch (e) {
      msg.textContent = e.message;
    }
    ev.target.disabled = false;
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
  [/^#?\/?$/, "world", world],
  [/^#\/town$/, "town", town],
  [/^#\/people$/, "people", people],
  [/^#\/person\/(\d+)$/, "people", (m) => person(m[1])],
  [/^#\/families$/, "families", families],
  [/^#\/studio$/, "studio", studio],
  [/^#\/product\/(\d+)$/, "studio", (m) => product(m[1])],
  [/^#\/money$/, "money", moneyPage],
  [/^#\/marketing$/, "marketing", marketingPage],
  [/^#\/settings$/, "settings", settings],
];
let current = "town";

async function route() {
  const hash = location.hash || "#/";
  for (const [re, nav, fn] of routes) {
    const m = hash.match(re);
    if (!m) continue;
    if (nav !== "world") stopWorld();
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
  if (current !== "town") return;
  const top = await api(`/api/feed?limit=1&types=${FILTERS[townFilter].join(",")}`).catch(() => []);
  const id = top[0]?.id ?? null;
  if (lastTop !== null && id !== lastTop && window.scrollY < 200) town();
  lastTop = id;
}, 4000);
