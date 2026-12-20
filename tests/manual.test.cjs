const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { join } = require("node:path");

const source = readFileSync(join(__dirname, "..", "static", "manual.js"), "utf8").replace(/mpInit\(\);\s*$/, "");

function planner() {
  const controls = new Map(), messages = [], handlers = {}, windowHandlers = {}, docHandlers = {}, writes = [];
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
    ],
    blueprints: [
      { id: 1, building_id: 1, output_item_id: 3, output_amount: 10, inputs: [{ item_id: 1, amount: 150 }, { item_id: 2, amount: 30 }] },
      { id: 2, building_id: 2, output_item_id: 1, output_amount: 200, inputs: [] },
      { id: 3, building_id: 1, output_item_id: 4, output_amount: 10, inputs: [{ item_id: 2, amount: 10 }] },
      { id: 4, building_id: 2, output_item_id: 2, output_amount: 30, inputs: [] },
      { id: 5, building_id: 1, output_item_id: 5, output_amount: 10, inputs: [{ item_id: 3, amount: 10 }] },
    ],
  };
  const api = runInNewContext(`${source}
    const render = mpRender;
    mpSave = () => {};
    mpRender = () => {};
    mpToolbar = () => {};
    ({ mp, mpPorts, mpPort, mpTryConnect, mpReverse, mpFixLinks, mpLoads, mpNetwork, mpPlanData, mpSetNodes, mpTemplateData, mpSaveTemplate, mpPlaceTemplate, mpTemplateGhosts, mpInsertTemplate, mpChangeRail, mpInit, render, renderBuildingPicker })`, {
    db,
    auth: { user: { login: "local" } },
    BUILDING_CATEGORIES: ["processing", "extraction", "transport"],
    PORT_SIDES: ["top", "right", "bottom", "left"],
    buildingById(id) { return db.buildings.find((b) => b.id === id); },
    parsePorts(value) { if (!value) return null; return { top: 0, right: 0, bottom: 0, left: 0, ...JSON.parse(value) }; },
    localStorage: { getItem() { return null; }, setItem() {} },
    api: async (method, path, body) => { writes.push({ method, path, body }); },
    confirm: () => true,
    window: { addEventListener(name, fn) { windowHandlers[name] = fn; } },
    document: { addEventListener(name, fn) { docHandlers[name] = fn; }, elementFromPoint() { return null; } },
    toast(message) { messages.push(message); },
    t: (key) => key,
    esc: (v) => v,
    fmt: (v) => String(v),
    itemById: (id) => id ? { name: `Item ${id}`, icon: "" } : null,
    iconHtml: () => "",
    iconSvg: (icon, name, x, y, size, kind) => `<image data-icon="${name}" data-size="${size}" data-kind="${kind ?? "items"}"/>`,
    gridSvg: () => "",
    $: (selector) => {
      if (!controls.has(selector)) controls.set(selector, { value: "", querySelectorAll: () => [],
        addEventListener(name, fn) { handlers[name] = fn; }, focus() {},
        getBoundingClientRect() { return { left: 0, top: 0 }; } });
      return controls.get(selector);
    },
  });
  const node = (id, bid, bp, x = id * 4, y = 0) => ({ id, bid, bp, x, y, w: 2, h: 2, rot: 0 });
  const connect = (a, ak, ai, b, bk, bi) => api.mpTryConnect(api.mpPort(a, ak, ai), api.mpPort(b, bk, bi));
  return { ...api, db, node, connect, controls, messages, writes, handlers, windowHandlers, docHandlers };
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
  p.mp.sel = { type: "n", id: 2 };
  p.controls.get("#m-bp").onchange({ target: { value: "3", blur() {} } });
  assert.equal(p.mp.nodes[1].bp, 1);
  assert.equal(p.mp.links.length, 1);
  assert.equal(p.messages.at(-1), "manual.mismatch");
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
