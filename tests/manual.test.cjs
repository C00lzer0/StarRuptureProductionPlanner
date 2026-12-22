const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { join } = require("node:path");

const source = readFileSync(join(__dirname, "..", "static", "manual.js"), "utf8").replace(/mpInit\(\);\s*$/, "");
const app = readFileSync(join(__dirname, "..", "static", "app.js"), "utf8");
const routing = app.slice(app.indexOf("function makeRouteGraph("), app.indexOf("function pAutoRoute("));
const portParsing = app.slice(app.indexOf("const parsePorts ="), app.indexOf("const db ="));

function planner() {
  const controls = new Map(), messages = [], handlers = {}, windowHandlers = {}, docHandlers = {}, writes = [];
  const document = { addEventListener(name, fn) { docHandlers[name] = fn; }, elementFromPoint() { return null; } };
  const db = {
    manualTemplates: [],
    buildings: [
      { id: 1, name: "Factory", category: "processing" },
      { id: 2, name: "Source", category: "extraction" },
      { id: 3, name: "Splitter", category: "transport", ports: '{"top":1,"bottom":3}' },
      { id: 4, name: "Lanes", category: "transport", ports: '{"left":2,"right":2}' },
      { id: 5, name: "Junction", category: "transport", ports: '{"top":1,"bottom":1,"left":1,"right":1}' },
      { id: 6, name: "Rail v1", category: "transport" },
      { id: 7, name: "Five lanes", category: "transport", ports: '{"top":5,"bottom":5}' },
      { id: 8, name: "Drone Roundabout", category: "transport", ports: '{"layout":"circle","top":2,"right":2,"bottom":2,"left":2}' },
    ],
    blueprints: [
      { id: 1, building_id: 1, output_item_id: 3, output_amount: 10, inputs: [{ item_id: 1, amount: 150 }, { item_id: 2, amount: 30 }] },
      { id: 2, building_id: 2, output_item_id: 1, output_amount: 200, inputs: [] },
      { id: 3, building_id: 1, output_item_id: 4, output_amount: 10, inputs: [{ item_id: 2, amount: 10 }] },
      { id: 4, building_id: 2, output_item_id: 2, output_amount: 30, inputs: [] },
      { id: 5, building_id: 1, output_item_id: 5, output_amount: 10, inputs: [{ item_id: 3, amount: 10 }] },
    ],
  };
  const api = runInNewContext(`${portParsing}\n${routing}\n${source}
    const render = mpRender;
    mpSave = () => {};
    mpRender = () => {};
    mpToolbar = () => {};
    renderManual = () => {};
    ({ mp, mpPorts, mpPort, mpTryConnect, mpReverse, mpFixLinks, mpLoads, mpNetwork, mpPlanData, mpLoadPlan, mpSetNodes, mpGhost, mpLine, mpRouteGraph, mpValidTemplate, mpTemplateData, mpSaveTemplate, mpPlaceTemplate, mpTemplateGhosts, mpInsertTemplate, mpChangeRail, mpInit, mpOpenBlueprintMenu, mpChooseBlueprint, render, renderBuildingPicker })`, {
    db,
    auth: { user: { login: "local" } },
    BUILDING_CATEGORIES: ["processing", "extraction", "transport"],
    PORT_SIDES: ["top", "right", "bottom", "left"],
    buildingById(id) { return db.buildings.find((b) => b.id === id); },
    localStorage: { getItem() { return null; }, setItem() {} },
    api: async (method, path, body) => { writes.push({ method, path, body }); },
    confirm: () => true,
    window: { innerWidth: 1000, innerHeight: 800, addEventListener(name, fn) { windowHandlers[name] = fn; } },
    document,
    toast(message) { messages.push(message); },
    t: (key) => key,
    esc: (v) => v,
    fmt: (v) => String(v),
    itemById: (id) => id ? { name: `Item ${id}`, icon: "" } : null,
    iconHtml: (icon, name) => `<span data-icon="${name ?? "missing"}"></span>`,
    iconSvg: (icon, name, x, y, size, kind) => `<image data-icon="${name}" data-size="${size}" data-kind="${kind ?? "items"}" x="${x}" y="${y}"/>`,
    gridSvg: () => "",
    $: (selector) => {
      if (!controls.has(selector)) controls.set(selector, { value: "", hidden: selector === "#m-blueprint-options", dataset: {}, style: {}, querySelector: () => null, querySelectorAll: () => [],
        addEventListener(name, fn) { handlers[name] = fn; }, focus() {},
        getBoundingClientRect() { return { left: 0, top: 0 }; } });
      return controls.get(selector);
    },
  });
  const node = (id, bid, bp, x = id * 4, y = 0) => ({ id, bid, bp, x, y, w: 2, h: 2, rot: 0 });
  const connect = (a, ak, ai, b, bk, bi) => api.mpTryConnect(api.mpPort(a, ak, ai), api.mpPort(b, bk, bi));
  return { ...api, db, node, connect, controls, messages, writes, handlers, windowHandlers, docHandlers, document };
}

test("building inputs are centered, generic and preserve legacy links across blueprint changes", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 2, 2), p.node(2, 1, 1)];
  const ports = p.mpPorts(p.mp.nodes[1]).filter((port) => port.kind === "in");
  assert.equal(ports.length, 2);
  assert.equal(ports[0].item, null);
  assert.equal((ports[0].x + ports[1].x) / 2, p.mp.nodes[1].x + 1);
  assert.ok(ports[1].x - ports[0].x < 0.5);
  p.mp.links = [{ id: 8, from: 1, to: 2, idx: 1 }];
  p.mp.nodes[1].bp = 3;
  p.mpFixLinks();
  assert.equal(p.mp.links.length, 1);
});

test("transport splitters, paired lanes and junctions enforce directional constraints", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 3), p.node(2, 4), p.node(3, 5), p.node(4, 5), p.node(5, 5), p.node(6, 5), p.node(7, 5)];
  p.connect(4, "top", 0, 1, "top", 0);
  p.connect(1, "bottom", 0, 5, "top", 0);
  p.connect(6, "top", 0, 1, "bottom", 1);
  assert.equal(p.mp.links.length, 2);
  p.connect(4, "bottom", 0, 2, "left", 0);
  p.connect(2, "right", 0, 5, "bottom", 0);
  p.connect(2, "left", 1, 6, "top", 0);
  p.connect(7, "top", 0, 2, "right", 1);
  assert.equal(p.mp.links.length, 6);
  p.connect(3, "top", 0, 4, "left", 0);
  p.connect(3, "left", 0, 5, "left", 0);
  p.connect(3, "right", 0, 6, "left", 0);
  p.connect(3, "bottom", 0, 7, "left", 0);
  assert.equal(p.mp.links.length, 9);
  assert.equal(p.messages.length, 2);
});

test("connections use selected rail, can reverse between transport ports and reject building reversal", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 5), p.node(2, 5), p.node(3, 1, 1)];
  p.mp.rail = 480;
  p.connect(1, "right", 0, 2, "left", 0);
  assert.equal(p.mp.links[0].speed, 480);
  p.mp.sel = { type: "l", id: p.mp.links[0].id };
  p.mpReverse();
  assert.equal(p.mp.links[0].from, 2);
  p.connect(1, "bottom", 0, 3, "in", 0);
  p.mp.sel = { type: "l", id: p.mp.links[1].id };
  p.mpReverse();
  assert.equal(p.mp.links[1].to, 3);
  assert.equal(p.messages.length, 1);
  assert.equal(JSON.parse(p.mpPlanData()).rail, 480);
});

test("demand follows shortest directed routes and aggregates shared rail load", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 2, 2, 0), p.node(2, 5, null, 3), p.node(3, 1, 1, 6), p.node(4, 1, 1, 9)];
  p.connect(1, "out", 0, 2, "left", 0);
  p.connect(2, "right", 0, 3, "in", 0);
  p.connect(2, "bottom", 0, 4, "in", 0);
  const loads = p.mpLoads();
  assert.equal(loads.get(p.mp.links[0].id), 200);
  assert.equal(loads.get(p.mp.links[1].id), 150);
  assert.equal(loads.get(p.mp.links[2].id), 50);
  p.mp.links[0].from = 2;
  p.mp.links[0].fromKind = "left";
  p.mp.links[0].to = 1;
  p.mp.links[0].toKind = "out";
  assert.equal(p.mpLoads().get(p.mp.links[1].id), 0);
});

test("multiple items share one input and overloaded links display rail tier and warning", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 2, 2, 0), p.node(2, 2, 4, 0, 4), p.node(3, 5, null, 4), p.node(4, 1, 1, 8)];
  p.connect(1, "out", 0, 3, "left", 0);
  p.connect(2, "out", 0, 3, "top", 0);
  p.connect(3, "right", 0, 4, "in", 0);
  assert.equal(p.mpLoads().get(p.mp.links[2].id), 180);
  p.render();
  assert.match(p.controls.get("#m-svg").innerHTML, /class="mlink overloaded"/);
  assert.match(p.controls.get("#m-svg").innerHTML, /class="mlink-label overloaded"[^>]*>[\s\S]*?&gt;<\/text>/);
  p.mp.links[2].speed = 480;
  p.render();
  assert.match(p.controls.get("#m-svg").innerHTML, /&gt;&gt;&gt;<\/text>/);
  assert.match(p.controls.get("#m-svg").innerHTML, /class="mlink-label overloaded" data-link="3"/);
  p.mp.links[0].speed = 240;
  p.render();
  assert.match(p.controls.get("#m-svg").innerHTML, /class="mlink-label" data-link="3"/);
});

test("building picker hides rail variants but keeps transport connectors", () => {
  const p = planner();
  p.renderBuildingPicker();
  assert.match(p.controls.get("#m-building-list").innerHTML, /Splitter/);
  assert.doesNotMatch(p.controls.get("#m-building-list").innerHTML, /Rail v1/);
});

test("shortest route wins over a longer directed alternative", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 2, 2, 0), p.node(2, 5, null, 4), p.node(3, 1, 1, 8), p.node(4, 5, null, 4, 20)];
  p.connect(1, "out", 0, 2, "left", 0);
  p.connect(2, "right", 0, 3, "in", 0);
  p.connect(2, "bottom", 0, 4, "top", 0);
  p.connect(4, "right", 0, 3, "in", 1);
  const loads = p.mpLoads();
  assert.equal(loads.get(p.mp.links[1].id), 150);
  assert.equal(loads.get(p.mp.links[2].id), 0);
  assert.equal(loads.get(p.mp.links[3].id), 0);
});

test("five-lane transport ports fit without overlapping on a one-cell building", () => {
  const p = planner();
  p.mp.nodes = [{ ...p.node(1, 7), w: 1, h: 1 }];
  p.render();
  const svg = p.controls.get("#m-svg").innerHTML;
  const ports = [...svg.matchAll(/data-port="1:top:\d"><title>[^<]*<\/title>\s*<circle cx="([\d.]+)" cy="[\d.]+" r="([\d.]+)"/g)];
  assert.equal(ports.length, 5);
  assert.ok(Number(ports[0][2]) * 2 < Number(ports[1][1]) - Number(ports[0][1]));
});

test("circular transport ports retain legacy IDs and rotate around the building", () => {
  const vectors = [[0, -1], [Math.SQRT1_2, -Math.SQRT1_2], [1, 0], [Math.SQRT1_2, Math.SQRT1_2],
    [0, 1], [-Math.SQRT1_2, Math.SQRT1_2], [-1, 0], [-Math.SQRT1_2, -Math.SQRT1_2]];
  const kinds = ["top", "top", "right", "right", "bottom", "bottom", "left", "left"];
  for (const size of [1, 2]) for (let rot = 0; rot < 4; rot++) {
    const p = planner(), n = { ...p.node(1, 8, null, 0, 0), w: size, h: size, rot };
    p.mp.nodes = [n];
    const ports = p.mpPorts(n);
    assert.equal(ports.length, 8);
    for (const [i, port] of ports.entries()) {
      let [vx, vy] = vectors[i];
      for (let r = 0; r < rot; r++) [vx, vy] = [-vy, vx];
      assert.equal(port.kind, kinds[i]);
      assert.equal(port.idx, i % 2);
      assert.ok(Math.abs(port.x - (size / 2 + vx * size / 2)) < 1e-9);
      assert.ok(Math.abs(port.y - (size / 2 + vy * size / 2)) < 1e-9);
      assert.ok(Math.abs(port.nx + vx) < 1e-9 && Math.abs(port.ny + vy) < 1e-9);
      const exit = { x: port.x * 40 - port.nx * port.exit, y: port.y * 40 - port.ny * port.exit };
      assert.ok(exit.x <= -8 || exit.x >= size * 40 + 8 || exit.y <= -8 || exit.y >= size * 40 + 8);
    }
    p.render();
    assert.equal([...p.controls.get("#m-svg").innerHTML.matchAll(/data-port="1:/g)].length, 8);
  }
});

test("existing roundabout links remain connected and route through diagonal ports", () => {
  const p = planner();
  p.mp.nodes = [{ ...p.node(1, 8, null, 2, 2), w: 1, h: 1 }, p.node(2, 2, 2, 5, 0), p.node(3, 1, 1, 5, 4)];
  p.mp.links = [
    { id: 1, from: 2, to: 1, toKind: "top", toIdx: 1 },
    { id: 2, from: 1, fromKind: "bottom", fromIdx: 1, to: 3, idx: 0 },
  ];
  p.mpFixLinks();
  assert.equal(p.mp.links.length, 2);
  assert.equal(p.mpNetwork().delivered.get("3:1"), 120);
  for (const style of ["bezier", "orthogonal", "orthogonal-curved", "auto"]) {
    p.mp.edgeStyle = style;
    p.render();
    const svg = p.controls.get("#m-svg").innerHTML;
    assert.equal([...svg.matchAll(/class="mlink-hit"/g)].length, 2);
    assert.doesNotMatch(svg, /NaN|Infinity/);
    if (style === "auto") {
      const a = p.mpPort(1, "top", 1), b = p.mpPort(2, "out", 0);
      const graph = p.mpRouteGraph(p.mp.nodes, [[a, b]]);
      const x = a.x * 40 - a.nx * a.exit, y = a.y * 40 - a.ny * a.exit;
      assert.ok(graph.indices.has(`${x},${y}`));
    }
  }
});

test("all circular ports accept new connections independently", () => {
  const p = planner();
  p.mp.nodes = [{ ...p.node(1, 8), w: 1, h: 1 }, ...Array.from({ length: 8 }, (_, i) => p.node(i + 2, 5))];
  for (const [i, port] of p.mpPorts(p.mp.nodes[0]).entries()) {
    if (i % 2) p.connect(1, port.kind, port.idx, i + 2, "left", 0);
    else p.connect(i + 2, "right", 0, 1, port.kind, port.idx);
  }
  assert.equal(p.mp.links.length, 8);
  assert.equal(p.messages.length, 0);
});

test("shortages and rail limits reduce deliverable amounts, including downstream production", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 2, 2, 0), p.node(2, 1, 1, 4), p.node(3, 1, 5, 8)];
  p.connect(1, "out", 0, 2, "in", 0);
  p.connect(2, "out", 0, 3, "in", 0);
  let net = p.mpNetwork();
  assert.equal(net.delivered.get("2:1"), 120);
  assert.equal(net.delivered.get("2:2"), 0);
  assert.equal(net.delivered.get("3:3"), 0);
  assert.ok(net.shortage.has(p.mp.links[1].id));
  p.mp.links[0].speed = 240;
  net = p.mpNetwork();
  assert.equal(net.delivered.get("2:1"), 150);
  p.render();
  assert.match(p.controls.get("#m-svg").innerHTML, /class="mitem missing"/);
  assert.match(p.controls.get("#m-svg").innerHTML, /class="mlink-label overloaded"/);
  assert.match(p.controls.get("#m-svg").innerHTML, /class="mitem available"[\s\S]*?data-icon="Item 1"[\s\S]*?>150<\/text>/);
  assert.match(p.controls.get("#m-svg").innerHTML, /class="mitem missing"[\s\S]*?data-icon="Item 2"[\s\S]*?>30<\/text>/);
});

test("rotated building icon uses the available width instead of reserving vertical port margins", () => {
  const p = planner();
  p.mp.nodes = [{ ...p.node(1, 1, 1), w: 3, h: 6, rot: 1 }];
  p.render();
  const svg = p.controls.get("#m-svg").innerHTML;
  assert.match(svg, /data-icon="Factory" data-size="88" data-kind="buildings"/);
  assert.match(svg, /class="mitem output"[\s\S]*?data-icon="Item 3"[\s\S]*?>10<\/text>/);
});

test("input badges stay inside buildings and clear ports and the building icon at every rotation", () => {
  for (const { amounts, height: cellsHigh } of [
    { amounts: [30, 15, 15], height: 6 },
    { amounts: [5, 120, 1000, 15, 30], height: 3 },
  ]) for (let rot = 0; rot < 4; rot++) {
    const p = planner();
    p.db.blueprints[0].inputs = amounts.map((amount, i) => ({ item_id: i + 1, amount }));
    p.mp.nodes = [{ ...p.node(1, 1, 1, 0, 0), w: 3, h: cellsHigh, rot }];
    p.render();
    const svg = p.controls.get("#m-svg").innerHTML;
    const badges = [...svg.matchAll(/class="mitem (?:available|missing)" transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)"[^>]*><title>[^<]*<\/title>\s*<rect x="0" y="0" width="([\d.]+)" height="20"/g)]
      .map((m) => ({ x: +m[1], y: +m[2], w: +m[3] * +m[4], h: 20 * +m[3] }));
    const ports = [...svg.matchAll(/data-port="1:in:\d+"><title>[^<]*<\/title>\s*<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/g)]
      .map((m) => ({ x: +m[1] - +m[3], y: +m[2] - +m[3], w: 2 * +m[3], h: 2 * +m[3] }));
    const image = svg.match(/data-icon="Factory" data-size="([\d.]+)" data-kind="buildings" x="([-\d.]+)" y="([-\d.]+)"/);
    const icon = { x: +image[2], y: +image[3], w: +image[1], h: +image[1] };
    const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const [width, height] = rot % 2 ? [cellsHigh * 40, 120] : [120, cellsHigh * 40];
    assert.equal(badges.length, amounts.length);
    for (const [i, badge] of badges.entries()) {
      assert.ok(badge.x >= 0 && badge.y >= 0 && badge.x + badge.w <= width + 1e-9 && badge.y + badge.h <= height + 1e-9);
      assert.ok(!overlaps(badge, icon));
      assert.ok(ports.every((port) => !overlaps(badge, port)));
      assert.ok(badges.slice(i + 1).every((other) => !overlaps(badge, other)));
    }
  }
});

test("side-facing input and output labels stay clear of ports and the blueprint name", () => {
  for (const rot of [1, 3]) {
    const p = planner();
    p.db.blueprints[0].name = "Electromagnetic Coil";
    p.db.blueprints[0].output_amount = 123456;
    p.db.blueprints[0].inputs = [30, 15, 15, 1000, 5].map((amount, i) => ({ item_id: i + 1, amount }));
    p.mp.nodes = [{ ...p.node(1, 1, 1, 0, 0), w: 3, h: 3, rot }];
    p.render();
    const svg = p.controls.get("#m-svg").innerHTML;
    const label = svg.match(/<svg x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="16" overflow="hidden">/);
    const labelBox = { x: +label[1], y: +label[2], w: +label[3], h: 16 };
    const output = svg.match(/class="mitem output" transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)"[^>]*><title>[^<]*<\/title>\s*<svg width="([\d.]+)" height="20" overflow="hidden">/);
    const outputBox = { x: +output[1], y: +output[2], w: +output[3] * +output[4], h: +output[3] * 20 };
    const inputBoxes = [...svg.matchAll(/class="mitem (?:available|missing)" transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)"[^>]*><title>[^<]*<\/title>\s*<rect x="0" y="0" width="([\d.]+)"/g)]
      .map((m) => ({ x: +m[1], y: +m[2], w: +m[3] * +m[4], h: +m[3] * 20 }));
    const port = p.mpPort(1, "out", 0);
    const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const portBox = { x: port.x * 40 - 8, y: port.y * 40 - 8, w: 16, h: 16 };
    assert.equal(inputBoxes.length, 5);
    assert.ok(labelBox.w > 0);
    assert.ok(!overlaps(labelBox, outputBox));
    assert.ok(inputBoxes.every((box) => !overlaps(labelBox, box)));
    assert.ok(!overlaps(outputBox, portBox));
    assert.ok(outputBox.x >= 0 && outputBox.x + outputBox.w <= 120);
  }
});

test("direct production links reject unrelated output items", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 2, 2), p.node(2, 1, 3)];
  p.connect(1, "out", 0, 2, "in", 0);
  assert.equal(p.mp.links.length, 0);
  assert.equal(p.messages[0], "manual.mismatch");
  p.mp.nodes[1].bp = 1;
  p.connect(1, "out", 0, 2, "in", 1);
  assert.equal(p.mp.links.length, 1);
  p.mpInit();
  p.mp.sel = null;
  p.mpChooseBlueprint(2, 3);
  assert.equal(p.mp.nodes[1].bp, 1);
  assert.equal(p.mp.links.length, 1);
  assert.equal(p.messages.at(-1), "manual.mismatch");
});

test("node blueprint dropdowns stay below the building icon across rotations and change the targeted node", () => {
  const p = planner();
  p.db.blueprints[0].name = "First recipe";
  p.mp.nodes = [p.node(1, 1, 1, 0, 0), p.node(2, 1, 1, 5, 0)];
  p.mp.nodes[0].w = 3;
  for (const rot of [0, 1, 2, 3]) {
    p.mp.nodes[0].rot = rot;
    p.render();
    const svg = p.controls.get("#m-svg").innerHTML;
    const icon = svg.match(/data-icon="Factory" data-size="([\d.]+)" data-kind="buildings" x="([-\d.]+)" y="([-\d.]+)"/);
    const dropdown = svg.match(/<svg x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="16" overflow="hidden">\s*<foreignObject[^>]*>\s*<button[^>]*data-node-blueprint="1"[^>]*><span>First recipe<\/span>/);
    assert.ok(dropdown);
    assert.equal(+dropdown[2], +icon[3] + +icon[1]);
    assert.ok(+dropdown[3] > 0);
    assert.doesNotMatch(svg, /m-blueprint-menu|⋮/);
  }
  p.mpInit();
  p.mp.sel = { type: "n", id: 2 };
  p.mp.place = { bid: 1, size: 0, rot: 0 };
  p.windowHandlers.mousemove({ target: { closest: () => true }, clientX: 500, clientY: 500 });
  assert.equal(p.mp.mouse.x, 0);
  p.mpChooseBlueprint(1, 3);
  assert.equal(p.mp.nodes[0].bp, 3);
  assert.equal(p.mp.nodes[1].bp, 1);
});

test("building dropdowns avoid input badges across rotations", () => {
  for (const rot of [0, 1, 2, 3]) {
    const p = planner();
    p.db.blueprints[0].inputs = [30, 15, 15, 1000, 5].map((amount, i) => ({ item_id: i + 1, amount }));
    p.mp.nodes = [{ ...p.node(1, 1, 1, 0, 0), w: 3, h: 3, rot }];
    p.render();
    const svg = p.controls.get("#m-svg").innerHTML;
    const label = svg.match(/<svg x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="16" overflow="hidden">\s*<foreignObject/);
    const box = { x: +label[1], y: +label[2], w: +label[3], h: 16 };
    const badges = [...svg.matchAll(/class="mitem (?:available|missing)" transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)"[^>]*><title>[^<]*<\/title>\s*<rect x="0" y="0" width="([\d.]+)"/g)]
      .map((m) => ({ x: +m[1], y: +m[2], w: +m[3] * +m[4], h: 20 * +m[3] }));
    assert.equal(badges.length, 5);
    assert.ok(badges.every((badge) => box.x + box.w <= badge.x || badge.x + badge.w <= box.x || box.y + box.h <= badge.y || badge.y + badge.h <= box.y));
  }
});

test("blueprint menu displays each recipe's output item icon and handles missing items", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 1, 1)];
  p.db.blueprints.find((bp) => bp.id === 5).output_item_id = null;
  const trigger = { dataset: { nodeBlueprint: "1" }, setAttribute() {},
    getBoundingClientRect() { return { left: 20, right: 44, top: 20, bottom: 44 }; } };
  p.mpOpenBlueprintMenu(trigger);
  const menu = p.controls.get("#m-blueprint-options");
  assert.equal(menu.hidden, false);
  assert.match(menu.innerHTML, /data-blueprint="1"><span aria-hidden="true"><span data-icon="Item 3"/);
  assert.match(menu.innerHTML, /data-blueprint="3"><span aria-hidden="true"><span data-icon="Item 4"/);
  assert.match(menu.innerHTML, /data-blueprint="5"><span aria-hidden="true"><span data-icon="missing"/);
  assert.match(menu.innerHTML, /aria-checked="true" data-blueprint="1"/);
});

test("F reverses the selected rail without changing unselected rails", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 5), p.node(2, 5)];
  p.connect(1, "right", 0, 2, "left", 0);
  p.mpInit();
  p.mp.sel = { type: "l", id: p.mp.links[0].id };
  let prevented = false;
  p.docHandlers.keydown({ key: "f", target: { tagName: "svg" }, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(p.mp.links[0].from, 2);
});

test("sidebar tabs open, switch and collapse without hiding their buttons", () => {
  const p = planner();
  p.mpInit();
  const panels = Object.fromEntries(["m-picker", "m-plans", "m-template-panel", "m-settings"].map((id) => [id, { hidden: id !== "m-picker" }]));
  const tabs = Object.keys(panels).map((id, i) => ({
    attrs: { "aria-controls": id, "aria-expanded": String(i === 0) },
    getAttribute(name) { return this.attrs[name]; },
    setAttribute(name, value) { this.attrs[name] = value; },
    classList: { toggle() {} },
  }));
  const tabBar = p.controls.get("#m-tabs");
  tabBar.querySelectorAll = () => tabs;
  let collapsed = false;
  tabBar.parentElement = { classList: { toggle(name, value) { collapsed = value; } } };
  p.document.getElementById = (id) => panels[id];
  const click = (tab) => tabBar.onclick({ target: { closest: () => tab } });
  click(tabs[1]);
  assert.equal(panels["m-picker"].hidden, true);
  assert.equal(panels["m-plans"].hidden, false);
  assert.equal(tabs[1].attrs["aria-expanded"], "true");
  click(tabs[1]);
  assert.equal(panels["m-plans"].hidden, true);
  assert.equal(collapsed, true);
  click(tabs[3]);
  assert.equal(panels["m-settings"].hidden, false);
  assert.equal(collapsed, false);
});

test("short rail arrows point from source to destination and scale with tier", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 5, null, 0), p.node(2, 5, null, 3)];
  p.mp.rail = 480;
  p.connect(1, "right", 0, 2, "left", 0);
  p.render();
  assert.match(p.controls.get("#m-svg").innerHTML, /rotate\(0\) scale\(0\.9[0-9]*\)/);
  p.mp.sel = { type: "l", id: p.mp.links[0].id };
  p.mpReverse();
  p.render();
  assert.match(p.controls.get("#m-svg").innerHTML, /rotate\(180\) scale\(0\.9[0-9]*\)/);
  p.mpChangeRail(-1);
  assert.equal(p.mp.links[0].speed, 240);
  p.mpChangeRail(1);
  p.mpChangeRail(1);
  assert.equal(p.mp.links[0].speed, 480);
});

test("templates retain recipes and internal rails while assigning new IDs on placement", async () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 2, 2, 0), p.node(2, 1, 1, 4), p.node(3, 5, null, 8)];
  p.mp.nextId = 10;
  p.mp.rail = 240;
  p.connect(1, "out", 0, 2, "in", 0);
  p.connect(2, "out", 0, 3, "left", 0);
  p.mpSetNodes([1, 2]);
  p.controls.set("#m-template-name", { value: "Factory pair" });
  await p.mpSaveTemplate();
  assert.equal(p.writes[0].path, "/settings");
  assert.equal(p.db.manualTemplates[0].links.length, 1);
  p.mpInit();
  p.controls.set("#m-templates", { value: "0" });
  p.mpPlaceTemplate();
  p.handlers.mousedown({ button: 0, clientX: 1240, clientY: 1240, target: { closest: () => null }, preventDefault() {} });
  assert.equal(p.mp.nodes.length, 5);
  assert.equal(p.mp.nodes[4].bp, 1);
  assert.equal(p.mp.links[2].speed, 240);
  assert.equal(p.mp.links[2].from, p.mp.nodes[3].id);
  assert.equal(p.mp.links[2].to, p.mp.nodes[4].id);
  assert.equal(p.mp.sel.type, "ns");
  p.mp.place.template.links.push({ from: 1, to: 2, fromKind: "out", toKind: "in", toIdx: 0 });
  p.mp.mouse = { x: 50, y: 50 };
  const count = p.mp.nodes.length, nextId = p.mp.nextId;
  assert.equal(p.mpInsertTemplate(p.mpTemplateGhosts()), false);
  assert.equal(p.mp.nodes.length, count);
  assert.equal(p.mp.nextId, nextId);
  assert.equal(p.messages.at(-1), "manual.invalidTemplate");
});

test("rectangle and control selections move together and roll back on collision", () => {
  const p = planner();
  p.mpInit();
  p.mp.nodes = [p.node(1, 5, null, 0), p.node(2, 5, null, 3), p.node(3, 5, null, 8)];
  const target = { dataset: {}, closest: () => null };
  const event = (x, y, extra = {}) => ({ button: 0, clientX: 40 + x * 40, clientY: 40 + y * 40, target, preventDefault() {}, ...extra });
  p.handlers.mousedown(event(-1, -1, { shiftKey: true }));
  p.windowHandlers.mousemove(event(6, 3));
  p.windowHandlers.mouseup(event(6, 3));
  assert.deepEqual([...p.mp.sel.ids], [1, 2]);
  p.handlers.mousedown(event(7, -1, { ctrlKey: true }));
  p.windowHandlers.mousemove(event(11, 3));
  p.windowHandlers.mouseup(event(11, 3));
  assert.deepEqual([...p.mp.sel.ids], [1, 2, 3]);
  const nodeTarget = { dataset: {}, closest: (query) => query === "[data-node]" ? { dataset: { node: "3" } } : null };
  p.handlers.mousedown(event(9, 1, { ctrlKey: true, target: nodeTarget }));
  assert.deepEqual([...p.mp.sel.ids], [1, 2]);
  p.handlers.mousedown(event(9, 1, { ctrlKey: true, target: nodeTarget }));
  assert.deepEqual([...p.mp.sel.ids], [1, 2, 3]);
  p.handlers.mousedown(event(-1, -1, { shiftKey: true }));
  p.windowHandlers.mousemove(event(6, 3));
  p.windowHandlers.mouseup(event(6, 3));
  const first = { dataset: {}, closest: (query) => query === "[data-node]" ? { dataset: { node: "1" } } : null };
  p.handlers.mousedown(event(1, 1, { target: first }));
  p.windowHandlers.mousemove(event(2, 4));
  p.windowHandlers.mouseup(event(2, 4));
  assert.equal(p.mp.nodes[0].x, 1);
  assert.equal(p.mp.nodes[1].x, 4);
  assert.equal(p.mp.nodes[0].y, 3);
  p.handlers.mousedown(event(2, 4, { target: first }));
  p.windowHandlers.mousemove(event(6, 1));
  p.windowHandlers.mouseup(event(6, 1));
  assert.equal(p.mp.nodes[0].x, 1);
  assert.equal(p.mp.nodes[1].x, 4);
  assert.equal(p.messages.at(-1), "manual.overlap");
  p.handlers.mousedown(event(2, 4, { target: first }));
  p.windowHandlers.mousemove(event(3, 5));
  p.docHandlers.keydown({ key: "Escape", target: { tagName: "DIV" }, preventDefault() {} });
  assert.equal(p.mp.nodes[0].x, 1);
  assert.equal(p.mp.nodes[1].x, 4);
});

test("manual routing styles follow rotated ports and keep hit paths and previews in sync", () => {
  const p = planner();
  p.mpInit();
  p.mp.nodes = [{ ...p.node(1, 5, null, 0), rot: 1 }, p.node(2, 5, null, 6, 4)];
  p.connect(1, "top", 0, 2, "left", 0);
  const link = p.mp.links[0], a = p.mpPort(1, "top", 0), b = p.mpPort(2, "left", 0);
  assert.equal(p.mp.edgeStyle, "bezier");
  assert.match(p.mpLine(a, b).d, / C/);
  for (const style of ["orthogonal", "orthogonal-curved", "auto"]) {
    p.controls.get("#m-edge-style").onchange({ target: { value: style } });
    const graph = style === "auto" ? p.mpRouteGraph(p.mp.nodes, [[a, b]]) : null;
    const line = p.mpLine(a, b, graph);
    assert.match(line.d, new RegExp(`^M${a.x * 40},${a.y * 40} L`));
    assert.match(line.d, new RegExp(`L${b.x * 40},${b.y * 40}$`));
    assert.equal(line.d.includes(" Q"), style === "orthogonal-curved");
    p.mp.pending = a;
    p.mp.mouse = { x: 12, y: 8 };
    p.render();
    const svg = p.controls.get("#m-svg").innerHTML;
    assert.ok(svg.includes(`class="mlink-hit" data-link="${link.id}" d="${line.d}"`));
    assert.ok(svg.includes(`d="${line.d}"/>`));
    assert.match(svg, /class="mlink pending" d="M[^"]+ L/);
    assert.ok(svg.includes(`translate(${line.x} ${line.y}) rotate(${line.angle})`));
  }
});

test("automatic manual routes avoid obstacles and reroute when obstacles move", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 5, null, 0), p.node(2, 5, null, 8), p.node(3, 5, null, 4)];
  const a = p.mpPort(1, "right", 0), b = p.mpPort(2, "left", 0);
  p.mp.edgeStyle = "auto";
  const route = () => p.mpLine(a, b, p.mpRouteGraph(p.mp.nodes, [[a, b]]));
  const first = route();
  const points = [...first.d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
  assert.ok(points.some((point) => point.y <= -8 || point.y >= 88));
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1], end = points[i];
    for (let step = 0; step <= 100; step++) {
      const x = start.x + (end.x - start.x) * step / 100, y = start.y + (end.y - start.y) * step / 100;
      assert.ok(!(x > 160 && x < 240 && y > 0 && y < 80), "route crosses the obstacle");
    }
  }
  assert.ok(points.some((point, i) => i && Math.abs(first.x - (point.x + points[i - 1].x) / 2) < 1e-9 &&
    Math.abs(first.y - (point.y + points[i - 1].y) / 2) < 1e-9 &&
    first.angle === Math.atan2(point.y - points[i - 1].y, point.x - points[i - 1].x) * 180 / Math.PI));
  p.mp.nodes[2].y = 5;
  assert.notEqual(route().d, first.d);
});

test("short non-bezier connections show direction along the route after reversal", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 5, null, 0), p.node(2, 5, null, 3)];
  p.mp.rail = 480;
  p.connect(1, "right", 0, 2, "left", 0);
  for (const style of ["orthogonal", "orthogonal-curved", "auto"]) {
    p.mp.edgeStyle = style;
    p.render();
    assert.match(p.controls.get("#m-svg").innerHTML, /rotate\(0\) scale\(0\.[0-9]+\)/);
    p.mp.sel = { type: "l", id: p.mp.links[0].id };
    p.mpReverse();
    p.render();
    assert.match(p.controls.get("#m-svg").innerHTML, /rotate\(180\) scale\(0\.[0-9]+\)/);
    p.mpReverse();
  }
});

test("snap toggle controls placement and group movement without changing relative positions", () => {
  const p = planner();
  p.mpInit();
  p.mp.place = { bid: 5, size: 0, rot: 0 };
  p.mp.mouse = { x: 3.2, y: 4.7 };
  assert.equal(p.mpGhost().x, 3);
  assert.equal(p.mpGhost().y, 4);
  p.controls.get("#m-grid-snap").onchange({ target: { checked: false } });
  assert.equal(p.mpGhost().x, 2.7);
  assert.equal(p.mpGhost().y, 4.2);
  p.mp.place = null;
  p.mp.nodes = [p.node(1, 5, null, 0), p.node(2, 5, null, 3)];
  p.mpSetNodes([1, 2]);
  const nodeTarget = { dataset: {}, closest: (query) => query === "[data-node]" ? { dataset: { node: "1" } } : null };
  const event = (x, y) => ({ button: 0, clientX: 40 + x * 40, clientY: 40 + y * 40, target: nodeTarget, preventDefault() {} });
  p.handlers.mousedown(event(1, 1));
  p.windowHandlers.mousemove(event(1.25, 1.5));
  p.windowHandlers.mouseup(event(1.25, 1.5));
  assert.equal(p.mp.nodes[0].x, 0.25);
  assert.equal(p.mp.nodes[1].x, 3.25);
  assert.equal(p.mp.nodes[0].y, 0.5);
  p.controls.get("#m-grid-snap").onchange({ target: { checked: true } });
  p.handlers.mousedown(event(1.25, 1.5));
  p.windowHandlers.mousemove(event(1.5, 1.75));
  p.windowHandlers.mouseup(event(1.5, 1.75));
  assert.equal(p.mp.nodes[0].x, 1);
  assert.equal(p.mp.nodes[1].x, 4);
  assert.equal(p.mp.nodes[0].y, 1);
});

test("fractional layouts and templates round-trip and retain their offsets", () => {
  const p = planner();
  p.mp.nodes = [p.node(1, 5, null, 0.25, 0.1), p.node(2, 5, null, 3.5, 0.2)];
  p.mpSetNodes([1, 2]);
  const saved = JSON.parse(p.mpPlanData());
  assert.equal(saved.nodes[1].x, 3.5);
  p.db.manualPlans = [{ id: 1, name: "fractional", data: JSON.stringify(saved) }];
  p.controls.set("#m-saved", { value: "1" });
  p.mp.nodes = [];
  p.mpLoadPlan();
  assert.equal(p.mp.nodes[0].x, 0.25);
  assert.equal(p.mp.nodes[1].y, 0.2);
  p.mpSetNodes([1, 2]);
  const template = { name: "fractional", ...p.mpTemplateData() };
  assert.equal(p.mpValidTemplate(template), true);
  assert.equal(p.mpValidTemplate({ ...template, nodes: [{ ...template.nodes[0], x: Infinity }] }), false);
  p.mp.place = { template };
  p.mp.snap = false;
  p.mp.mouse = { x: 20.25, y: 20.5 };
  const ghosts = p.mpTemplateGhosts();
  assert.ok(Math.abs((ghosts[1].x - ghosts[0].x) - 3.25) < 1e-9);
  assert.notEqual(ghosts[0].x, Math.round(ghosts[0].x));
  assert.equal(p.mpInsertTemplate(ghosts), true);
  p.mp.snap = true;
  const snapped = p.mpTemplateGhosts();
  assert.equal(snapped[0].x, Math.round(snapped[0].x));
  assert.ok(Math.abs((snapped[1].x - snapped[0].x) - 3.25) < 1e-9);
});

test("template connection previews use the selected routing style", () => {
  const p = planner();
  const nodes = [p.node(1, 5, null, 0), p.node(2, 5, null, 4, 3)];
  p.mp.place = { template: { name: "pair", nodes, links: [{ from: 1, fromKind: "right", to: 2, toKind: "left" }] } };
  p.mp.mouse = { x: 10, y: 10 };
  for (const [style, expected] of [["bezier", / C/], ["orthogonal", / L/], ["orthogonal-curved", / Q/], ["auto", / L/]]) {
    p.mp.edgeStyle = style;
    p.render();
    const path = /class="mlink pending" d="([^"]+)"/.exec(p.controls.get("#m-svg").innerHTML)?.[1];
    assert.match(path, expected);
  }
});
