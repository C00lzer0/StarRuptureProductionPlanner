const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { join } = require("node:path");

const source = readFileSync(join(__dirname, "..", "static", "app.js"), "utf8").split("// ---------- wiring ----------")[0];

function planner() {
  const handlers = {}, windowHandlers = {}, node = { dataset: { item: "1" }, setAttribute(name, value) { this[name] = value; } };
  const svg = {
    getBoundingClientRect: () => ({ width: 400, height: 300 }),
    querySelector: (s) => s.startsWith(".node[data-item=") ? node : null,
    querySelectorAll: () => [],
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener: (name, fn) => { handlers[name] = fn; },
  };
  const saved = { value: "1" };
  const controls = { "#p-svg": svg, "#p-saved": saved, "#p-center": {}, "#p-grid-style": {}, "#p-grid-snap": {}, "#p-edge-style": {}, "#p-blueprint-version": {}, "#p-layout": {} };
  const document = { querySelector: (s) => controls[s] ?? null };
  const confirmation = { accepted: true, calls: 0 };
  const p = runInNewContext(`${source}
    renderPlanner = () => {};
    ({ db, plan, pv, chosenBlueprint, calculate, planData, loadPlan, pFit, gridSvg, renderGraph, pEdgeGeom, pInit })`,
  { document, window: { addEventListener: (name, fn) => { windowHandlers[name] = fn; } }, confirm: () => { confirmation.calls++; return confirmation.accepted; }, ResizeObserver: class { observe() {} }, i18next: { t: (key) => key }, LANGUAGES: [] });
  return { ...p, svg, node, handlers, windowHandlers, controls, confirmation };
}

test("transport editor saves circular layouts and can switch back to side counts", async () => {
  const editButton = { dataset: { edit: "1" } }, category = { value: "transport" };
  const layout = { value: "circle" }, sides = { hidden: true }, writes = [], dialog = {};
  const rows = { querySelectorAll: (selector) => selector === "[data-edit]" ? [editButton] : [] };
  const host = { querySelector: () => null };
  const controls = { "#tab-buildings": host, "#buildings-rows": rows, "#add-buildings": {},
    "#dlg-form select[name=category]": category, "#dlg-form select[name=port-layout]": layout, "#b-port-sides": sides };
  const p = runInNewContext(`${source}
    auth.user = { is_admin: true };
    openDialog = (title, html, save) => Object.assign(dialog, { html, save });
    api = async (method, path, body) => writes.push({ method, path, body });
    loadAll = async () => {};
    ({ db, renderNamed, parsePorts })`, {
    document: { querySelector: (selector) => controls[selector] ?? null },
    window: {}, dialog, writes,
    FormData: class { constructor(form) { return form; } },
    i18next: { language: "en", t: (key) => key }, LANGUAGES: [],
  });
  p.db.buildings = [{ id: 1, name: "Drone Roundabout", category: "transport", unlocked: true,
    ports: '{"layout":"circle","top":2,"right":2,"bottom":2,"left":2}' }];
  p.renderNamed("buildings");
  editButton.onclick();
  assert.match(dialog.html, /value="circle" selected/);
  assert.match(dialog.html, /id="b-port-sides" class="field" hidden/);
  const form = (portLayout) => Object.entries({ name: "Drone Roundabout", icon: "", category: "transport",
    unlocked: "true", power: "0", temperature: "", build_area: "", build_area2: "", throughput: "",
    "port-layout": portLayout, "port-top": "1", "port-right": "0", "port-bottom": "3", "port-left": "0" });
  await dialog.save(form("circle"));
  assert.equal(JSON.parse(writes[0].body.ports).layout, "circle");
  assert.equal(p.parsePorts(writes[0].body.ports).top, 2);
  layout.value = "sides";
  layout.onchange();
  assert.equal(sides.hidden, false);
  await dialog.save(form("sides"));
  assert.deepEqual(JSON.parse(writes[1].body.ports), { top: 1, bottom: 3 });
});

test("blueprint preference selects unlocked versions and preserves per-node overrides", () => {
  const p = planner();
  p.db.blueprints = [
    { id: 1, name: "Tube", output_item_id: 1, unlocked: true },
    { id: 2, name: "Tube v2 A", output_item_id: 1, unlocked: true },
    { id: 3, name: "Tube v2 B", output_item_id: 1, unlocked: true },
    { id: 4, name: "Wire v2", output_item_id: 2, unlocked: true },
    { id: 5, name: "Tube v2", output_item_id: 1, unlocked: true },
  ];
  assert.equal(p.chosenBlueprint(1, new Set()).id, 1);
  p.plan.blueprintVersion = 2;
  assert.equal(p.chosenBlueprint(1, new Set()).id, 2);
  assert.equal(p.chosenBlueprint(2, new Set()).id, 4);
  p.plan.blueprintVersion = 3;
  assert.equal(p.chosenBlueprint(1, new Set()).id, 3);
  p.db.blueprints[2].unlocked = false;
  assert.equal(p.chosenBlueprint(1, new Set()).id, 2);
  p.db.blueprints[1].unlocked = false;
  assert.equal(p.chosenBlueprint(1, new Set()).id, 5);
  p.db.blueprints[4].unlocked = false;
  assert.equal(p.chosenBlueprint(1, new Set()).id, 1);
  assert.equal(p.chosenBlueprint(2, new Set()).id, 4);
  p.db.blueprints[1].unlocked = true;
  p.plan.choices[1] = 2;
  assert.equal(p.chosenBlueprint(1, new Set()).id, 2);
  p.plan.choices[1] = 0;
  assert.equal(p.chosenBlueprint(1, new Set()), null);
});

test("fitting includes moved nodes and scales below the old minimum", () => {
  const p = planner();
  p.pv.geo = { pos: new Map([[1, { x: -10000, y: -4000 }], [2, { x: 12000, y: 6000 }]]) };
  p.pFit();
  assert.ok(p.pv.k < 0.2);
  for (const pos of p.pv.geo.pos.values()) {
    assert.ok(p.pv.x + pos.x * p.pv.k >= 0);
    assert.ok(p.pv.x + (pos.x + 240) * p.pv.k <= 400);
    assert.ok(p.pv.y + pos.y * p.pv.k >= 0);
    assert.ok(p.pv.y + (pos.y + 80) * p.pv.k <= 300);
  }
});

test("automatic nodes occupy six by two cells and align across uneven columns", () => {
  const p = planner();
  const makeNode = (id, depth) => ({ id, depth, item: { id, name: `Item ${id}` }, demand: 1 });
  const nodes = [makeNode(1, 0), makeNode(2, 1), makeNode(3, 1)];
  p.renderGraph({ nodes: new Map(nodes.map((n) => [n.id, n])), edges: [] });
  assert.match(p.svg.innerHTML, /<rect width="240" height="80" rx="8"\/>/);
  for (const pos of p.pv.geo.pos.values()) {
    assert.equal(pos.x % 40, 0);
    assert.equal(pos.y % 40, 0);
  }
  assert.ok(p.pv.geo.pos.get(3).y - p.pv.geo.pos.get(2).y >= 80);
  p.plan.positions[1] = { x: 13, y: -7 };
  p.renderGraph({ nodes: new Map(nodes.map((n) => [n.id, n])), edges: [] });
  assert.equal(p.pv.geo.pos.get(1).x, 13);
  assert.equal(p.pv.geo.pos.get(1).y, -7);
});

test("connection-aware layout orders nodes to remove a crossing and keeps nodes separated", () => {
  const p = planner();
  const nodes = [1, 2, 3, 4].map((id) => ({ id, depth: id <= 2 ? 0 : 1, item: { name: `Item ${id}` }, demand: 1 }));
  const calc = { nodes: new Map(nodes.map((n) => [n.id, n])), edges: [{ from: 3, to: 2, amount: 1 }, { from: 4, to: 1, amount: 1 }] };
  p.pv.edgeStyle = "bezier";
  p.renderGraph(calc);
  assert.ok(p.pv.geo.pos.get(3).y < p.pv.geo.pos.get(4).y);
  p.plan.layout = "connected";
  p.renderGraph(calc);
  assert.ok(p.pv.geo.pos.get(4).y < p.pv.geo.pos.get(3).y);
  assert.ok(p.pv.geo.pos.get(3).y - p.pv.geo.pos.get(4).y >= 80);
  assert.ok(p.pv.geo.pos.get(1).y < p.pv.geo.pos.get(2).y);
  const positions = JSON.stringify([...p.pv.geo.pos]);
  p.renderGraph(calc);
  assert.equal(JSON.stringify([...p.pv.geo.pos]), positions);
});

test("changing layout confirms before clearing manual positions and refits", () => {
  const p = planner();
  p.pInit();
  p.plan.positions[1] = { x: 40, y: 80 };
  p.pv.fitted = true;
  const select = p.controls["#p-layout"];
  select.value = "connected";
  p.confirmation.accepted = false;
  select.onchange({ target: select });
  assert.equal(select.value, "layered");
  assert.equal(p.plan.layout, "layered");
  assert.equal(p.plan.positions[1].x, 40);
  select.value = "connected";
  p.confirmation.accepted = true;
  select.onchange({ target: select });
  assert.equal(p.plan.layout, "connected");
  assert.equal(Object.keys(p.plan.positions).length, 0);
  assert.equal(p.pv.fitted, false);
  assert.equal(p.confirmation.calls, 2);
});

test("dragging snaps in graph coordinates only when enabled", () => {
  const p = planner();
  p.pInit();
  p.pv.geo = { pos: new Map([[1, { x: 0, y: 0 }]]), edges: [] };
  p.pv.k = 2;
  const drag = (dx, dy) => {
    p.handlers.mousedown({ button: 0, clientX: 0, clientY: 0, target: { closest: () => p.node } });
    p.windowHandlers.mousemove({ clientX: dx, clientY: dy });
    p.windowHandlers.mouseup();
  };
  drag(54, -54);
  assert.equal(p.plan.positions[1].x, 40);
  assert.equal(p.plan.positions[1].y, -40);
  assert.equal(p.node.transform, "translate(40,-40)");
  p.controls["#p-grid-snap"].onchange({ target: { checked: false } });
  drag(30, 26);
  assert.equal(p.plan.positions[1].x, 55);
  assert.equal(p.plan.positions[1].y, -27);
  p.controls["#p-grid-snap"].onchange({ target: { checked: true } });
  drag(10, 10);
  assert.equal(p.plan.positions[1].x, 80);
  assert.equal(p.plan.positions[1].y, -40);
});

test("both grids can draw lines or dots aligned with cell intersections", () => {
  const p = planner();
  for (const prefix of ["p", "m"]) {
    const lines = p.gridSvg(prefix, 40, { x: 10, y: 20, k: 2 }, "lines");
    const dots = p.gridSvg(prefix, 40, { x: 10, y: 20, k: 2 }, "dots");
    assert.match(lines, /<path /);
    assert.doesNotMatch(lines, /<circle /);
    assert.match(dots, /<circle cx="0" cy="0" r="0.5"/);
    assert.match(dots, /<circle cx="40" cy="40" r="0.5"/);
    assert.match(dots, /patternTransform="translate\(10 20\) scale\(2\)"/);
    const none = p.gridSvg(prefix, 40, { x: 10, y: 20, k: 2 }, "none");
    const ant = p.gridSvg(prefix, 40, { x: 10, y: 20, k: 2 }, "ant");
    assert.doesNotMatch(none, /<path |<circle /);
    assert.match(ant, /stroke-dasharray="2 2"/);
  }
});

test("planner supports bezier, orthogonal, rounded and obstacle-avoiding connections", () => {
  const p = planner();
  p.pInit();
  p.pv.geo = { pos: new Map([[1, { x: 0, y: 0 }], [2, { x: 600, y: 200 }], [3, { x: 300, y: 0 }]]) };
  const edge = { from: 1, to: 2 };

  assert.equal(p.pv.edgeStyle, "auto");
  p.pv.edgeStyle = "bezier";
  assert.match(p.pEdgeGeom(edge).d, / C/);
  p.controls["#p-edge-style"].onchange({ target: { value: "orthogonal" } });
  assert.equal(p.pv.edgeStyle, "orthogonal");
  assert.doesNotMatch(p.pEdgeGeom(edge).d, /[CQ]/);

  p.pv.edgeStyle = "orthogonal-curved";
  assert.match(p.pEdgeGeom(edge).d, / Q/);

  p.pv.edgeStyle = "auto";
  const route = p.pEdgeGeom(edge).d;
  assert.doesNotMatch(route, / C| Q/);
  const points = [...route.matchAll(/(?:M|L)(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)]
    .map(([, x, y]) => ({ x: Number(x), y: Number(y) }));
  assert.ok(points.slice(1).some((point, i) => point.x !== points[i].x && point.y !== points[i].y));
  assert.ok(points.slice(1).every((point, i) => {
    const previous = points[i];
    return Math.max(previous.x, point.x) <= 296 || Math.min(previous.x, point.x) >= 544
      || Math.max(previous.y, point.y) <= -4 || Math.min(previous.y, point.y) >= 84;
  }));
});

test("connection labels show escaped item names and rates with item-colored arrows", () => {
  const p = planner();
  const nodes = [
    { id: 1, depth: 1, item: { name: "Iron & ore" }, demand: 10 },
    { id: 2, depth: 0, item: { name: "Plate" }, demand: 10 },
  ];
  p.renderGraph({ nodes: new Map(nodes.map((n) => [n.id, n])), edges: [{ from: 1, to: 2, amount: 10 }] });
  assert.match(p.svg.innerHTML, /Iron &amp; ore<\/tspan><tspan x="0" y="0" class="edge-rate">graph\.perMin/);
  assert.match(p.svg.innerHTML, /style="--edge-color:#[0-9a-f]{6}" marker-end="url\(#arr-1\)"/);
});

test("automatic routing separates and orders input ports without changing other styles", () => {
  const p = planner();
  const nodes = [1, 2, 3, 4].map((id) => ({ id, depth: id === 4 ? 0 : 1, item: { name: `Item ${id}` }, demand: 10 }));
  const edges = [3, 1, 2].map((from) => ({ from, to: 4, amount: 10 }));
  p.renderGraph({ nodes: new Map(nodes.map((n) => [n.id, n])), edges });
  const ports = edges.map((edge) => p.pEdgeGeom(edge));
  assert.ok(ports[1].y2 < ports[2].y2 && ports[2].y2 < ports[0].y2);
  assert.ok(ports.every((g) => g.y2 > p.pv.geo.pos.get(4).y && g.y2 < p.pv.geo.pos.get(4).y + 80));
  for (const [i, g] of ports.entries()) {
    assert.match(g.d, new RegExp(`L${g.x2 - 2},${g.y2}$`));
    assert.match(p.svg.innerHTML, new RegExp(`data-input-port="${i}"[^>]*cy="${g.y2 - p.pv.geo.pos.get(4).y}"`));
  }
  p.pv.edgeStyle = "bezier";
  assert.ok(edges.every((edge) => p.pEdgeGeom(edge).y2 === p.pv.geo.pos.get(4).y + 40));
});

test("moving an input reorders ports and updates all incoming lines", () => {
  const p = planner();
  const elements = new Map();
  for (const type of ["edge", "edge-label", "input-port"]) {
    for (let i = 0; i < 2; i++) elements.set(`[data-${type}="${i}"]`, { setAttribute(name, value) { this[name] = value; } });
  }
  p.svg.querySelector = (s) => s.startsWith(".node[data-item=") ? p.node : elements.get(s) ?? null;
  p.pInit();
  const edges = [{ from: 1, to: 3, amount: 10 }, { from: 2, to: 3, amount: 10 }];
  p.pv.geo = { pos: new Map([[1, { x: 0, y: 0 }], [2, { x: 0, y: 160 }], [3, { x: 600, y: 80 }]]), edges };
  const before = edges.map((edge) => p.pEdgeGeom(edge).y2);
  assert.ok(before[0] < before[1]);
  p.handlers.mousedown({ button: 0, clientX: 0, clientY: 0, target: { closest: () => p.node } });
  p.windowHandlers.mousemove({ clientX: 0, clientY: 240 });
  p.windowHandlers.mouseup();
  const after = edges.map((edge) => p.pEdgeGeom(edge));
  assert.ok(after[0].y2 > after[1].y2);
  for (const [i, g] of after.entries()) {
    assert.equal(elements.get(`[data-edge="${i}"]`).d, g.d);
    assert.equal(elements.get(`[data-input-port="${i}"]`).cy, g.y2 - 80);
  }
});

test("moving an unrelated obstacle reroutes existing connections and their labels", () => {
  const p = planner();
  const path = { setAttribute(name, value) { this[name] = value; } };
  const label = { setAttribute(name, value) { this[name] = value; } };
  p.node.dataset.item = "3";
  p.svg.querySelector = (s) => s.startsWith(".node[data-item=") ? p.node
    : s === '[data-edge="0"]' ? path : s === '[data-edge-label="0"]' ? label : null;
  p.pInit();
  const edge = { from: 1, to: 2, amount: 10 };
  p.pv.geo = { pos: new Map([[1, { x: 0, y: 0 }], [2, { x: 800, y: 0 }], [3, { x: 360, y: 160 }]]), edges: [edge] };
  const before = p.pEdgeGeom(edge).d;
  p.handlers.mousedown({ button: 0, clientX: 0, clientY: 0, target: { closest: () => p.node } });
  p.windowHandlers.mousemove({ clientX: 0, clientY: -160 });
  p.windowHandlers.mouseup();
  assert.notEqual(path.d, before);
  assert.equal(path.d, p.pEdgeGeom(edge).d);
  assert.match(label.transform, /^translate\(/);
  assert.equal(p.plan.positions[3].y, 0);
});

test("saved plans round-trip positions and preference and load old plans", () => {
  const p = planner();
  assert.equal(p.plan.targets.length, 0);
  p.plan.targets = [{ item: 1, rate: 10 }];
  p.plan.positions = { 1: { x: -20, y: 45 } };
  p.plan.blueprintVersion = 3;
  p.plan.layout = "connected";
  p.db.plans = [{ id: 1, name: "Saved", data: p.planData() }];
  p.plan.positions = {};
  p.plan.blueprintVersion = 1;
  p.plan.layout = "layered";
  p.loadPlan();
  assert.equal(p.plan.positions[1].x, -20);
  assert.equal(p.plan.blueprintVersion, 3);
  assert.equal(p.plan.layout, "connected");
  p.db.plans[0].data = JSON.stringify({ target: 2, rate: 5, choices: { 2: 0 } });
  p.loadPlan();
  assert.equal(p.plan.targets[0].item, 2);
  assert.equal(p.plan.targets[0].rate, 5);
  assert.equal(p.plan.choices[2], 0);
  assert.equal(Object.keys(p.plan.positions).length, 0);
  assert.equal(p.plan.blueprintVersion, 1);
  assert.equal(p.plan.layout, "layered");
});
