"use strict";
// Manual planner: Place and connect buildings on a grid.
// 1 grid cell = 1 building unit (e.g., 6*8 = 6x8 cells); CELL = pixels per cell at zoom level 1.
// Entrances are always located along the top edge of the building, and the exit along the bottom edge; rotation affects both accordingly.
const CELL = 40, STORE_KEY = "manualPlan.v1";
const mp = { nodes: [], links: [], rail: 120, view: { x: 40, y: 40, k: 1 }, grid: "lines", snap: true, edgeStyle: "bezier", nextId: 1, sel: null, place: null, drag: null, pending: null, mouse: { x: 0, y: 0 }, planId: null, planName: "", owner: "" };
const mpPicker = { category: "", search: "" };
const mpCategories = [...BUILDING_CATEGORIES, "other"];
let mpBlueprintEditing = false;

const parseArea = (s) => { const m = /^\s*(\d+)\s*\*\s*(\d+)\s*$/.exec(s || ""); return m ? [Number(m[1]), Number(m[2])] : null; };
const sizesOf = (b) => [parseArea(b?.build_area), parseArea(b?.build_area2)].filter(Boolean);
const mpBps = (bid) => db.blueprints.filter((b) => b.building_id === bid);
const mpDims = (n) => (n.rot % 2 ? [n.h, n.w] : [n.w, n.h]);
const mpNode = (id) => mp.nodes.find((n) => n.id === id);
const mpDefaultBp = (bid) => (mpBps(bid).find((b) => b.unlocked) ?? mpBps(bid)[0])?.id ?? null;
const mpSelected = () => mp.sel?.type === "n" ? [mp.sel.id] : mp.sel?.type === "ns" ? mp.sel.ids : [];
function mpSetNodes(ids) {
  const unique = [...new Set(ids)];
  mp.sel = unique.length === 1 ? { type: "n", id: unique[0] } : unique.length ? { type: "ns", ids: unique } : null;
}

function mpSave() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ nodes: mp.nodes, links: mp.links, rail: mp.rail, view: mp.view, nextId: mp.nextId, planId: mp.planId, planName: mp.planName, owner: mp.owner })); } catch { /* storage unavailable */ }
}
function mpLoad() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (d) Object.assign(mp, { nodes: d.nodes ?? [], links: d.links ?? [], rail: [120, 240, 480].includes(d.rail) ? d.rail : 120, view: d.view ?? mp.view, nextId: d.nextId ?? 1, planId: d.planId ?? null, planName: d.planName ?? "", owner: d.owner ?? "" });
  } catch { /* ignore broken data */ }
}

// The draft in the browser belongs to the logged-in user; if a different user logs in (or if the user logs out),
// the draft is discarded. A draft with no owner (created while logged out) is claimed by the user who logs in.
function mpSwitchUser(login) {
  if (mp.owner && mp.owner !== login) Object.assign(mp, { nodes: [], links: [], nextId: 1, planId: null, planName: "", sel: null, place: null, drag: null, pending: null });
  mp.owner = login;
  mpSave();
}

// Only the layout is saved; the view (zoom/position) is not part of the plan
const mpPlanData = () => JSON.stringify({ nodes: mp.nodes, links: mp.links, rail: mp.rail, nextId: mp.nextId });

async function mpSavePlan(asNew) {
  const name = $("#m-name").value.trim();
  if (!name) return toast(t("planner.nameRequired"));
  mp.planName = name;
  const body = { name, data: mpPlanData() };
  const saved = mp.planId && !asNew ? await api("PUT", `/manual-plans/${mp.planId}`, body) : await api("POST", "/manual-plans", body);
  mp.planId = saved.id;
  db.manualPlans = await api("GET", "/manual-plans");
  mpSave();
  renderManual();
  toast(t("planner.saved"), true);
}

function mpLoadPlan() {
  const p = db.manualPlans.find((x) => x.id === Number($("#m-saved").value));
  if (!p) return;
  let d;
  try { d = JSON.parse(p.data); } catch { return toast(t("err.invalid")); }
  Object.assign(mp, { nodes: d.nodes ?? [], links: d.links ?? [], rail: [120, 240, 480].includes(d.rail) ? d.rail : 120, nextId: d.nextId ?? 1, planId: p.id, planName: p.name, sel: null, place: null, drag: null, pending: null });
  mpSave();
  renderManual();
}

async function mpDeletePlan() {
  if (!mp.planId || !confirm(t("planner.deleteConfirm"))) return;
  await api("DELETE", `/manual-plans/${mp.planId}`);
  mp.planId = null;
  db.manualPlans = await api("GET", "/manual-plans");
  mpSave();
  renderManual();
}

function mpNewPlan() {
  if (mp.nodes.length && !confirm(t("manual.newConfirm"))) return;
  Object.assign(mp, { nodes: [], links: [], nextId: 1, planId: null, planName: "", sel: null, place: null, drag: null, pending: null });
  mpSave();
  renderManual();
}

function mpTemplateData() {
  const ids = new Set(mpSelected()), nodes = mp.nodes.filter((n) => ids.has(n.id));
  if (!nodes.length) return null;
  const x = Math.min(...nodes.map((n) => n.x)), y = Math.min(...nodes.map((n) => n.y));
  return { nodes: nodes.map((n) => ({ ...n, x: n.x - x, y: n.y - y })),
    links: mp.links.filter((l) => ids.has(l.from) && ids.has(l.to)).map((l) => ({ ...l })) };
}

function mpValidTemplate(template) {
  if (!template || typeof template.name !== "string" || !Array.isArray(template.nodes) || !template.nodes.length || !Array.isArray(template.links)) return false;
  const ids = new Set();
  for (const n of template.nodes) {
    if (!n || typeof n !== "object" || !Number.isSafeInteger(n.id) || ids.has(n.id) || !buildingById(n.bid) ||
        ![n.x, n.y].every(Number.isFinite) || ![n.w, n.h, n.rot].every(Number.isSafeInteger) || n.rot < 0 || n.rot > 3 || n.w <= 0 || n.h <= 0 ||
        (n.bp != null && !mpBps(n.bid).some((bp) => bp.id === n.bp))) return false;
    ids.add(n.id);
  }
  return template.links.every((l) => {
    if (!l || typeof l !== "object") return false;
    const from = template.nodes.find((n) => n.id === l.from), to = template.nodes.find((n) => n.id === l.to);
    if (!from || !to || from.id === to.id) return false;
    const a = mpPorts(from).find((p) => p.kind === (l.fromKind ?? "out") && p.idx === (l.fromIdx ?? 0));
    const b = mpPorts(to).find((p) => p.kind === (l.toKind ?? "in") && p.idx === (l.toIdx ?? l.idx ?? 0));
    return !!a && !!b;
  });
}

async function mpSaveTemplate() {
  const data = mpTemplateData(), name = $("#m-template-name").value.trim();
  if (!data) return toast(t("manual.selectNodes"));
  if (!name || name.length > 200) return toast(t("planner.nameRequired"));
  if (db.manualTemplates.some((template) => template?.name === name)) return toast(t("manual.templateExists"));
  const templates = [...db.manualTemplates, { name, ...data }];
  await api("PUT", "/settings", { manualTemplates: templates });
  db.manualTemplates = templates;
  $("#m-template-name").value = "";
  mpRenderTemplates(templates.length - 1);
  toast(t("planner.saved"), true);
}

function mpRenderTemplates(selected = Number($("#m-templates").value || 0)) {
  const select = $("#m-templates");
  select.innerHTML = db.manualTemplates.map((template, i) => `<option value="${i}">${esc(template?.name ?? t("manual.invalidTemplate"))}</option>`).join("");
  if (db.manualTemplates[selected]) select.value = String(selected);
  mpToolbar();
}

function mpPlaceTemplate() {
  const template = db.manualTemplates[Number($("#m-templates").value)];
  if (!mpValidTemplate(template)) return toast(t("manual.invalidTemplate"));
  mp.place = { template };
  mp.sel = null;
  mp.pending = null;
  mpRender();
}

async function mpDeleteTemplate() {
  const index = Number($("#m-templates").value), template = db.manualTemplates[index];
  if (index < 0 || index >= db.manualTemplates.length || !confirm(t("common.deleteConfirm", { name: template?.name ?? t("manual.invalidTemplate") }))) return;
  const templates = db.manualTemplates.filter((_, i) => i !== index);
  await api("PUT", "/settings", { manualTemplates: templates });
  db.manualTemplates = templates;
  mpRenderTemplates();
}

const rotPoint = (rot, x, y, w, h) => [[x, y], [h - y, x], [w - x, h - y], [y, w - x]][rot];
const rotVec = (rot, x, y) => [[x, y], [-y, x], [-x, -y], [y, -x]][rot];

function mpPorts(n) {
  if (buildingById(n.bid)?.category === "transport") return mpFreePorts(n);
  const bp = db.blueprints.find((b) => b.id === n.bp);
  if (!bp) return [];
  const [dw, dh] = mpDims(n);
  const mk = (kind, idx, item, amount, lx, ly, vx, vy) => {
    const [px, py] = rotPoint(n.rot, lx, ly, n.w, n.h);
    const [nx, ny] = rotVec(n.rot, vx, vy);
    return { node: n.id, kind, idx, item, amount, x: n.x + px, y: n.y + py, nx, ny, dw, dh };
  };
  const count = Math.max(0, ...mpBps(n.bid).map((b) => (b.inputs ?? []).length));
  const spacing = Math.min(0.35, n.w / (count + 1));
  const ports = Array.from({ length: count }, (_, i) =>
    mk("in", i, null, null, n.w / 2 + (i - (count - 1) / 2) * spacing, 0, 0, 1));
  ports.push(mk("out", 0, bp.output_item_id, bp.output_amount, n.w / 2, n.h, 0, -1));
  return ports;
}
const mpPort = (nodeId, kind, idx) => { const n = mpNode(nodeId); return n && mpPorts(n).find((p) => p.kind === kind && p.idx === idx); };

function mpFreePorts(n) {
  const counts = parsePorts(buildingById(n.bid)?.ports);
  if (!counts) return [];
  if (counts.layout === "circle") {
    // Keep the original side/index IDs so saved roundabout links remain valid.
    const diagonal = Math.SQRT1_2, radius = Math.min(n.w, n.h) / 2;
    const vectors = [[0, -1], [diagonal, -diagonal], [1, 0], [diagonal, diagonal],
      [0, 1], [-diagonal, diagonal], [-1, 0], [-diagonal, -diagonal]];
    return vectors.map(([vx, vy], i) => {
      const lx = n.w / 2 + vx * radius, ly = n.h / 2 + vy * radius;
      const [px, py] = rotPoint(n.rot, lx, ly, n.w, n.h);
      const [nx, ny] = rotVec(n.rot, -vx, -vy);
      // Extend the radial lead past the rectangular routing obstacle.
      const exit = Math.max(16, Math.min(
        vx ? ((vx > 0 ? n.w - lx : lx) * CELL + 10) / Math.abs(vx) : Infinity,
        vy ? ((vy > 0 ? n.h - ly : ly) * CELL + 10) / Math.abs(vy) : Infinity));
      return { node: n.id, kind: PORT_SIDES[Math.floor(i / 2)], idx: i % 2, x: n.x + px, y: n.y + py, nx, ny, exit };
    });
  }
  const ports = [];
  for (const side of PORT_SIDES) {
    for (let i = 0; i < counts[side]; i++) {
      const f = (i + 0.5) / counts[side];
      const [lx, ly, vx, vy] = { top: [f * n.w, 0, 0, 1], bottom: [f * n.w, n.h, 0, -1], left: [0, f * n.h, 1, 0], right: [n.w, f * n.h, -1, 0] }[side];
      const [px, py] = rotPoint(n.rot, lx, ly, n.w, n.h);
      const [nx, ny] = rotVec(n.rot, vx, vy);
      ports.push({ node: n.id, kind: side, idx: i, x: n.x + px, y: n.y + py, nx, ny });
    }
  }
  return ports;
}

const mpEnds = (l) => [
  mpPort(l.from, l.fromKind ?? "out", l.fromIdx ?? 0),
  mpPort(l.to, l.toKind ?? "in", l.toIdx ?? l.idx ?? 0),
];
const mpPortKey = (p) => `${p.node}:${p.kind}:${p.idx}`;
const mpRail = (l) => [120, 240, 480].includes(l.speed) ? l.speed : 120;

function mpDirections(n, links) {
  const ports = mpPorts(n), directions = new Map();
  for (const l of links) {
    const [a, b] = mpEnds(l);
    if (!a || !b) continue;
    for (const [p, dir] of [[a, "out"], [b, "in"]]) {
      if (p.node !== n.id) continue;
      const key = mpPortKey(p);
      if (directions.has(key)) return null;
      directions.set(key, dir);
    }
  }
  const counts = parsePorts(buildingById(n.bid)?.ports);
  if (!counts) return directions;
  const sides = PORT_SIDES.filter((side) => counts[side]);
  const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" };
  if (sides.length === 2 && opposite[sides[0]] === sides[1]) {
    if (counts[sides[0]] === counts[sides[1]]) {
      for (const p of ports) {
        const dir = directions.get(mpPortKey(p));
        if (!dir) continue;
        const otherKey = `${n.id}:${opposite[p.kind]}:${p.idx}`;
        const other = directions.get(otherKey);
        if (other === dir) return null;
        if (!other) directions.set(otherKey, dir === "in" ? "out" : "in");
      }
    } else {
      const sideDirs = sides.map((side) => new Set(ports.filter((p) => p.kind === side).map((p) => directions.get(mpPortKey(p))).filter(Boolean)));
      if (sideDirs.some((s) => s.size > 1) || (sideDirs[0].size && sideDirs[1].size && [...sideDirs[0]][0] === [...sideDirs[1]][0])) return null;
      const first = [...sideDirs[0]][0] ?? (sideDirs[1].size ? ([...sideDirs[1]][0] === "in" ? "out" : "in") : null);
      if (first) for (const p of ports) directions.set(mpPortKey(p), p.kind === sides[0] ? first : first === "in" ? "out" : "in");
    }
  } else if (ports.length > 1 && directions.size === ports.length && new Set(directions.values()).size === 1) return null;
  return directions;
}

function mpLinkValid(link, links) {
  const [a, b] = mpEnds(link);
  if (!a || !b || a.node === b.node || a.kind === "in" || b.kind === "out") return false;
  if (!mpDirectMatches(a, b)) return false;
  const all = [...links, link];
  for (const p of [a, b]) {
    const n = mpNode(p.node);
    if (!mpDirections(n, all)) return false;
  }
  return true;
}

function mpDirectMatches(a, b) {
  if (a.kind !== "out" || b.kind !== "in") return true;
  const bp = db.blueprints.find((entry) => entry.id === mpNode(b.node)?.bp);
  return !!bp?.inputs?.some((input) => input.item_id === a.item);
}

function mpTransportPasses(n, input, output) {
  const counts = parsePorts(buildingById(n.bid)?.ports);
  const sides = PORT_SIDES.filter((s) => counts?.[s]);
  const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" };
  if (sides.length === 2 && opposite[sides[0]] === sides[1]) {
    return output.kind === opposite[input.kind] && (counts[input.kind] !== counts[output.kind] || input.idx === output.idx);
  }
  return mpPortKey(input) !== mpPortKey(output);
}

let mpNetworkCache = null;
function mpNetwork() {
  const key = JSON.stringify([mp.nodes, mp.links]);
  if (mpNetworkCache?.key === key && mpNetworkCache.blueprints === db.blueprints && mpNetworkCache.buildings === db.buildings) return mpNetworkCache.value;
  const value = mpComputeNetwork();
  mpNetworkCache = { key, blueprints: db.blueprints, buildings: db.buildings, value };
  return value;
}

// Allocate demand in node order, then reduce production when its inputs are unavailable.
function mpComputeNetwork() {
  const edges = mp.links.map((l) => ({ l, ends: mpEnds(l) })).filter((e) => e.ends[0] && e.ends[1]);
  const producers = mp.nodes.map((n) => ({ n, bp: db.blueprints.find((b) => b.id === n.bp) }))
    .filter(({ n, bp }) => bp && buildingById(n.bid)?.category !== "transport")
    .map(({ n, bp }) => ({ n, item: bp.output_item_id, amount: bp.output_amount }));
  const shortest = (source, target, remaining) => {
    const queue = [{ node: source.id, incoming: null, dist: 0, path: [] }], best = new Map();
    while (queue.length) {
      queue.sort((a, b) => a.dist - b.dist);
      const state = queue.shift(), key = state.incoming ? mpPortKey(state.incoming) : `${state.node}:start`;
      if (best.has(key) && best.get(key) <= state.dist) continue;
      best.set(key, state.dist);
      if (state.node === target.id) return state;
      const n = mpNode(state.node);
      for (const { l, ends: [a, b] } of edges) {
        if (a.node !== state.node) continue;
        if (remaining && remaining.get(l.id) <= 1e-9) continue;
        if (state.incoming && (buildingById(n.bid)?.category !== "transport" || !mpTransportPasses(n, state.incoming, a))) continue;
        queue.push({ node: b.node, incoming: b, dist: state.dist + Math.hypot(a.x - b.x, a.y - b.y), path: [...state.path, l.id] });
      }
    }
    return null;
  };
  const allocate = (limited, rates) => {
    const loads = new Map(mp.links.map((l) => [l.id, 0]));
    const remaining = limited ? new Map(mp.links.map((l) => [l.id, mpRail(l)])) : null;
    const supplies = producers.map((s) => ({ ...s, remaining: rates?.get(s.n.id) ?? s.amount }));
    const delivered = new Map(), missing = new Set();
    for (const n of mp.nodes) {
      const bp = db.blueprints.find((b) => b.id === n.bp);
      if (!bp || buildingById(n.bid)?.category === "transport") continue;
      for (const input of bp.inputs ?? []) {
        let demand = input.amount;
        while (demand > 1e-9) {
          const options = supplies.filter((s) => s.item === input.item_id && s.n.id !== n.id && s.remaining > 1e-9)
            .map((s) => ({ supply: s, route: shortest(s.n, n, remaining) })).filter((x) => x.route)
            .sort((a, b) => a.route.dist - b.route.dist || a.supply.n.id - b.supply.n.id);
          if (!options.length) break;
          const { supply, route } = options[0];
          const amount = Math.min(demand, supply.remaining, ...route.path.map((id) => remaining?.get(id) ?? Infinity));
          for (const id of route.path) {
            loads.set(id, loads.get(id) + amount);
            if (remaining) remaining.set(id, remaining.get(id) - amount);
          }
          supply.remaining -= amount;
          demand -= amount;
        }
        delivered.set(`${n.id}:${input.item_id}`, input.amount - demand);
        if (demand > 1e-9) missing.add(n.id);
      }
    }
    return { loads, delivered, missing };
  };
  const requested = allocate(false), rates = new Map(producers.map((p) => [p.n.id, p.amount]));
  let actual;
  for (let iteration = 0; iteration < 100; iteration++) {
    actual = allocate(true, rates);
    let changed = false;
    for (const producer of producers) {
      const bp = db.blueprints.find((b) => b.id === producer.n.bp);
      const ratio = Math.min(1, ...(bp.inputs ?? []).filter((input) => input.amount > 0)
        .map((input) => (actual.delivered.get(`${producer.n.id}:${input.item_id}`) ?? 0) / input.amount));
      const next = Math.min(rates.get(producer.n.id), producer.amount * ratio);
      if (rates.get(producer.n.id) - next > 1e-8) changed = true;
      rates.set(producer.n.id, next);
    }
    if (!changed) break;
    if (iteration === 99) actual = allocate(true, rates);
  }
  const shortage = new Set();
  for (const id of actual.missing) {
    const queue = [{ node: id, output: null }], seen = new Set();
    while (queue.length) {
      const state = queue.shift(), key = state.output ? mpPortKey(state.output) : `${state.node}:target`;
      if (seen.has(key)) continue;
      seen.add(key);
      const n = mpNode(state.node);
      for (const { l, ends: [a, b] } of edges) {
        if (b.node !== state.node) continue;
        if (state.output && (buildingById(n.bid)?.category !== "transport" || !mpTransportPasses(n, b, state.output))) continue;
        shortage.add(l.id);
        if (buildingById(mpNode(a.node)?.bid)?.category === "transport") queue.push({ node: a.node, output: a });
      }
    }
  }
  return { loads: requested.loads, delivered: actual.delivered, shortage };
}
const mpLoads = () => mpNetwork().loads;

function mpNodesOverlap(n, o) {
  const [w, h] = mpDims(n);
  const [ow, oh] = mpDims(o), epsilon = 1e-9;
  return n.x < o.x + ow - epsilon && o.x < n.x + w - epsilon && n.y < o.y + oh - epsilon && o.y < n.y + h - epsilon;
}

function mpOverlaps(n, ignoreId) {
  return mp.nodes.some((o) => {
    if (o.id === ignoreId) return false;
    return mpNodesOverlap(n, o);
  });
}

const mpSnap = (value) => mp.snap ? Math.round(value) : value;

function mpToWorld(e) {
  const r = $("#m-svg").getBoundingClientRect();
  return { x: (e.clientX - r.left - mp.view.x) / mp.view.k / CELL, y: (e.clientY - r.top - mp.view.y) / mp.view.k / CELL };
}

function mpGhost() {
  if (!mp.place || mp.place.template) return null;
  const b = buildingById(mp.place.bid);
  const [w, h] = sizesOf(b)[mp.place.size] ?? [1, 1];
  const n = { id: 0, bid: b.id, bp: mp.place.bp ?? mpDefaultBp(b.id), w, h, rot: mp.place.rot, x: 0, y: 0 };
  const [dw, dh] = mpDims(n);
  n.x = mpSnap(mp.mouse.x - dw / 2);
  n.y = mpSnap(mp.mouse.y - dh / 2);
  return n;
}

function mpTemplateGhosts() {
  const template = mp.place?.template;
  if (!template) return [];
  const maxX = Math.max(...template.nodes.map((n) => n.x + mpDims(n)[0]));
  const maxY = Math.max(...template.nodes.map((n) => n.y + mpDims(n)[1]));
  const x = mpSnap(mp.mouse.x - maxX / 2), y = mpSnap(mp.mouse.y - maxY / 2);
  return template.nodes.map((n) => ({ ...n, x: n.x + x, y: n.y + y }));
}

function mpInsertTemplate(ghosts) {
  const overlap = ghosts.some((n, i) => {
    return mpOverlaps(n) || ghosts.slice(i + 1).some((other) => mpNodesOverlap(n, other));
  });
  if (overlap) { toast(t("manual.overlap")); return false; }
  let nextId = mp.nextId;
  const ids = new Map(), nodes = ghosts.map((n) => {
    const id = nextId++;
    ids.set(n.id, id);
    return { ...n, id };
  });
  const links = mp.place.template.links.map((l) => ({ ...l, id: nextId++, from: ids.get(l.from), to: ids.get(l.to) }));
  mp.nodes.push(...nodes);
  const accepted = [...mp.links];
  for (const link of links) {
    if (!mpLinkValid(link, accepted)) {
      mp.nodes.splice(mp.nodes.length - nodes.length, nodes.length);
      toast(t("manual.invalidTemplate"));
      return false;
    }
    accepted.push(link);
  }
  mp.links.push(...links);
  mp.nextId = nextId;
  mpSetNodes(nodes.map((n) => n.id));
  mpSave();
  return true;
}

function mpRouteGraph(nodes, pairs) {
  const obstacles = nodes.map((n) => {
    const [w, h] = mpDims(n);
    return { left: n.x * CELL - 8, right: (n.x + w) * CELL + 8, top: n.y * CELL - 8, bottom: (n.y + h) * CELL + 8 };
  });
  const ends = pairs.flat().map((p) => ({ x: p.x * CELL - p.nx * (p.exit ?? 16), y: p.y * CELL - p.ny * (p.exit ?? 16) }));
  return makeRouteGraph([...obstacles.flatMap((o) => [o.left, o.right]), ...ends.map((p) => p.x)],
    [...obstacles.flatMap((o) => [o.top, o.bottom]), ...ends.map((p) => p.y)], obstacles);
}

function mpLine(a, b, graph) {
  const d = 60 / CELL * 1;
  const c1 = [a.x - a.nx * d, a.y - a.ny * d], c2 = [b.x - b.nx * d, b.y - b.ny * d];
  const P = (p) => `${p[0] * CELL},${p[1] * CELL}`;
  if (mp.edgeStyle === "bezier") {
    const dx = b.x - a.x || (b.y === a.y ? -a.nx : 0), dy = b.y - a.y || (b.x === a.x ? -a.ny : 0);
    return { d: `M${P([a.x, a.y])} C${P(c1)} ${P(c2)} ${P([b.x, b.y])}`,
      x: ((a.x + b.x) / 2 - (a.nx + b.nx) * d * 3 / 8) * CELL,
      y: ((a.y + b.y) / 2 - (a.ny + b.ny) * d * 3 / 8) * CELL,
      angle: Math.atan2(dy, dx) * 180 / Math.PI };
  }
  const start = { x: a.x * CELL, y: a.y * CELL }, end = { x: b.x * CELL, y: b.y * CELL };
  const from = { x: start.x - a.nx * (a.exit ?? 16), y: start.y - a.ny * (a.exit ?? 16) };
  const to = { x: end.x - b.nx * (b.exit ?? 16), y: end.y - b.ny * (b.exit ?? 16) };
  let middle;
  if (mp.edgeStyle === "auto") middle = routeGraphPath(graph, from, to);
  else if (a.nx && b.nx) {
    const x = (from.x + to.x) / 2;
    middle = [from, { x, y: from.y }, { x, y: to.y }, to];
  } else if (a.ny && b.ny) {
    const y = (from.y + to.y) / 2;
    middle = [from, { x: from.x, y }, { x: to.x, y }, to];
  } else middle = [from, a.nx ? { x: to.x, y: from.y } : { x: from.x, y: to.y }, to];
  const points = [start, ...middle, end].filter((p, i, all) => !i || p.x !== all[i - 1].x || p.y !== all[i - 1].y);
  let path = `M${start.x},${start.y}`, cursor = start, longest = 0, label = { x: start.x, y: start.y, angle: 0 };
  const lineTo = (p) => {
    const length = Math.hypot(p.x - cursor.x, p.y - cursor.y);
    if (length > longest) {
      longest = length;
      label = { x: (cursor.x + p.x) / 2, y: (cursor.y + p.y) / 2, angle: Math.atan2(p.y - cursor.y, p.x - cursor.x) * 180 / Math.PI };
    }
    path += ` L${p.x},${p.y}`;
    cursor = p;
  };
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1], point = points[i], next = points[i + 1];
    if (mp.edgeStyle === "orthogonal") { lineTo(point); continue; }
    const radius = Math.min(mp.edgeStyle === "auto" ? 8 : 12, Math.hypot(point.x - prev.x, point.y - prev.y) / 2, Math.hypot(next.x - point.x, next.y - point.y) / 2);
    const prevLength = Math.hypot(prev.x - point.x, prev.y - point.y), nextLength = Math.hypot(next.x - point.x, next.y - point.y);
    const before = { x: point.x + (prev.x - point.x) / prevLength * radius, y: point.y + (prev.y - point.y) / prevLength * radius };
    const after = { x: point.x + (next.x - point.x) / nextLength * radius, y: point.y + (next.y - point.y) / nextLength * radius };
    lineTo(before);
    path += mp.edgeStyle === "auto" ? ` L${after.x},${after.y}` : ` Q${point.x},${point.y} ${after.x},${after.y}`;
    cursor = after;
  }
  lineTo(end);
  return { d: path, ...label, length: longest };
}

function mpNodeSvg(n, ghost, bad, network) {
  const b = buildingById(n.bid);
  const [w, h] = mpDims(n);
  const px = w * CELL, py = h * CELL, x = n.x * CELL, y = n.y * CELL;
  const bp = db.blueprints.find((q) => q.id === n.bp);
  const sel = mpSelected().includes(n.id);
  const ports = mpPorts(n), inputPorts = ports.filter((p) => p.kind === "in"), output = ports.find((p) => p.kind === "out");
  const inputs = bp?.inputs ?? [];
  const horizontal = n.rot % 2 === 0;
  const widths = inputs.map((input) => Math.max(34, 24 + fmt(input.amount).length * 6));
  const gap = 4, portGap = 12;
  const length = horizontal ? widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, inputs.length - 1)
    : inputs.length * 20 + gap * Math.max(0, inputs.length - 1);
  const depth = horizontal ? 20 : Math.max(0, ...widths);
  const scale = inputs.length ? Math.min(1, Math.max(1, (horizontal ? px : py) - 16) / length,
    Math.max(1, horizontal ? py / 2 - portGap : (px - 48) / 2) / depth) : 1;
  const inputMargin = inputs.length && inputPorts.length ? portGap + depth * scale + 4 : 36;
  const PORT_MARGIN = 36, PAD = 8, LABEL_H = 16;
  const outputWidth = output ? Math.max(34, 24 + fmt(output.amount).length * 6) : 0;
  const outputScale = output && !horizontal ? Math.min(1, Math.max(1, (px - 48) / 2) / outputWidth) : 1;
  const outputMargin = output && !horizontal ? portGap + outputWidth * outputScale + 4 : PORT_MARGIN;
  const left = n.rot === 3 ? inputMargin : n.rot === 1 ? outputMargin : PAD;
  const right = n.rot === 1 ? inputMargin : n.rot === 3 ? outputMargin : PAD;
  const top = n.rot === 0 ? inputMargin : n.rot === 2 ? PORT_MARGIN : PAD;
  const bottom = n.rot === 2 ? inputMargin : n.rot === 0 ? PORT_MARGIN : PAD;
  const areaW = px - left - right, areaH = py - top - bottom;
  const labelWidth = Math.max(0, areaW), maxChars = bp ? Math.floor(labelWidth / 6) : Math.max(4, Math.floor(px / 6));
  const throughput = b?.throughput != null ? t("graph.perMin", { amount: fmt(b.throughput) }) : "";
  const baseName = !bp && throughput ? throughput : bp?.name ?? b?.name ?? "?";
  const name = !bp && throughput ? throughput : !maxChars ? "" : baseName.length > maxChars ? baseName.slice(0, maxChars - 1) + "…" : baseName;
  const iconSize = Math.max(16, Math.min(areaW, areaH - LABEL_H));
  const blockH = iconSize + LABEL_H;
  const centerX = x + left + areaW / 2, iconY = y + top + areaH / 2 - blockH / 2;
  const choices = mpBps(n.bid);
  let s = `<g class="mnode${sel ? " sel" : ""}${ghost ? " ghost" : ""}${bad ? " bad" : ""}" data-node="${n.id}">
    <title>${esc(b?.name)} (${n.w}*${n.h})${throughput ? " · " + esc(throughput) : ""}</title>
    <rect x="${x}" y="${y}" width="${px}" height="${py}" rx="4"/>
    ${iconSvg(b?.icon, b?.name, centerX - iconSize / 2, iconY, iconSize, "buildings")}
    ${!ghost && choices.length ? `<svg x="${x + left}" y="${iconY + iconSize}" width="${labelWidth}" height="${LABEL_H}" overflow="hidden">
      <foreignObject width="${labelWidth}" height="${LABEL_H}">
        <button xmlns="http://www.w3.org/1999/xhtml" class="m-blueprint-select" type="button" data-node-blueprint="${n.id}" aria-label="${esc(t("manual.blueprint"))}: ${esc(bp?.name ?? t("manual.chooseBuilding"))}" title="${esc(bp?.name ?? t("manual.blueprint"))}" aria-haspopup="menu" aria-expanded="false"><span>${esc(bp?.name ?? t("manual.chooseBuilding"))}</span><span aria-hidden="true">▾</span></button>
      </foreignObject>
    </svg>` : bp ? `<svg x="${x + left}" y="${iconY + iconSize}" width="${labelWidth}" height="${LABEL_H}" overflow="hidden">
      <title>${esc(baseName)}</title>
      <text x="${labelWidth / 2}" y="12" text-anchor="middle" class="mlabel">${esc(name)}</text>
    </svg>` : `<text x="${centerX}" y="${iconY + iconSize + 12}" text-anchor="middle" class="mlabel">${esc(name)}</text>`}`;
  for (const p of ports) {
    const it = itemById(p.item);
    const cx = p.x * CELL, cy = p.y * CELL;
    const transport = b?.category === "transport";
    const direction = transport ? mpDirections(n, mp.links)?.get(mpPortKey(p)) ?? "free" : p.kind;
    const sideLength = p.kind === "top" || p.kind === "bottom" ? n.w : n.h;
    const radius = transport ? Math.min(8, sideLength * CELL / parsePorts(b.ports)[p.kind] * 0.34)
      : p.kind === "in" ? Math.min(8, CELL * Math.min(0.35, n.w / ports.length) * 0.45) : 8;
    const title = p.kind === "out" ? `${it?.name ?? ""} (${fmt(p.amount)}/min)` : t("manual.anyItem");
    s += `<g class="mport ${direction}" data-port="${p.node}:${p.kind}:${p.idx}"><title>${esc(title)}</title>
      <circle cx="${cx}" cy="${cy}" r="${radius}"/>
      </g>`;
  }
  if (bp && b?.category !== "transport") {
    let offset = 0;
    if (inputPorts.length) for (const [i, input] of inputs.entries()) {
      const item = itemById(input.item_id), width = widths[i];
      const bx = horizontal ? x + (px - length * scale) / 2 + offset * scale
        : n.rot === 1 ? x + px - portGap - width * scale : x + portGap;
      const by = horizontal ? n.rot === 0 ? y + portGap : y + py - portGap - 20 * scale
        : y + (py - length * scale) / 2 + offset * scale;
      offset += (horizontal ? width : 20) + gap;
      const delivered = network?.delivered.get(`${n.id}:${input.item_id}`) ?? 0;
      const ok = delivered + 1e-9 >= input.amount;
      s += `<g class="mitem ${ok ? "available" : "missing"}" transform="translate(${bx} ${by}) scale(${scale})"><title>${esc(item?.name)}: ${esc(t("manual.delivered", { delivered: fmt(delivered), needed: fmt(input.amount) }))}</title>
        <rect x="0" y="0" width="${width}" height="20" rx="3"/>${iconSvg(item?.icon, item?.name, 2, 2, 16)}
        <text x="20" y="14">${esc(fmt(input.amount))}</text></g>`;
    }
    if (output) {
      const item = itemById(output.item), ix = output.x * CELL + output.nx * 24 - 8, iy = output.y * CELL + output.ny * 24 - 8;
      if (!horizontal) {
        const bx = output.nx < 0 ? output.x * CELL - portGap - outputWidth * outputScale : output.x * CELL + portGap;
        const by = output.y * CELL - 10 * outputScale;
        s += `<g class="mitem output" transform="translate(${bx} ${by}) scale(${outputScale})"><title>${esc(item?.name)} (${esc(fmt(output.amount))}/min)</title>
          <svg width="${outputWidth}" height="20" overflow="hidden">${iconSvg(item?.icon, item?.name, 2, 2, 16)}<text x="20" y="14">${esc(fmt(output.amount))}</text></svg></g>`;
      } else {
        s += `<g class="mitem output"><title>${esc(item?.name)} (${esc(fmt(output.amount))}/min)</title>
          ${iconSvg(item?.icon, item?.name, ix, iy, 16)}<text x="${ix + 18}" y="${iy + 12}">${esc(fmt(output.amount))}</text></g>`;
      }
    }
  }
  return s + "</g>";
}

function mpRender() {
  const host = $("#m-svg");
  if (!host) return;
  const v = mp.view;
  let s = `<defs>${gridSvg("m", CELL, v, mp.grid)}</defs>
    <rect width="100%" height="100%" fill="url(#m-grid)"/><rect width="100%" height="100%" fill="url(#m-grid5)"/>
    <g transform="translate(${v.x} ${v.y}) scale(${v.k})">`;
  const network = mpNetwork(), ghosts = mpTemplateGhosts();
  const links = mp.links.map((link) => ({ link, ends: mpEnds(link) })).filter(({ ends: [a, b] }) => a && b);
  const previews = ghosts.length ? mp.place.template.links.map((l) => {
    const from = ghosts.find((n) => n.id === l.from), to = ghosts.find((n) => n.id === l.to);
    const a = from && mpPorts(from).find((p) => p.kind === (l.fromKind ?? "out") && p.idx === (l.fromIdx ?? 0));
    const b = to && mpPorts(to).find((p) => p.kind === (l.toKind ?? "in") && p.idx === (l.toIdx ?? l.idx ?? 0));
    return [a, b];
  }).filter(([a, b]) => a && b) : [];
  const pending = mp.drag?.type === "connect" ? mp.drag.port : mp.pending;
  const pendingEnds = pending ? [pending, { x: mp.mouse.x, y: mp.mouse.y, nx: -pending.nx, ny: -pending.ny }] : null;
  const pairs = [...links.map(({ ends }) => ends), ...previews, ...(pendingEnds ? [pendingEnds] : [])];
  const graph = mp.edgeStyle === "auto" && pairs.length ? mpRouteGraph([...mp.nodes, ...ghosts], pairs) : null;
  for (const { link: l, ends: [a, b] } of links) {
    const sel = mp.sel?.type === "l" && mp.sel.id === l.id;
    const speed = mpRail(l), load = network.loads.get(l.id) ?? 0;
    const geometry = mpLine(a, b, graph);
    const count = speed === 480 ? 3 : speed === 240 ? 2 : 1;
    const length = geometry.length ?? Math.hypot(b.x - a.x, b.y - a.y) * CELL;
    const scale = Math.min(1, Math.max(0.3, length * 0.7 / (count * 10)));
    const bad = load > speed + 1e-9 || network.shortage.has(l.id);
    const title = t("manual.load", { load: fmt(load), speed: fmt(speed) }) + (network.shortage.has(l.id) ? ` · ${t("manual.shortage")}` : "");
    s += `<path class="mlink-hit" data-link="${l.id}" d="${geometry.d}"><title>${esc(title)}</title></path><path class="mlink${sel ? " sel" : ""}${bad ? " overloaded" : ""}" d="${geometry.d}"/>
      <text class="mlink-label${bad ? " overloaded" : ""}" data-link="${l.id}" transform="translate(${geometry.x} ${geometry.y}) rotate(${geometry.angle}) scale(${scale})"><title>${esc(title)}</title>${"&gt;".repeat(count)}</text>`;
  }
  for (const n of mp.nodes) s += mpNodeSvg(n, false, false, network);
  const g = mpGhost();
  if (g) s += mpNodeSvg(g, true, mpOverlaps(g));
  for (const [a, b] of previews) s += `<path class="mlink pending" d="${mpLine(a, b, graph).d}"/>`;
  for (const n of ghosts) s += mpNodeSvg(n, true, mpOverlaps(n));
  if (pendingEnds) s += `<path class="mlink pending" d="${mpLine(...pendingEnds, graph).d}"/>`;
  if (mp.drag?.type === "select") {
    const { start } = mp.drag;
    const x = Math.min(start.x, mp.mouse.x), y = Math.min(start.y, mp.mouse.y);
    s += `<rect class="mselection" x="${x * CELL}" y="${y * CELL}" width="${Math.abs(start.x - mp.mouse.x) * CELL}" height="${Math.abs(start.y - mp.mouse.y) * CELL}"/>`;
  }
  host.innerHTML = s + "</g>";
  mpToolbar();
}

function mpToolbar() {
  const selectedBuilding = mp.place && buildingById(mp.place.bid);
  $("#m-building-selected").textContent = selectedBuilding ? ` · ${selectedBuilding.name}` : "";
  $("#m-building-list").querySelectorAll("[data-building]").forEach((button) => {
    const selected = Number(button.dataset.building) === mp.place?.bid;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  $("#m-template-save").disabled = !auth.user || !mpSelected().length;
  $("#m-template-place").disabled = !db.manualTemplates.length;
  $("#m-template-delete").disabled = !auth.user || !db.manualTemplates.length;
  $("#m-rail").value = String(mp.rail);
}

function mpCloseBlueprintMenu(restoreFocus = false) {
  const menu = $("#m-blueprint-options");
  if (menu.hidden) return;
  const trigger = $("#m-svg").querySelector(`[data-node-blueprint="${menu.dataset.node}"]`);
  menu.hidden = true;
  mpBlueprintEditing = false;
  trigger?.setAttribute("aria-expanded", "false");
  if (restoreFocus) trigger?.focus();
}

function mpOpenBlueprintMenu(trigger) {
  const menu = $("#m-blueprint-options"), n = mpNode(Number(trigger.dataset.nodeBlueprint));
  if (!n) return;
  if (!menu.hidden && menu.dataset.node === String(n.id)) { mpCloseBlueprintMenu(); return; }
  mpCloseBlueprintMenu();
  menu.dataset.node = String(n.id);
  menu.innerHTML = mpBps(n.bid).map((bp) => {
    const item = itemById(bp.output_item_id);
    return `<button type="button" role="menuitemradio" aria-checked="${bp.id === n.bp}" data-blueprint="${bp.id}"><span aria-hidden="true">${iconHtml(item?.icon, item?.name)}</span><span>${esc(bp.name)}</span></button>`;
  }).join("");
  menu.hidden = false;
  mpBlueprintEditing = true;
  trigger.setAttribute("aria-expanded", "true");
  const anchor = trigger.getBoundingClientRect(), rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(0, Math.min(anchor.right - rect.width, window.innerWidth - rect.width))}px`;
  menu.style.top = `${Math.max(0, anchor.bottom + rect.height <= window.innerHeight ? anchor.bottom : anchor.top - rect.height)}px`;
  (menu.querySelector('[aria-checked="true"]') ?? menu.querySelector("button"))?.focus();
}

function mpChooseBlueprint(nodeId, blueprintId) {
  const n = mpNode(nodeId);
  if (n && mpBps(n.bid).some((bp) => bp.id === blueprintId)) {
    const old = n.bp;
    n.bp = blueprintId;
    if (mp.links.some((l) => {
      const [a, b] = mpEnds(l);
      return a && b && (l.from === n.id || l.to === n.id) && !mpDirectMatches(a, b);
    })) { n.bp = old; toast(t("manual.mismatch")); }
    else { mpFixLinks(); mpSave(); }
  }
  mpCloseBlueprintMenu();
  mpRender();
  $("#m-svg").querySelector(`[data-node-blueprint="${nodeId}"]`)?.focus();
}

function mpFixLinks() {
  mp.links = mp.links.filter((l) => mpEnds(l).every(Boolean));
}

function mpSelect(sel) { mp.sel = sel; mpRender(); }

function mpRotate(dir) {
  if (mp.place?.template) return;
  if (mp.place) mp.place.rot = (mp.place.rot + dir + 4) % 4;
  else if (mp.sel?.type === "n") {
    const n = mpNode(mp.sel.id);
    const old = n.rot;
    n.rot = (n.rot + dir + 4) % 4;
    if (mpOverlaps(n, n.id)) { n.rot = old; toast(t("manual.overlap")); }
    mpSave();
  }
  mpRender();
}

function mpCycleSize() {
  if (mp.place?.template) return;
  if (mp.place) {
    const n = sizesOf(buildingById(mp.place.bid)).length;
    mp.place.size = (mp.place.size + 1) % Math.max(n, 1);
  } else if (mp.sel?.type === "n") {
    const n = mpNode(mp.sel.id);
    const sizes = sizesOf(buildingById(n.bid));
    if (sizes.length < 2) return;
    const i = sizes.findIndex((z) => z[0] === n.w && z[1] === n.h);
    const [w, h] = sizes[(i + 1) % sizes.length];
    const old = [n.w, n.h];
    [n.w, n.h] = [w, h];
    if (mpOverlaps(n, n.id)) { [n.w, n.h] = old; toast(t("manual.overlap")); }
    else { mpFixLinks(); mpSave(); }
  }
  mpRender();
}

let mpClipboard = null;

function mpCopy() {
  const n = mp.sel?.type === "n" ? mpNode(mp.sel.id) : null;
  if (!n) return;
  mpClipboard = { bid: n.bid, bp: n.bp, w: n.w, h: n.h, rot: n.rot };
  toast(t("manual.copied"), true);
}

function mpPaste() {
  if (!mpClipboard || !buildingById(mpClipboard.bid)) return;
  const size = sizesOf(buildingById(mpClipboard.bid)).findIndex((z) => z[0] === mpClipboard.w && z[1] === mpClipboard.h);
  mp.place = { bid: mpClipboard.bid, bp: mpClipboard.bp, size: Math.max(size, 0), rot: mpClipboard.rot };
  mp.sel = null;
  mpRender();
}

function mpDelete() {
  if (!mp.sel) return;
  if (mp.sel.type === "n" || mp.sel.type === "ns") {
    const selected = new Set(mpSelected());
    mp.nodes = mp.nodes.filter((n) => !selected.has(n.id));
    mp.links = mp.links.filter((l) => !selected.has(l.from) && !selected.has(l.to));
  } else mp.links = mp.links.filter((l) => l.id !== mp.sel.id);
  mp.sel = null;
  mpSave();
  mpRender();
}

function mpTryConnect(a, b) {
  const link = { id: mp.nextId, from: a.node, fromKind: a.kind, fromIdx: a.idx, to: b.node, toKind: b.kind, toIdx: b.idx, speed: mp.rail };
  if (!mpDirectMatches(a, b)) { toast(t("manual.mismatch")); return; }
  if (!mpLinkValid(link, mp.links)) { toast(t("manual.invalidConnection")); return; }
  mp.nextId++;
  mp.links.push(link);
  mpSave();
}

function mpReverse() {
  const l = mp.links.find((link) => mp.sel?.type === "l" && link.id === mp.sel.id);
  if (!l) return;
  const [a, b] = mpEnds(l);
  if (!a || !b) return;
  const reversed = { ...l, from: b.node, fromKind: b.kind, fromIdx: b.idx, to: a.node, toKind: a.kind, toIdx: a.idx };
  if (!mpLinkValid(reversed, mp.links.filter((link) => link !== l))) { toast(t("manual.invalidConnection")); return; }
  Object.assign(l, reversed);
  mpSave();
  mpRender();
}

function mpChangeRail(delta) {
  const l = mp.links.find((link) => mp.sel?.type === "l" && link.id === mp.sel.id);
  if (!l) return;
  const speeds = [120, 240, 480], index = speeds.indexOf(mpRail(l));
  l.speed = speeds[Math.max(0, Math.min(speeds.length - 1, index + delta))];
  mpSave();
  mpRender();
}

function mpCancelDrag() {
  if (mp.drag?.type === "move") {
    for (const pos of mp.drag.from) {
      const n = mpNode(pos.id);
      if (n) { n.x = pos.x; n.y = pos.y; }
    }
  }
  mp.drag = null;
}

function mpInit() {
  const svg = $("#m-svg");
  mpLoad();

  svg.addEventListener("mousedown", (e) => {
    if (e.target.closest("[data-node-blueprint]")) return;
    mp.mouse = mpToWorld(e);
    svg.focus();
    if (e.button === 2) return;
    const portEl = e.target.closest("[data-port]");
    const nodeEl = e.target.closest("[data-node]");
    if (e.button === 1) { mp.drag = { type: "pan", sx: e.clientX, sy: e.clientY, vx: mp.view.x, vy: mp.view.y }; e.preventDefault(); return; }
    if (mp.place) {
      if (mp.place.template) {
        mpInsertTemplate(mpTemplateGhosts());
        mpRender();
        return;
      }
      const g = mpGhost();
      if (mpOverlaps(g)) { toast(t("manual.overlap")); return; }
      const n = { ...g, id: mp.nextId++ };
      mp.nodes.push(n);
      mp.sel = { type: "n", id: n.id };
      mpSave();
      mpRender();
      return;
    }
    if (mp.pending) {
      if (portEl) {
        const [nid, kind, idx] = portEl.dataset.port.split(":");
        const port = mpPort(Number(nid), kind, Number(idx));
        if (port && mpPortKey(port) !== mpPortKey(mp.pending)) mpTryConnect(mp.pending, port);
      }
      mp.pending = null;
      mpRender();
      return;
    }
    if (e.shiftKey || ((e.ctrlKey || e.metaKey) && !nodeEl && !portEl && !e.target.dataset.link)) {
      mp.drag = { type: "select", start: { ...mp.mouse }, base: e.ctrlKey || e.metaKey ? mpSelected() : [] };
      e.preventDefault();
      mpRender();
      return;
    }
    if (portEl) {
      const [nid, kind, idx] = portEl.dataset.port.split(":");
      const port = mpPort(Number(nid), kind, Number(idx));
      if (port?.kind === "in") toast(t("manual.invalidConnection"));
      else if (port) mp.drag = { type: "connect", port };
    } else if (nodeEl) {
      const n = mpNode(Number(nodeEl.dataset.node));
      if (e.ctrlKey || e.metaKey) {
        const selected = mpSelected();
        mpSetNodes(selected.includes(n.id) ? selected.filter((id) => id !== n.id) : [...selected, n.id]);
      } else {
        if (!mpSelected().includes(n.id)) mpSetNodes([n.id]);
        mp.drag = { type: "move", start: { ...mp.mouse }, from: mpSelected().map((id) => ({ id, x: mpNode(id).x, y: mpNode(id).y })) };
      }
    } else if (e.target.dataset.link) {
      mp.sel = { type: "l", id: Number(e.target.dataset.link) };
    } else {
      mp.sel = null;
      mp.drag = { type: "pan", sx: e.clientX, sy: e.clientY, vx: mp.view.x, vy: mp.view.y };
    }
    mpRender();
  });

  window.addEventListener("mousemove", (e) => {
    if (mpBlueprintEditing || e.target?.closest?.("[data-node-blueprint]")) return;
    mp.mouse = mpToWorld(e);
    if (!mp.drag && !mp.place && !mp.pending) return;
    const d = mp.drag;
    if (d?.type === "pan") {
      mp.view.x = d.vx + e.clientX - d.sx;
      mp.view.y = d.vy + e.clientY - d.sy;
    } else if (d?.type === "move") {
      const dx = mpSnap(d.from[0].x + mp.mouse.x - d.start.x) - d.from[0].x;
      const dy = mpSnap(d.from[0].y + mp.mouse.y - d.start.y) - d.from[0].y;
      for (const pos of d.from) { const n = mpNode(pos.id); n.x = pos.x + dx; n.y = pos.y + dy; }
      d.bad = d.from.some((pos) => mpOverlaps(mpNode(pos.id), pos.id));
    }
    mpRender();
  });

  window.addEventListener("mouseup", (e) => {
    const d = mp.drag;
    if (!d) return;
    mp.drag = null;
    if (d.type === "move") {
      if (d.from.some((pos) => mpOverlaps(mpNode(pos.id), pos.id))) {
        for (const pos of d.from) { const n = mpNode(pos.id); n.x = pos.x; n.y = pos.y; }
        toast(t("manual.overlap"));
      }
    } else if (d.type === "select") {
      const x1 = Math.min(d.start.x, mp.mouse.x), x2 = Math.max(d.start.x, mp.mouse.x);
      const y1 = Math.min(d.start.y, mp.mouse.y), y2 = Math.max(d.start.y, mp.mouse.y);
      const ids = mp.nodes.filter((n) => {
        const [w, h] = mpDims(n);
        return n.x < x2 && n.x + w > x1 && n.y < y2 && n.y + h > y1;
      }).map((n) => n.id);
      mpSetNodes([...d.base, ...ids]);
    } else if (d.type === "connect") {
      const portEl = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-port]");
      if (portEl) {
        const [nid, kind, idx] = portEl.dataset.port.split(":");
        const port = mpPort(Number(nid), kind, Number(idx));
        if (port && mpPortKey(port) !== mpPortKey(d.port)) mpTryConnect(d.port, port);
        else if (port) mp.pending = d.port;
      }
    }
    mpSave();
    mpRender();
  });

  svg.addEventListener("contextmenu", (e) => { e.preventDefault(); if (mp.place || mp.pending) { mp.place = null; mp.pending = null; mpRender(); } });

  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    mpCloseBlueprintMenu();
    const r = svg.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const v = mp.view;
    const k = Math.min(4, Math.max(0.2, v.k * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    v.x = px - ((px - v.x) / v.k) * k;
    v.y = py - ((py - v.y) / v.k) * k;
    v.k = k;
    mpSave();
    mpRender();
  }, { passive: false });

  document.addEventListener("keydown", (e) => {
    if (!$("#m-blueprint-options").hidden) {
      if (e.key === "Escape") { e.preventDefault(); mpCloseBlueprintMenu(true); }
      return;
    }
    if ($("#tab-manual").hidden || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const key = e.key.toLowerCase();
    if (key === "x" && e.ctrlKey) { e.preventDefault(); mpCycleSize(); }
    else if (key === "c" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); mpCopy(); }
    else if (key === "v" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); mpPaste(); }
    else if (key === "r" && !e.ctrlKey && !e.metaKey) { e.preventDefault(); mpRotate(e.shiftKey ? -1 : 1); }
    else if (key === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); mpReverse(); }
    else if (["+", "=", "add"].includes(key) && !e.ctrlKey && !e.metaKey) { e.preventDefault(); mpChangeRail(1); }
    else if (["-", "_", "subtract"].includes(key) && !e.ctrlKey && !e.metaKey) { e.preventDefault(); mpChangeRail(-1); }
    else if (key === "delete" || key === "backspace") { e.preventDefault(); mpDelete(); }
    else if (key === "escape") { mp.place = null; mpCancelDrag(); mp.pending = null; mpRender(); }
  });

  $("#m-tabs").onclick = (e) => {
    const button = e.target.closest("[data-m-tab]");
    if (!button) return;
    const open = button.getAttribute("aria-expanded") !== "true";
    for (const tab of $("#m-tabs").querySelectorAll("[data-m-tab]")) {
      const active = open && tab === button;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-expanded", String(active));
      document.getElementById(tab.getAttribute("aria-controls")).hidden = !active;
    }
    $("#m-tabs").parentElement.classList.toggle("collapsed", !open);
  };
  $("#m-building-list").onclick = (e) => {
    const button = e.target.closest("[data-building]");
    if (!button) return;
    mp.place = { bid: Number(button.dataset.building), size: 0, rot: 0 };
    mpRender();
  };
  $("#m-building-category").onchange = (e) => {
    mpPicker.category = e.target.value;
    renderBuildingPicker();
  };
  $("#m-building-search").oninput = (e) => {
    mpPicker.search = e.target.value;
    renderBuildingPicker();
  };
  svg.addEventListener("click", (e) => {
    const trigger = e.target.closest("[data-node-blueprint]");
    if (trigger) mpOpenBlueprintMenu(trigger);
  });
  const blueprintMenu = $("#m-blueprint-options");
  blueprintMenu.onclick = (e) => {
    const option = e.target.closest("[data-blueprint]");
    if (option) mpChooseBlueprint(Number(blueprintMenu.dataset.node), Number(option.dataset.blueprint));
  };
  blueprintMenu.onkeydown = (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const options = [...blueprintMenu.querySelectorAll("[data-blueprint]")];
    const index = options.indexOf(document.activeElement);
    options[(index + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length]?.focus();
  };
  document.addEventListener("mousedown", (e) => {
    if (!blueprintMenu.hidden && !blueprintMenu.contains(e.target) && !e.target.closest("[data-node-blueprint]")) mpCloseBlueprintMenu();
  });
  document.addEventListener("focusin", (e) => {
    if (!blueprintMenu.hidden && !blueprintMenu.contains(e.target) && !e.target.closest("[data-node-blueprint]")) mpCloseBlueprintMenu();
  });
  window.addEventListener("resize", () => mpCloseBlueprintMenu());
  $("#m-template-save").onclick = mpSaveTemplate;
  $("#m-template-place").onclick = mpPlaceTemplate;
  $("#m-template-delete").onclick = mpDeleteTemplate;
  $("#m-rail").onchange = (e) => { mp.rail = Number(e.target.value); mpSave(); };
  $("#m-load").onclick = mpLoadPlan;
  $("#m-save").onclick = () => mpSavePlan(false);
  $("#m-saveas").onclick = () => mpSavePlan(true);
  $("#m-delplan").onclick = mpDeletePlan;
  $("#m-new").onclick = mpNewPlan;
  $("#m-grid-style").onchange = (e) => { mp.grid = e.target.value; mpRender(); };
  $("#m-grid-snap").onchange = (e) => { mp.snap = e.target.checked; mpRender(); };
  $("#m-edge-style").onchange = (e) => { mp.edgeStyle = e.target.value; mpRender(); };
  $("#m-center").onclick = () => { mp.view = { x: 40, y: 40, k: 1 }; mpSave(); mpRender(); };
  $("#m-clear").onclick = () => {
    if (!confirm(t("manual.clearConfirm"))) return;
    Object.assign(mp, { nodes: [], links: [], sel: null, place: null, drag: null, pending: null });
    mpSave();
    mpRender();
  };
}

function renderBuildingPicker() {
  const search = mpPicker.search.trim().toLocaleLowerCase();
  const buildings = db.buildings.filter((b) =>
    !(b.category === "transport" && /^rail v/i.test(b.name)) &&
    (!mpPicker.category || (BUILDING_CATEGORIES.includes(b.category) ? b.category : "other") === mpPicker.category) &&
    (!search || b.name.toLocaleLowerCase().includes(search)))
    .sort((a, b) => a.name.localeCompare(b.name));
  $("#m-building-list").innerHTML = buildings.length ? mpCategories.map((category) => {
    const inCategory = buildings.filter((b) => (BUILDING_CATEGORIES.includes(b.category) ? b.category : "other") === category);
    if (!inCategory.length) return "";
    return `<section class="building-category"><h3>${t(`category.${category}`)}</h3><div class="building-options">${inCategory.map((b) =>
      `<button type="button" class="building-option" data-building="${b.id}" aria-pressed="false" title="${esc(b.name)}">${iconHtml(b.icon, b.name, "buildings")}<span>${esc(b.name)}</span><small>${sizesOf(b).map((z) => z.join("*")).join(" / ") || "1*1"}</small></button>`).join("")}</div></section>`;
  }).join("") : `<p class="muted">${t("manual.noBuildings")}</p>`;
  mpToolbar();
}

// Called by renderAll() (data or language changed)
function renderManual() {
  const categorySelect = $("#m-building-category");
  categorySelect.innerHTML = `<option value="">${t("manual.allCategories")}</option>` +
    mpCategories.map((category) => `<option value="${category}">${t(`category.${category}`)}</option>`).join("");
  categorySelect.value = mpPicker.category;
  $("#m-building-search").value = mpPicker.search;
  renderBuildingPicker();
  $("#m-saved").innerHTML = `<option value="">–</option>` + db.manualPlans.map((p) => `<option value="${p.id}" ${p.id === mp.planId ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  if (document.activeElement !== $("#m-name")) $("#m-name").value = mp.planName;
  $("#m-delplan").disabled = !mp.planId;
  mpRenderTemplates();
  mpFixLinks();
  mpRender();
}

mpInit();
