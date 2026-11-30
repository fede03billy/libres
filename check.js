// node check.js — fails if URL parsing, ordering, label choice or HTML escaping breaks.
const assert = require("node:assert");
const { viewId, sortIssues, pickLabel, markdown, buildFilter, labeledFilter } = require("./app.js");

assert.equal(viewId("https://linear.app/acme/view/backlog-high-fc7cd3cf8400"), "fc7cd3cf8400");
assert.equal(viewId(" https://linear.app/acme/view/backlog-high-fc7cd3cf8400/?x=1 "), "fc7cd3cf8400");
assert.equal(viewId("63a2e687-79c3-4221-84c3-742aeb12e74b"), "63a2e687-79c3-4221-84c3-742aeb12e74b");
assert.equal(viewId("https://linear.app/acme/team/ENG/active"), null);
assert.equal(viewId("https://linear.app/acme/project/site-fc7cd3cf8400"), null);

const order = sortIssues([
  { id: "none", priority: 0, createdAt: "2026-01-03" },
  { id: "low", priority: 4, createdAt: "2026-01-01" },
  { id: "urgent", priority: 1, createdAt: "2026-01-01" },
  { id: "high-old", priority: 2, createdAt: "2026-01-01" },
  { id: "high-new", priority: 2, createdAt: "2026-01-02" },
]).map((i) => i.id);
assert.deepEqual(order, ["urgent", "high-new", "high-old", "low", "none"]);

const labels = [
  { id: "group", isGroup: true, team: null },
  { id: "workspace", isGroup: false, team: null },
  { id: "eng", isGroup: false, team: { id: "T-ENG" } },
];
assert.equal(pickLabel(labels, "T-ENG").id, "eng");
assert.equal(pickLabel(labels, "T-OPS").id, "workspace");
assert.equal(pickLabel(labels.slice(2), "T-OPS"), null);

const html = markdown('<img src=x onerror=alert(1)>\n[a](javascript:alert(1)) [b](https://x.io/"onmouseover=alert(1))\n`<b>`');
assert(!/<img|<b>|href="javascript|"onmouseover/.test(html), html);
assert(/<a href="https:\/\/x\.io\/&quot;onmouseover/.test(html), html);
assert.equal(markdown("- a\n  - b\n- c"), "<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>");

const f = { teams: ["ENG"], states: ["backlog"], prio: { 1: null, 2: null, 3: 30, 4: false, 0: false }, tail: true };
assert.deepEqual(buildFilter(f), {
  team: { key: { in: ["ENG"] } },
  state: { type: { in: ["backlog"] } },
  or: [
    { priority: { eq: 1 } },
    { priority: { eq: 2 } },
    { and: [{ priority: { eq: 3 } }, { createdAt: { gt: "-P30D" } }] },
  ],
});
assert.deepEqual(labeledFilter(f, "next cycle").labels, { name: { eqIgnoreCase: "next cycle" } });

console.log("ok");
