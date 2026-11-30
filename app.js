"use strict";

/* LiBReS: swipe through the issues of one or more Linear views.
   Right adds a label, left removes it: the choice sets the final state,
   whatever the issue had before. No server: Linear's API accepts calls from
   the browser with a personal API key, kept in this browser's localStorage. */

const API = "https://api.linear.app/graphql";
const SWIPE_AT = 120; // px past which a released drag counts as a choice

// ------------------------------------------------ pure helpers (check.js)

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// A view URL ends with its 12-character slug; a raw view UUID works too.
function viewId(input) {
  const s = String(input).trim();
  const uuid = s.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  if (uuid) return uuid[0];
  if (!/\/view\//.test(s)) return null;
  const slug = s.replace(/[?#].*$/, "").replace(/\/+$/, "").match(/-([0-9a-z]{12})$/i);
  return slug ? slug[1] : null;
}

// Urgent first, no priority last; newest first within a priority.
function sortIssues(list) {
  const rank = (p) => p || 5;
  return list.sort((a, b) => rank(a.priority) - rank(b.priority) || b.createdAt.localeCompare(a.createdAt));
}

// Linear IssueFilter for the in-page filter. prio maps a priority (0 = none,
// 1 = urgent … 4 = low) to false (skip), null (any age) or a max age in days.
function buildFilter(f) {
  const rules = Object.entries(f.prio).filter(([, d]) => d !== false).map(([p, d]) => (d
    ? { and: [{ priority: { eq: +p } }, { createdAt: { gt: `-P${d}D` } }] }
    : { priority: { eq: +p } }));
  return { team: { key: { in: f.teams } }, state: { type: { in: f.states } }, or: rules };
}

// Issues in the same teams and status that already carry the label.
function labeledFilter(f, label) {
  return { team: { key: { in: f.teams } }, state: { type: { in: f.states } }, labels: { name: { eqIgnoreCase: label } } };
}

// A team's own label wins over a workspace label with the same name.
function pickLabel(labels, teamId) {
  const usable = labels.filter((l) => !l.isGroup);
  return usable.find((l) => l.team && l.team.id === teamId) || usable.find((l) => !l.team) || null;
}

function inline(text) {
  // text is already escaped. Code spans first, then links and emphasis.
  return text.split(/(`[^`]+`)/g).map((seg) => {
    if (/^`[^`]+`$/.test(seg)) return `<code>${seg.slice(1, -1)}</code>`;
    const keep = [];
    const hold = (html) => { keep.push(html); return `\u0000${keep.length - 1}\u0000`; };
    seg = seg.replace(/\\([\\`*_{}\[\]()#+.!|~-])/g, (_, ch) => hold(ch));
    seg = seg.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g,
      (_, alt, url) => hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">[image${alt ? ": " + alt : ""}]</a>`));
    seg = seg.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      (_, label, url) => hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`));
    seg = seg.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g,
      (_, pre, url) => pre + hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`));
    seg = seg.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    seg = seg.replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, "$1<em>$2</em>");
    seg = seg.replace(/~~(.+?)~~/g, "<del>$1</del>");
    return seg.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[+i]);
  }).join("");
}

// Small Markdown subset for issue descriptions. Every line is escaped first.
function markdown(src) {
  const lines = String(src || "").replace(/\r/g, "").split("\n");
  const out = [];
  let para = [];
  const lists = []; // stack of { tag, indent }
  const flushPara = () => { if (para.length) { out.push(`<p>${para.map((l) => inline(esc(l))).join("<br>")}</p>`); para = []; } };
  const closeLists = (toIndent = -1) => {
    while (lists.length && lists[lists.length - 1].indent > toIndent) out.push(`</li></${lists.pop().tag}>`);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flushPara(); closeLists();
      const code = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
      continue;
    }
    if (!line.trim()) { flushPara(); closeLists(); continue; }
    let m;
    if ((m = line.match(/^\s*(#{1,6})\s+(.*)$/))) {
      flushPara(); closeLists();
      const level = Math.min(5, m[1].length + 2);
      out.push(`<h${level}>${inline(esc(m[2]))}</h${level}>`);
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flushPara(); closeLists(); out.push("<hr>"); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushPara(); closeLists();
      const rows = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(lines[i]);
      i--;
      const cells = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(esc(c.trim())));
      const [head, ...rest] = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r));
      out.push("<table><thead><tr>" + cells(head).map((c) => `<th>${c}</th>`).join("") + "</tr></thead><tbody>" +
        rest.map((r) => "<tr>" + cells(r).map((c) => `<td>${c}</td>`).join("") + "</tr>").join("") + "</tbody></table>");
      continue;
    }
    if ((m = line.match(/^>\s?(.*)$/))) { flushPara(); closeLists(); out.push(`<blockquote>${inline(esc(m[1]))}</blockquote>`); continue; }
    if ((m = line.match(/^(\s*)([*+-]|\d+[.)])\s+(.*)$/))) {
      flushPara();
      const indent = m[1].replace(/\t/g, "  ").length;
      const tag = /\d/.test(m[2]) ? "ol" : "ul";
      const top = lists[lists.length - 1];
      if (!top || indent > top.indent) {
        out.push(`<${tag}><li>`);
        lists.push({ tag, indent });
      } else {
        closeLists(indent);
        const t = lists[lists.length - 1];
        if (t && t.indent === indent && t.tag === tag) out.push("</li><li>");
        else { if (t && t.indent === indent) out.push(`</li></${lists.pop().tag}>`); out.push(`<${tag}><li>`); lists.push({ tag, indent }); }
      }
      out.push(inline(esc(m[3])));
      continue;
    }
    if (lists.length && /^\s+\S/.test(line)) { out.push("<br>" + inline(esc(line.trim()))); continue; }
    closeLists();
    para.push(line);
  }
  flushPara(); closeLists();
  return out.join("");
}

if (typeof module !== "undefined") {
  module.exports = { esc, viewId, sortIssues, pickLabel, markdown, buildFilter, labeledFilter };
} else {
  boot();
}

// ------------------------------------------------------------------ app

function boot() {
  const $ = (id) => document.getElementById(id);
  const today = new Date().toLocaleDateString("sv"); // YYYY-MM-DD, local
  const cfg = {
    key: localStorage.getItem("libres.key") || "",
    views: JSON.parse(localStorage.getItem("libres.views") || "[]"),
    label: localStorage.getItem("libres.label") || "",
    filter: JSON.parse(localStorage.getItem("libres.filter") || "null") ||
      { teams: [], states: ["backlog"], prio: { 1: null, 2: null, 3: 30, 4: false, 0: false }, tail: true },
  };
  const PRIOS = [1, 2, 3, 4, 0];
  const STATES = { backlog: "Backlog", unstarted: "Todo", "backlog,unstarted": "Backlog and Todo", triage: "Triage" };
  let sourceCount = 0;
  let cards = [];     // issues in deck order, each with .labelId and .had
  let dec = {};       // issue id -> { want, order, sync: pending|ok|error, error, token }
  let current = null; // card on top
  let mode = "setup"; // setup | loading | swipe | summary
  let busy = false;   // swipe animation running
  let queue = Promise.resolve(); // Linear writes, one at a time, in order

  // ---------------------------------------------------------- Linear

  async function gql(query, variables = {}) {
    let res;
    try {
      res = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: cfg.key },
        body: JSON.stringify({ query, variables }),
      });
    } catch (e) {
      throw new Error(`Linear is not reachable (${e.message})`);
    }
    const body = await res.json().catch(() => ({}));
    if (body.errors && body.errors.length) {
      throw new Error(body.errors.map((e) => (e.extensions && e.extensions.userPresentableMessage) || e.message).join("; "));
    }
    if (!res.ok) throw new Error(`Linear answered HTTP ${res.status}`);
    return body.data;
  }

  const FIELDS = `nodes { id identifier title description priority priorityLabel createdAt url estimate dueDate
      state { name } team { id key } project { name } assignee { name } creator { name }
      labels { nodes { id name } } parent { identifier title } }
    pageInfo { hasNextPage endCursor }`;
  const Q_ISSUES = `query($filter: IssueFilter!, $after: String) { issues(first: 50, after: $after, filter: $filter) { ${FIELDS} } }`;
  const Q_VIEW = `query($id: String!, $after: String) { customView(id: $id) { name issues(first: 50, after: $after) { ${FIELDS} } } }`;
  const Q_TEAMS = `query($keys: [String!]) { teams(filter: { key: { in: $keys } }) { nodes { key } } }`;
  const Q_LABELS = `query($name: String!) { issueLabels(first: 100, filter: { name: { eqIgnoreCase: $name } }) {
    nodes { id isGroup team { id } } } }`;

  // All pages of a query. pick(data) returns the issues connection.
  async function fetchAll(query, vars, pick) {
    const list = [];
    let after = null;
    do {
      const conn = pick(await gql(query, { ...vars, after }));
      list.push(...conn.nodes);
      after = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
    } while (after);
    return list;
  }

  // Deck = in-page filter, then the views, then the issues that already have
  // the label. An issue shows up once, in the first source that has it.
  async function load() {
    const f = cfg.filter;
    const sources = [];
    if (f.teams.length) {
      const found = (await gql(Q_TEAMS, { keys: f.teams })).teams.nodes.map((t) => t.key);
      const missing = f.teams.filter((k) => !found.includes(k));
      if (missing.length) throw new Error(`No team with key ${missing.join(", ")} in this workspace.`);
      sources.push({ name: `${f.teams.join(", ")} · ${STATES[f.states.join(",")]}`,
        list: await fetchAll(Q_ISSUES, { filter: buildFilter(f) }, (d) => d.issues) });
    }
    for (const url of cfg.views) {
      let name = url;
      const list = await fetchAll(Q_VIEW, { id: viewId(url) }, (d) => {
        if (!d.customView) throw new Error(`View not found: ${url}`);
        name = d.customView.name;
        return d.customView.issues;
      });
      sources.push({ name, list });
    }
    if (f.teams.length && f.tail) {
      sources.push({ name: `Already has "${cfg.label}"`,
        list: await fetchAll(Q_ISSUES, { filter: labeledFilter(f, cfg.label) }, (d) => d.issues) });
    }
    const seen = new Set();
    cards = [];
    for (const src of sources) {
      for (const i of sortIssues(src.list)) {
        if (!seen.has(i.id)) { seen.add(i.id); cards.push({ ...i, view: src.name }); }
      }
    }
    sourceCount = sources.length;
    const labels = (await gql(Q_LABELS, { name: cfg.label })).issueLabels.nodes;
    const noLabel = new Set();
    for (const c of cards) {
      const l = pickLabel(labels, c.team.id);
      if (!l) { noLabel.add(c.team.key); continue; }
      c.labelId = l.id;
      c.had = c.labels.nodes.some((x) => x.id === l.id);
    }
    if (noLabel.size) {
      throw new Error(`There is no label "${cfg.label}" for team ${[...noLabel].join(", ")}. Create it in Linear, or choose another label.`);
    }
    return sources.filter((src) => src.list.length).map((src) => src.name);
  }

  // Each write sets the label to the wanted state. Writes run in order, so
  // quick changes of mind end with the last choice on Linear.
  function enqueue(c, want, isUndo = false) {
    const token = {};
    if (!isUndo) Object.assign(dec[c.id], { sync: "pending", error: null, token });
    queue = queue.then(async () => {
      let error = null;
      try {
        const m = want ? "issueAddLabel" : "issueRemoveLabel";
        await gql(`mutation($id: String!, $label: String!) { ${m}(id: $id, labelId: $label) { success } }`,
          { id: c.id, label: c.labelId });
      } catch (e) {
        if (!/not on issue/i.test(e.message)) error = e.message; // removing an absent label is fine
      }
      if (isUndo) {
        if (error) toast(`${c.identifier}: undo not saved on Linear (${error})`, true, 6000);
        return;
      }
      const d = dec[c.id];
      if (!d || d.token !== token) return; // a later choice replaced this one
      d.sync = error ? "error" : "ok";
      d.error = error;
      if (error) toast(`${c.identifier}: not saved on Linear (${error})`, true, 6000);
      saveProgress();
      refresh();
    });
    refresh();
  }

  // Same-day progress survives a reload; next week starts fresh.
  function saveProgress() {
    const out = {};
    for (const [id, d] of Object.entries(dec)) out[id] = { want: d.want, order: d.order, ok: d.sync === "ok" };
    localStorage.setItem("libres.progress", JSON.stringify({ date: today, label: cfg.label, dec: out }));
  }

  function restoreProgress() {
    dec = {};
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("libres.progress") || "null"); } catch (_) { /* start fresh */ }
    if (!saved || saved.date !== today || saved.label !== cfg.label) return;
    for (const c of cards) {
      const s = saved.dec[c.id];
      if (!s) continue;
      dec[c.id] = { want: s.want, order: s.order, sync: "ok" };
      if (!s.ok) enqueue(c, s.want); // not confirmed before the reload: send again
    }
  }

  // ------------------------------------------------------------- helpers

  function fmtDate(iso) {
    return new Date(iso).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
  }

  function ago(iso) {
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
    if (days <= 0) return "today";
    if (days === 1) return "yesterday";
    if (days < 60) return `${days} days ago`;
    return `${Math.round(days / 30)} months ago`;
  }

  function toast(msg, isErr = false, ms = 3500) {
    const t = $("toast");
    t.textContent = msg;
    t.className = "toast" + (isErr ? " err" : "");
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, ms);
  }

  const isDecided = (c) => !!dec[c.id];
  const nextUndecided = (skip = null) => cards.find((c) => !isDecided(c) && c !== skip) || null;
  const pendingCount = () => Object.values(dec).filter((d) => d.sync === "pending").length;

  function lastDecided() {
    let best = null;
    for (const c of cards) if (dec[c.id] && (!best || dec[c.id].order > dec[best.id].order)) best = c;
    return best;
  }

  // --------------------------------------------------------------- screens

  function showSetup(error = "") {
    mode = "setup";
    current = null;
    $("deck").innerHTML = "";
    $("loading").hidden = true;
    $("controls").hidden = true;
    $("stats").hidden = true;
    $("settings").hidden = true;
    $("f-key").value = cfg.key;
    $("f-views").value = cfg.views.join("\n");
    $("f-teams").value = cfg.filter.teams.join(", ");
    $("f-state").value = cfg.filter.states.join(",");
    for (const p of PRIOS) {
      $(`p${p}`).checked = cfg.filter.prio[p] !== false;
      $(`d${p}`).value = cfg.filter.prio[p] || "";
    }
    $("f-tail").checked = cfg.filter.tail;
    $("f-label").value = cfg.label;
    $("forget").hidden = !cfg.key;
    $("setup-err").textContent = error;
    $("setup-err").hidden = !error;
    $("setup").hidden = false;
    $(cfg.key ? "f-teams" : "f-key").focus();
  }

  async function start() {
    mode = "loading";
    if (document.activeElement) document.activeElement.blur(); // a hidden field would swallow the arrow keys
    $("setup").hidden = true;
    $("deck").innerHTML = "";
    $("loading").hidden = false;
    let names;
    try {
      names = await load();
    } catch (e) {
      showSetup(e.message);
      return;
    }
    $("loading").hidden = true;
    $("settings").hidden = false;
    $("stats").hidden = false;
    $("subtitle").textContent = `${names.join(" + ")} · ${cards.length} issues · label "${cfg.label}"`;
    $("stat-add-wrap").title = `With "${cfg.label}"`;
    $("stat-remove-wrap").title = `Without "${cfg.label}"`;
    restoreProgress();
    render();
  }

  function cardHTML(c) {
    const meta = [`<span><span class="k">Status</span> ${esc(c.state.name)}</span>`];
    if (c.project) meta.push(`<span><span class="k">Project</span> ${esc(c.project.name)}</span>`);
    meta.push(`<span><span class="k">Assignee</span> ${esc(c.assignee ? c.assignee.name : "nobody")}</span>`);
    meta.push(`<span><span class="k">Created</span> ${ago(c.createdAt)} (${fmtDate(c.createdAt)})${c.creator ? " by " + esc(c.creator.name) : ""}</span>`);
    if (c.estimate != null) meta.push(`<span><span class="k">Estimate</span> ${esc(c.estimate)}</span>`);
    if (c.dueDate) meta.push(`<span><span class="k">Due</span> ${fmtDate(c.dueDate)}</span>`);
    if (c.parent) meta.push(`<span><span class="k">Parent</span> ${esc(c.parent.identifier)} · ${esc(c.parent.title)}</span>`);
    const labels = c.labels.nodes.map((l) => `<span class="chip${l.id === c.labelId ? " on" : ""}">${esc(l.name)}</span>`).join("");
    const prio = (c.priorityLabel || "No priority").toLowerCase().replace(/\s+/g, "-");
    return `
      <div class="stamp add">${esc(cfg.label)}</div>
      <div class="stamp remove">Out</div>
      <div class="card-head">
        <div class="card-top">
          <a class="ident" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.identifier)}</a>
          <span class="badge prio-${prio}">${esc(c.priorityLabel || "No priority")}</span>
          ${sourceCount > 1 ? `<span class="badge group">${esc(c.view)}</span>` : ""}
          ${c.had && c.view !== `Already has "${cfg.label}"` ? `<span class="badge has-label">Already has "${esc(cfg.label)}"</span>` : ""}
          <span class="pos">${cards.indexOf(c) + 1} of ${cards.length}</span>
        </div>
        <h1>${esc(c.title)}</h1>
        <div class="meta">${meta.join("")}</div>
        ${labels ? `<div class="labels">${labels}</div>` : ""}
      </div>
      <div class="card-body">
        ${c.description && c.description.trim() ? `<div class="md">${markdown(c.description)}</div>` : `<p class="empty">No description.</p>`}
      </div>`;
  }

  function render(first = null) {
    const deck = $("deck");
    deck.innerHTML = "";
    current = first && !isDecided(first) ? first : nextUndecided();
    updateStats();
    if (!cards.length) {
      mode = "summary";
      $("controls").hidden = true;
      deck.innerHTML = `<div class="state-msg">These views have no issues.</div>`;
      return;
    }
    if (!current) { renderSummary(); return; }
    mode = "swipe";
    setControls(true);
    const behind = nextUndecided(current);
    if (behind) {
      const b = document.createElement("article");
      b.className = "card behind";
      b.innerHTML = cardHTML(behind);
      deck.appendChild(b);
    }
    const el = document.createElement("article");
    el.className = "card";
    el.innerHTML = cardHTML(current);
    el.setAttribute("aria-label", `${current.identifier}: ${current.title}`);
    deck.appendChild(el);
    attachDrag(el);
    $("btn-open").href = current.url;
  }

  function setControls(swiping) {
    $("controls").hidden = false;
    $("btn-add").disabled = !swiping;
    $("btn-remove").disabled = !swiping;
    if (swiping) $("btn-open").removeAttribute("aria-disabled");
    else $("btn-open").setAttribute("aria-disabled", "true");
  }

  function updateStats() {
    const done = cards.filter(isDecided).length;
    const adds = cards.filter((c) => dec[c.id] && dec[c.id].want).length;
    $("stat-done").textContent = done;
    $("stat-total").textContent = cards.length;
    $("stat-add").textContent = adds;
    $("stat-remove").textContent = done - adds;
    $("bar").style.width = cards.length ? `${(100 * done) / cards.length}%` : "0";
    $("btn-undo").disabled = !lastDecided();
    const errors = cards.filter((c) => dec[c.id] && dec[c.id].sync === "error");
    const pending = pendingCount();
    const btn = $("sync");
    if (errors.length) {
      btn.className = "sync err";
      btn.disabled = false;
      btn.textContent = `${errors.length} not saved · Retry`;
      btn.title = errors.map((c) => `${c.identifier}: ${dec[c.id].error}`).join("\n");
    } else if (pending) {
      btn.className = "sync busy";
      btn.disabled = true;
      btn.textContent = `Saving to Linear… (${pending})`;
      btn.title = "";
    } else {
      btn.className = "sync ok";
      btn.disabled = true;
      btn.textContent = done ? "All saved on Linear" : "Nothing to save";
      btn.title = "";
    }
  }

  function refresh() {
    if (mode === "summary" && cards.length) renderSummary();
    else if (mode === "swipe") updateStats();
  }

  function renderSummary() {
    mode = "summary";
    current = null;
    updateStats();
    setControls(false);
    const old = $("deck").querySelector(".summary");
    const scrollTop = old ? old.scrollTop : 0;
    const row = (c) => {
      const d = dec[c.id];
      const dot = d.sync === "ok" ? `<span class="sync-dot ok" title="Saved on Linear">✓</span>`
        : d.sync === "error" ? `<span class="sync-dot err" title="Not saved">!</span>`
        : `<span class="sync-dot" title="Saving">…</span>`;
      return `<li>${dot}<span class="t"><a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.identifier)}</a>${esc(c.title)}
        ${d.sync === "error" ? `<span class="err">${esc(d.error)}</span>` : ""}</span>
        <button class="link-btn" type="button" data-flip="${esc(c.id)}">${d.want ? "Remove" : "Add"}</button></li>`;
    };
    const adds = cards.filter((c) => dec[c.id].want);
    const removes = cards.filter((c) => !dec[c.id].want);
    const list = (arr) => (arr.length ? `<ul>${arr.map(row).join("")}</ul>` : `<div class="none">None.</div>`);
    $("deck").innerHTML = `
      <section class="summary">
        <h2>Done: ${cards.length} issues refined</h2>
        <p class="lead">Your choices are already on Linear (✓ saved, … saving, ! not saved). You can still move an issue to the other column.</p>
        <div class="cols">
          <div class="panel add"><h3>With "${esc(cfg.label)}" (${adds.length})</h3>${list(adds)}</div>
          <div class="panel remove"><h3>Without "${esc(cfg.label)}" (${removes.length})</h3>${list(removes)}</div>
        </div>
      </section>`;
    $("deck").querySelector(".summary").scrollTop = scrollTop;
    $("deck").querySelectorAll("[data-flip]").forEach((b) => b.addEventListener("click", () => {
      const c = cards.find((x) => x.id === b.dataset.flip);
      dec[c.id].want = !dec[c.id].want;
      dec[c.id].order = Date.now();
      enqueue(c, dec[c.id].want);
      saveProgress();
    }));
  }

  // ------------------------------------------------------------- decisions

  function decide(want) {
    if (mode !== "swipe" || !current || busy) return;
    busy = true;
    const c = current;
    const el = $("deck").querySelector(".card:not(.behind)");
    if (el) {
      const dir = want ? 1 : -1;
      el.classList.add("animate");
      el.style.transform = `translateX(${dir * 140}%) rotate(${dir * 18}deg)`;
      el.style.opacity = "0";
      el.querySelector(want ? ".stamp.add" : ".stamp.remove").style.opacity = 1;
    }
    dec[c.id] = { want, order: Date.now() };
    enqueue(c, want);
    saveProgress();
    setTimeout(() => { busy = false; render(); }, el ? 260 : 0);
  }

  function undo() {
    if (busy || (mode !== "swipe" && mode !== "summary")) return;
    const c = lastDecided();
    if (!c) return;
    delete dec[c.id];
    render(c); // first, so the summary is gone before anything refreshes it
    enqueue(c, c.had, true); // back to the label state the issue had when loaded
    saveProgress();
    toast(`${c.identifier}: undone, label back as it was`);
  }

  function retry() {
    for (const c of cards) if (dec[c.id] && dec[c.id].sync === "error") enqueue(c, dec[c.id].want);
  }

  // ------------------------------------------------------------------ drag

  function attachDrag(el) {
    let startX = 0, startY = 0, dx = 0, drag = null, pid = null;
    const stampAdd = el.querySelector(".stamp.add");
    const stampRemove = el.querySelector(".stamp.remove");
    el.addEventListener("pointerdown", (e) => {
      if (busy || e.button !== 0 || e.target.closest("a, button")) return;
      startX = e.clientX; startY = e.clientY; dx = 0; drag = "maybe"; pid = e.pointerId;
      el.classList.remove("animate");
    });
    el.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== pid) return;
      const mx = e.clientX - startX, my = e.clientY - startY;
      if (drag === "maybe") {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        if (Math.abs(mx) <= Math.abs(my)) { drag = null; return; } // vertical: let the text scroll
        drag = "on";
        try { el.setPointerCapture(pid); } catch (_) { /* pointer already released */ }
        el.classList.add("dragging");
        window.getSelection()?.removeAllRanges();
      }
      dx = mx;
      el.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
      stampAdd.style.opacity = Math.max(0, Math.min(1, dx / SWIPE_AT));
      stampRemove.style.opacity = Math.max(0, Math.min(1, -dx / SWIPE_AT));
    });
    const end = (e) => {
      if (drag !== "on" || e.pointerId !== pid) { drag = null; return; }
      drag = null;
      el.classList.remove("dragging");
      if (Math.abs(dx) >= SWIPE_AT) { decide(dx > 0); return; }
      el.classList.add("animate");
      el.style.transform = "";
      stampAdd.style.opacity = 0;
      stampRemove.style.opacity = 0;
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }

  // ---------------------------------------------------------------- wiring

  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest("input, textarea")) return;
    if (e.key === "ArrowRight") { e.preventDefault(); decide(true); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); decide(false); }
    else if (e.key === "z" || e.key === "Z" || e.key === "Backspace") { e.preventDefault(); undo(); }
    else if ((e.key === "o" || e.key === "O") && current) window.open(current.url, "_blank", "noopener");
  });
  $("btn-add").addEventListener("click", () => decide(true));
  $("btn-remove").addEventListener("click", () => decide(false));
  $("btn-undo").addEventListener("click", undo);
  $("sync").addEventListener("click", retry);
  $("settings").addEventListener("click", () => showSetup());
  $("forget").addEventListener("click", () => {
    localStorage.removeItem("libres.key");
    cfg.key = "";
    $("f-key").value = "";
    $("forget").hidden = true;
    toast("Key removed from this browser");
  });
  $("setup").addEventListener("submit", async (e) => {
    e.preventDefault();
    const key = $("f-key").value.trim();
    const views = $("f-views").value.split("\n").map((s) => s.trim()).filter(Boolean);
    const label = $("f-label").value.trim();
    const filter = {
      teams: [...new Set($("f-teams").value.toUpperCase().split(/[\s,]+/).filter(Boolean))],
      states: $("f-state").value.split(","),
      prio: Object.fromEntries(PRIOS.map((p) => [p, $(`p${p}`).checked ? (parseInt($(`d${p}`).value, 10) || null) : false])),
      tail: $("f-tail").checked,
    };
    const bad = views.find((v) => !viewId(v));
    if (bad) { showSetupError(`This is not a Linear view URL: ${bad}`); return; }
    if (!filter.teams.length && !views.length) { showSetupError("Add at least one team, or a Linear view."); return; }
    if (filter.teams.length && PRIOS.every((p) => filter.prio[p] === false)) { showSetupError("Pick at least one priority."); return; }
    const btn = $("start");
    btn.disabled = true;
    btn.textContent = "Checking…";
    Object.assign(cfg, { key, views, label, filter });
    try {
      const me = (await gql("{ viewer { name } }")).viewer.name;
      localStorage.setItem("libres.key", key);
      localStorage.setItem("libres.views", JSON.stringify(views));
      localStorage.setItem("libres.label", label);
      localStorage.setItem("libres.filter", JSON.stringify(filter));
      toast(`Connected to Linear as ${me}`);
      await start();
    } catch (ex) {
      showSetupError(ex.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Start";
    }
  });
  function showSetupError(msg) {
    $("setup-err").textContent = msg;
    $("setup-err").hidden = false;
  }
  window.addEventListener("beforeunload", (e) => { if (pendingCount()) e.preventDefault(); });

  if (cfg.key && cfg.label && (cfg.filter.teams.length || cfg.views.length)) start();
  else showSetup();
}
