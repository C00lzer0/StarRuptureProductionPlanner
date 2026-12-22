"use strict";
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const t = (k, o) => i18next.t(k, o);
const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString(LANGUAGES.find((l) => l.code === i18next.language)?.numbers ?? "en-US");
// Energy: positive = generation (green, with "+"), negative = consumption (red)
const powerHtml = (p) => {
  const v = Math.round((p ?? 0) * 100) / 100;
  return `<span class="${v > 0 ? "power-pos" : v < 0 ? "power-neg" : ""}">${v > 0 ? "+" : ""}${fmt(v)}</span>`;
};
const isUrl = (s) => /^(https?:|data:image\/|images\/|\/)/.test(s || "");
const BUILDING_CATEGORIES = ["extraction", "manufacturing", "processing", "transport", "defense", "power"];
const TRANSPORT_THROUGHPUTS = [120, 240, 480];
const PORT_SIDES = ["top", "right", "bottom", "left"];
const PORT_ARROWS = { top: "↑", right: "→", bottom: "↓", left: "←" };
// Ports of a transport building (rotation 0); null if none are defined
const parsePorts = (json) => {
  try {
    const o = JSON.parse(json || "null");
    if (o?.layout === "circle") return { layout: "circle", top: 2, right: 2, bottom: 2, left: 2 };
    const counts = Object.fromEntries(PORT_SIDES.map((s) => [s, Math.max(0, Math.floor(Number(o?.[s]) || 0))]));
    return PORT_SIDES.some((s) => counts[s]) ? counts : null;
  } catch { return null; }
};

const db = { items: [], buildings: [], blueprints: [], plans: [], manualPlans: [], manualTemplates: [] };
const tableHeaderObservers = new WeakMap();
// Authentication status (from /api/me); without login configuration, the local user is an admin
const auth = { enabled: false, user: null };
const isAdmin = () => !!auth.user?.is_admin;
const view = { items: { filter: "", tier: "", sort: "tier-name" }, blueprints: { search: "", status: "", tierFrom: "", tierTo: "" }, flow: { unlockedOnly: true, search: "" } };
const plan = { id: null, name: "", targets: [], choices: {}, positions: {}, blueprintVersion: 1, layout: "layered" };
const isTarget = (id) => !!plan.targets?.some((tg) => tg.item === id);
const defaultRate = (id) => chosenBlueprint(id, new Set())?.output_amount;

// Static mode (GitHub Pages): no backend, see offline-api.js
const STATIC_MODE = !!window.APP_CONFIG?.staticMode;

async function api(method, path, body) {
  const res = STATIC_MODE
    ? await Offline.fetchApi(method, path, body)
    : await fetch("/api" + path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
  if (!res.ok) {
    const msg = res.status === 409 ? t("err.conflict") : res.status === 400 ? t("err.invalid") : res.status === 401 ? t("err.loginRequired") : res.status === 403 ? t("err.forbidden") : await res.text();
    toast(msg || res.statusText);
    throw new Error(msg);
  }
  return res.status === 204 ? null : res.json();
}

let toastTimer;
function toast(msg, ok = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = ok ? "ok" : "";
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3500);
}

async function loadAll() {
  const own = (path) => (auth.user ? api("GET", path) : []);
  let imageFiles, settings;
  [db.items, db.buildings, db.blueprints, db.plans, imageFiles, db.manualPlans, settings] = await Promise.all([
    api("GET", "/items"), api("GET", "/buildings"), api("GET", "/blueprints"), own("/plans"), api("GET", "/images"), own("/manual-plans"), own("/settings"),
  ]);
  if (settings?.manualTemplates !== undefined && !Array.isArray(settings.manualTemplates)) throw new Error(t("manual.invalidTemplate"));
  db.manualTemplates = settings?.manualTemplates ?? [];
  for (const kind of ["items", "buildings"]) {
    imageIndex[kind] = new Map((imageFiles[kind] ?? []).map((f) => [f.replace(/\.[^.]+$/, "").toLowerCase(), f]));
  }
  mapImageFiles = imageFiles.map ?? [];
  renderAll();
}

const itemById = (id) => db.items.find((i) => i.id === id);
const itemsByName = () => [...db.items].sort((a, b) => a.name.localeCompare(b.name));
const buildingById = (id) => db.buildings.find((b) => b.id === id);
const bpsFor = (itemId) => db.blueprints.filter((b) => b.output_item_id === itemId && b.unlocked);
const allBpsFor = (itemId) => db.blueprints.filter((b) => b.output_item_id === itemId);

const imageIndex = { items: new Map(), buildings: new Map() };

// Priority: explicit icon (emoji/URL) > image file with the name from /images/<kind> (items | buildings) > empty
function resolveIcon(icon, name, kind = "items") {
  if (icon) return icon;
  const file = imageIndex[kind]?.get(String(name ?? "").trim().toLowerCase());
  return file ? `images/${kind}/${encodeURIComponent(file)}` : "";
}
const blueprintIcon = (b) => resolveIcon(b.icon, b.name) || resolveIcon(itemById(b.output_item_id)?.icon, itemById(b.output_item_id)?.name);

function iconHtml(icon, name, kind) {
  icon = resolveIcon(icon, name, kind);
  return isUrl(icon) ? `<img class="icon" src="${esc(icon)}" alt="">` : `<span class="icon">${esc(icon || "▫️")}</span>`;
}
function iconSvg(icon, name, x, y, size = 24, kind) {
  icon = resolveIcon(icon, name, kind);
  return isUrl(icon)
    ? `<image href="${esc(icon)}" x="${x}" y="${y}" width="${size}" height="${size}"/>`
    : `<text x="${x}" y="${y + size - 4}" style="font-size:${size - 4}px">${esc(icon || "▫️")}</text>`;
}

// ---------- calculation ----------

function chosenBlueprint(itemId, stack) {
  if (stack.has(itemId)) return null;
  const c = plan.choices[itemId];
  if (c === 0) return null;
  const list = bpsFor(itemId);
  const explicit = list.find((b) => b.id === c);
  if (explicit) return explicit;
  for (let version = plan.blueprintVersion === 3 ? 4 : plan.blueprintVersion === 2 ? 3 : 1; version >= 1; version--) {
    const bp = list.find((b) => blueprintVersion(b) === version);
    if (bp) return bp;
  }
  return list[0] || null;
}

function blueprintVersion(bp) {
  if (/\bv2\s+b\s*$/i.test(bp.name)) return 4;
  if (/\bv2\s+a\s*$/i.test(bp.name)) return 3;
  return /\bv2\s*$/i.test(bp.name) ? 2 : 1;
}

function calculate() {
  const result = { nodes: new Map(), edges: [], order: [], warnings: [] };
  const targets = (plan.targets ?? []).filter((tg) => itemById(tg.item));
  if (!targets.length) return result;

  const post = [];
  const visited = new Set();
  const bpOf = new Map();
  const visit = (id, stack) => {
    if (stack.has(id)) { result.warnings.push(t("graph.cycle", { name: itemById(id)?.name })); return; }
    if (visited.has(id)) return;
    visited.add(id);
    const bp = chosenBlueprint(id, stack);
    bpOf.set(id, bp);
    stack.add(id);
    for (const inp of bp?.inputs ?? []) {
      visit(inp.item_id, stack);
    }
    stack.delete(id);
    post.push(id);
  };
  for (const tg of targets) visit(tg.item, new Set());
  const order = post.reverse();

  const demand = new Map(targets.map((tg) => [tg.item, tg.rate]));
  const depth = new Map(targets.map((tg) => [tg.item, 0]));
  const edgeMap = new Map();
  for (const id of order) {
    const bp = bpOf.get(id);
    const d = demand.get(id) ?? 0;
    const node = { id, item: itemById(id), bp, demand: d, machines: 0, depth: depth.get(id) ?? 0 };
    if (bp) {
      node.machines = d / bp.output_amount;
      for (const inp of bp.inputs) {
        // inputs that would close a cycle are ignored here; they never appear in `order` ahead of the parent
        if (!order.includes(inp.item_id) || order.indexOf(inp.item_id) <= order.indexOf(id)) continue;
        const amt = inp.amount * node.machines;
        demand.set(inp.item_id, (demand.get(inp.item_id) ?? 0) + amt);
        depth.set(inp.item_id, Math.max(depth.get(inp.item_id) ?? 0, node.depth + 1));
        const key = inp.item_id + ">" + id;
        edgeMap.set(key, { from: inp.item_id, to: id, amount: amt });
      }
    }
    result.nodes.set(id, node);
  }
  for (const n of result.nodes.values()) n.depth = depth.get(n.id) ?? 0;
  result.edges = [...edgeMap.values()];
  result.order = order;
  result.warnings = [...new Set(result.warnings)];
  return result;
}

// ---------- planner rendering ----------

const PGRID = 40, NW = 6 * PGRID, NH = 2 * PGRID, GX = 3 * PGRID, GY = PGRID, PAD = 20;
const pv = { x: 0, y: 0, k: 1, key: null, fitted: false, moved: false, drag: null, geo: null, hover: null, grid: "lines", snap: true, edgeStyle: "auto" };
const P_EDGE_COLORS = ["#d79b5a", "#61a8d7", "#d0b550", "#b77ac2", "#70b98d", "#dc8b80", "#9d9dcc"];
const pEdgeColor = (id) => P_EDGE_COLORS[((id % P_EDGE_COLORS.length) + P_EDGE_COLORS.length) % P_EDGE_COLORS.length];

function pSnap(pos) {
  return { x: Math.round(pos.x / PGRID) * PGRID, y: Math.round(pos.y / PGRID) * PGRID };
}

function gridSvg(prefix, size, view, style) {
  const mark = (step, color, width) => style === "none" ? "" : style === "dots"
    ? [0, step].flatMap((x) => [0, step].map((y) => `<circle cx="${x}" cy="${y}" r="${width / view.k}" fill="${color}"/>`)).join("")
    : `<path d="M${step} 0H0V${step}" fill="none" stroke="${color}" stroke-width="${width / view.k}"${style === "ant" ? ` stroke-dasharray="${4 / view.k} ${4 / view.k}"` : ""}/>`;
  return `<pattern id="${prefix}-grid" width="${size}" height="${size}" patternUnits="userSpaceOnUse" patternTransform="translate(${view.x} ${view.y}) scale(${view.k})">${mark(size, "#313946", 1)}</pattern>
    <pattern id="${prefix}-grid5" width="${size * 5}" height="${size * 5}" patternUnits="userSpaceOnUse" patternTransform="translate(${view.x} ${view.y}) scale(${view.k})">${mark(size * 5, "#4a5568", 1.5)}</pattern>`;
}

function pInputPorts() {
  if (pv.geo.inputPorts) return pv.geo.inputPorts;
  const groups = new Map(), ports = new Map();
  for (const edge of pv.geo.edges ?? []) {
    if (!groups.has(edge.to)) groups.set(edge.to, []);
    groups.get(edge.to).push(edge);
  }
  for (const [id, edges] of groups) {
    const target = pv.geo.pos.get(id);
    edges.sort((a, b) => pv.geo.pos.get(a.from).y - pv.geo.pos.get(b.from).y || a.from - b.from);
    const spacing = edges.length > 1 ? Math.min(16, (NH - 20) / (edges.length - 1)) : 0;
    edges.forEach((edge, i) => {
      const y = target.y + NH / 2 + (i - (edges.length - 1) / 2) * spacing;
      let approach = target.x - 18 - i * 12;
      for (const [otherId, p] of pv.geo.pos) {
        if (otherId === id || y <= p.y - 12 || y >= p.y + NH + 12 || p.x - 12 >= target.x - 2) continue;
        if (p.x + NW + 12 > approach) approach = Math.min(target.x - 18, p.x + NW + 12);
      }
      ports.set(edge, { y, approach });
    });
  }
  pv.geo.inputPorts = ports;
  return ports;
}

// Shared by the automatic and manual planners.
function makeRouteGraph(xs, ys, obstacles) {
  xs = [...new Set(xs)].sort((a, b) => a - b);
  ys = [...new Set(ys)].sort((a, b) => a - b);
  const inside = (x, y) => obstacles.some((o) => x > o.left && x < o.right && y > o.top && y < o.bottom);
  const clear = (a, b) => obstacles.every((o) => a.y === b.y
    ? a.y <= o.top || a.y >= o.bottom || Math.max(Math.min(a.x, b.x), o.left) >= Math.min(Math.max(a.x, b.x), o.right)
    : a.x <= o.left || a.x >= o.right || Math.max(Math.min(a.y, b.y), o.top) >= Math.min(Math.max(a.y, b.y), o.bottom));
  const points = [], indices = new Map();
  for (const x of xs) for (const y of ys) {
    if (inside(x, y)) continue;
    indices.set(`${x},${y}`, points.length);
    points.push({ x, y, links: [] });
  }
  const connect = (a, b) => {
    const ai = indices.get(`${a.x},${a.y}`), bi = indices.get(`${b.x},${b.y}`);
    if (ai == null || bi == null || !clear(a, b)) return;
    const cost = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    points[ai].links.push([bi, cost]);
    points[bi].links.push([ai, cost]);
  };
  for (const x of xs) for (let i = 1; i < ys.length; i++) connect({ x, y: ys[i - 1] }, { x, y: ys[i] });
  for (const y of ys) for (let i = 1; i < xs.length; i++) connect({ x: xs[i - 1], y }, { x: xs[i], y });
  return { points, indices };
}

function routeGraphPath(graph, start, end) {
  const { points, indices } = graph;
  const from = indices.get(`${start.x},${start.y}`), to = indices.get(`${end.x},${end.y}`);
  if (from == null || to == null) return [start, { x: (start.x + end.x) / 2, y: start.y }, { x: (start.x + end.x) / 2, y: end.y }, end];
  const distances = points.map(() => Infinity), previous = points.map(() => -1), queue = [];
  const push = (entry) => {
    queue.push(entry);
    let i = queue.length - 1;
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (queue[parent][0] <= entry[0]) break;
      queue[i] = queue[parent];
      i = parent;
    }
    queue[i] = entry;
  };
  const pop = () => {
    const first = queue[0], last = queue.pop();
    if (queue.length) {
      let i = 0;
      while (i * 2 + 1 < queue.length) {
        let child = i * 2 + 1;
        if (child + 1 < queue.length && queue[child + 1][0] < queue[child][0]) child++;
        if (queue[child][0] >= last[0]) break;
        queue[i] = queue[child];
        i = child;
      }
      queue[i] = last;
    }
    return first;
  };
  distances[from] = 0;
  push([0, from]);
  while (queue.length) {
    const [distance, current] = pop();
    if (distance !== distances[current]) continue;
    if (current === to) break;
    for (const [next, cost] of points[current].links) {
      if (distance + cost < distances[next]) {
        distances[next] = distance + cost;
        previous[next] = current;
        push([distances[next], next]);
      }
    }
  }
  if (distances[to] === Infinity) return [start, { x: (start.x + end.x) / 2, y: start.y }, { x: (start.x + end.x) / 2, y: end.y }, end];
  const route = [];
  for (let at = to; at >= 0; at = previous[at]) {
    route.push({ x: points[at].x, y: points[at].y });
    if (at === from) break;
  }
  route.reverse();
  return route.filter((p, i) => i === 0 || i === route.length - 1
    || (p.x - route[i - 1].x) * (route[i + 1].y - p.y) !== (p.y - route[i - 1].y) * (route[i + 1].x - p.x));
}

function pAutoRoute(start, end) {
  if (!pv.geo.routeGraph) {
    const positions = [...pv.geo.pos.values()];
    const obstacles = positions.map((p) => ({ left: p.x - 12, right: p.x + NW + 12, top: p.y - 12, bottom: p.y + NH + 12 }));
    const ports = [...pInputPorts().values()];
    const xs = [...positions.flatMap((p) => [p.x - 18, p.x + NW + 16, p.x - 12, p.x + NW + 12]), ...ports.map((p) => p.approach)];
    const ys = [...positions.flatMap((p) => [p.y + NH / 2, p.y - 12, p.y + NH + 12]), ...ports.map((p) => p.y)];
    pv.geo.routeGraph = makeRouteGraph(xs, ys, obstacles);
  }
  return routeGraphPath(pv.geo.routeGraph, start, end);
}

function pEdgeGeom(e) {
  const a = pv.geo.pos.get(e.from), b = pv.geo.pos.get(e.to);
  const port = pv.edgeStyle === "auto" ? pInputPorts().get(e) : null;
  const x1 = a.x + NW, y1 = a.y + NH / 2, x2 = b.x, y2 = port?.y ?? b.y + NH / 2, mx = (x1 + x2) / 2;
  const start = { x: x1, y: y1 }, end = { x: x2 - 2, y: y2 };
  if (pv.edgeStyle === "bezier") return { x1, y1, x2, y2, mx, d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${end.x},${y2}`, ly: (y1 + y2) / 2 - 4 };
  const points = pv.edgeStyle === "auto"
    ? [start, ...pAutoRoute({ x: start.x + 16, y: start.y }, { x: port?.approach ?? end.x - 16, y: end.y }), end]
    : [start, { x: mx, y: y1 }, { x: mx, y: y2 }, end];
  let d = `M${start.x},${start.y}`;
  if (pv.edgeStyle === "orthogonal-curved" || pv.edgeStyle === "auto") {
    for (let i = 1; i < points.length - 1; i++) {
      const prev = points[i - 1], point = points[i], next = points[i + 1];
      const radius = Math.min(pv.edgeStyle === "auto" ? 8 : 12, Math.abs(point.x - prev.x) / 2 + Math.abs(point.y - prev.y) / 2, Math.abs(next.x - point.x) / 2 + Math.abs(next.y - point.y) / 2);
      const before = { x: point.x + Math.sign(prev.x - point.x) * radius, y: point.y + Math.sign(prev.y - point.y) * radius };
      const after = { x: point.x + Math.sign(next.x - point.x) * radius, y: point.y + Math.sign(next.y - point.y) * radius };
      d += pv.edgeStyle === "auto" ? ` L${before.x},${before.y} L${after.x},${after.y}` : ` L${before.x},${before.y} Q${point.x},${point.y} ${after.x},${after.y}`;
    }
  } else {
    d += points.slice(1, -1).map((p) => ` L${p.x},${p.y}`).join("");
  }
  d += ` L${end.x},${end.y}`;
  const length = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0);
  let half = length / 2, label = start;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1], point = points[i], segment = Math.hypot(point.x - prev.x, point.y - prev.y);
    if (segment && half <= segment) { label = { x: prev.x + (point.x - prev.x) * half / segment, y: prev.y + (point.y - prev.y) * half / segment }; break; }
    half -= segment;
  }
  return { x1, y1, x2, y2, mx: label.x, d, ly: label.y - 4 };
}

function pEdgeLabel(e, g, attributes = "", highlight = false) {
  const name = pv.geo.nodes?.get(e.from)?.item?.name ?? itemById(e.from)?.name ?? "";
  return `<g class="edge-label${highlight ? " hl" : ""}" ${attributes} transform="translate(${g.mx},${g.ly})"><text text-anchor="middle">
    <tspan x="0" y="-13">${esc(name)}</tspan><tspan x="0" y="0" class="edge-rate">${esc(t("graph.perMin", { amount: fmt(e.amount) }))}</tspan></text></g>`;
}

function pApplyView() {
  const svg = $("#p-svg");
  $("#p-view")?.setAttribute("transform", `translate(${pv.x} ${pv.y}) scale(${pv.k})`);
  for (const id of ["p-grid", "p-grid5"]) {
    const p = svg.querySelector("#" + id);
    if (!p) continue;
    p.setAttribute("patternTransform", `translate(${pv.x} ${pv.y}) scale(${pv.k})`);
    for (const mark of p.children) mark.setAttribute(mark.tagName.toLowerCase() === "circle" ? "r" : "stroke-width", (id === "p-grid" ? 1 : 1.5) / pv.k);
  }
}

function pBounds() {
  const positions = [...pv.geo.pos.values()];
  const minX = Math.min(...positions.map((p) => p.x)) - PAD;
  const minY = Math.min(...positions.map((p) => p.y)) - PAD;
  const maxX = Math.max(...positions.map((p) => p.x + NW)) + PAD;
  const maxY = Math.max(...positions.map((p) => p.y + NH)) + PAD;
  return { minX, minY, width: maxX - minX, height: maxY - minY };
}

// Fits the entire graph into the visible area; if the tab is currently hidden, it will be done later
function pFit() {
  const r = $("#p-svg").getBoundingClientRect();
  if (!pv.geo || !r.width || !r.height) { pv.fitted = false; return; }
  const bounds = pBounds();
  pv.k = Math.min(1, r.width / bounds.width, r.height / bounds.height);
  pv.x = (r.width - bounds.width * pv.k) / 2 - bounds.minX * pv.k;
  pv.y = (r.height - bounds.height * pv.k) / 2 - bounds.minY * pv.k;
  pv.fitted = true;
  pApplyView();
}

function pLayout(calc) {
  const cols = new Map();
  for (const n of calc.nodes.values()) {
    if (!cols.has(n.depth)) cols.set(n.depth, []);
    cols.get(n.depth).push(n);
  }
  const depths = [...cols.keys()].sort((a, b) => a - b);
  if (plan.layout === "connected") {
    const neighbors = new Map([...calc.nodes.keys()].map((id) => [id, []]));
    for (const edge of calc.edges) {
      neighbors.get(edge.from).push(edge.to);
      neighbors.get(edge.to).push(edge.from);
    }
    for (let sweep = 0; sweep < 4; sweep++) {
      const ranks = new Map();
      for (const list of cols.values()) list.forEach((node, i) => ranks.set(node.id, i));
      for (const depth of sweep % 2 ? [...depths].reverse() : depths) {
        const list = cols.get(depth);
        const scores = new Map(list.map((node, i) => {
          const adjacent = neighbors.get(node.id).filter((id) => sweep % 2
            ? calc.nodes.get(id).depth > depth : calc.nodes.get(id).depth < depth);
          return [node.id, adjacent.length ? adjacent.reduce((sum, id) => sum + ranks.get(id), 0) / adjacent.length : i];
        }));
        list.sort((a, b) => scores.get(a.id) - scores.get(b.id));
        list.forEach((node, i) => ranks.set(node.id, i));
      }
    }
  }
  const maxDepth = Math.max(...depths);
  const maxRows = Math.max(...[...cols.values()].map((c) => c.length));
  const H = maxRows * NH + (maxRows - 1) * GY;
  const pos = new Map();
  for (const [d, list] of cols) {
    const colH = list.length * NH + (list.length - 1) * GY;
    list.forEach((n, i) => {
      const saved = plan.positions[n.id];
      pos.set(n.id, saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) ? { ...saved } : pSnap({ x: (maxDepth - d) * (NW + GX), y: (H - colH) / 2 + i * (NH + GY) }));
    });
  }
  return pos;
}

function renderGraph(calc) {
  const svg = $("#p-svg");
  pv.hover = null;
  svg.classList.remove("hl");
  if (!calc.nodes.size) {
    pv.geo = null;
    pv.key = null;
    svg.innerHTML = `<defs>${gridSvg("p", PGRID, pv, pv.grid)}</defs><rect width="100%" height="100%" fill="url(#p-grid)"/><rect width="100%" height="100%" fill="url(#p-grid5)"/><text x="16" y="28" class="muted">${t("planner.chooseTarget")}</text>`;
    return;
  }
  const pos = pLayout(calc);
  pv.geo = { pos, edges: calc.edges, nodes: calc.nodes };
  const hasIn = new Set(calc.edges.map((e) => e.to)), hasOut = new Set(calc.edges.map((e) => e.from));
  const inputCircles = new Map();
  if (pv.edgeStyle === "auto") {
    for (const [i, edge] of calc.edges.entries()) {
      const circles = inputCircles.get(edge.to) ?? [];
      circles.push(`<circle class="pport in" data-input-port="${i}" style="--port-color:${pEdgeColor(edge.from)}" cx="0" cy="${pInputPorts().get(edge).y - pos.get(edge.to).y}" r="5"/>`);
      inputCircles.set(edge.to, circles);
    }
  }
  const arrow = (id, color) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${color}"/></marker>`;
  let s = `<defs>${[...hasOut].map((id) => arrow(`arr-${id}`, pEdgeColor(id))).join("")}${arrow("arr-in", "#4aa3df")}${arrow("arr-out", "#6fcf8f")}
    <clipPath id="p-title-clip"><rect x="46" y="0" width="${NW - 56}" height="40"/></clipPath>
    ${gridSvg("p", PGRID, pv, pv.grid)}</defs>
    <rect width="100%" height="100%" fill="url(#p-grid)"/><rect width="100%" height="100%" fill="url(#p-grid5)"/><g id="p-view"><g>`;
  for (const [i, e] of calc.edges.entries()) {
    const g = pEdgeGeom(e);
    s += `<path class="edge" data-edge="${i}" style="--edge-color:${pEdgeColor(e.from)}" marker-end="url(#arr-${e.from})" d="${g.d}"/>`;
    s += pEdgeLabel(e, g, `data-edge-label="${i}"`);
  }
  s += "</g><g>";
  for (const n of calc.nodes.values()) {
    const p = pos.get(n.id);
    const b = n.bp && buildingById(n.bp.building_id);
    const options = bpsFor(n.id).length;
    const hasAlternative = options > 1 || (!n.bp && options > 0);
    const cls = "node" + (n.bp ? "" : " raw") + (isTarget(n.id) ? " target" : "") + (hasAlternative ? " alt" : "");
    const line2 = n.bp ? `${Math.ceil(n.machines - 1e-9)}× ${esc(b?.name ?? t("graph.noBuilding"))} (${fmt(n.machines)})` : t("graph.resource");
    const title = n.bp?.name ?? n.item?.name;
    s += `<g class="${cls}" data-item="${n.id}" transform="translate(${p.x},${p.y})"><title>${esc(t("graph.clickHint"))}</title>
      <rect width="${NW}" height="${NH}" rx="8"/>
      ${iconSvg(n.item?.icon, n.item?.name, 10, 10, 28)}
      <text x="46" y="28" class="ntitle" clip-path="url(#p-title-clip)" style="font-weight:600;font-size:13px"><title>${esc(title)}</title>${esc(title)}</text>
      <text x="46" y="46" class="muted">${t("graph.perMinSpaced", { amount: fmt(n.demand) })}</text>
      <text x="10" y="64" class="muted">${line2}</text>
      ${hasAlternative ? `<text class="alt-badge" x="${NW - 10}" y="64" text-anchor="end">⇄</text>` : ""}
      ${pv.edgeStyle === "auto" ? (inputCircles.get(n.id) ?? []).join("") : hasIn.has(n.id) ? `<circle class="pport in" cx="0" cy="${NH / 2}" r="5"/>` : ""}${hasOut.has(n.id) ? `<circle class="pport out" cx="${NW}" cy="${NH / 2}" r="5"/>` : ""}</g>`;
  }
  svg.innerHTML = s + `</g><g id="p-hl"></g></g>`;
  pFitTitles();
  const key = [...calc.nodes.values()].map((n) => `${n.id}:${n.depth}`).sort().join(",");
  if (!pv.fitted || pv.key !== key) { pv.key = key; pFit(); } else pApplyView();
}

// Stretch overly long titles (blueprint names) to fit the available width; not measurable in the hidden tab
function pFitTitles() {
  $("#p-svg").querySelectorAll(".ntitle:not([textLength])").forEach((el) => {
    if (el.getComputedTextLength() > NW - 56) {
      el.setAttribute("textLength", NW - 56);
      el.setAttribute("lengthAdjust", "spacingAndGlyphs");
    }
  });
}

// Highlights the input (blue) and output (green) ports of a node when hovered and draws them above all other nodes
function pHighlight(id) {
  if (pv.hover === id) return;
  pv.hover = id;
  const svg = $("#p-svg"), hl = $("#p-hl");
  if (!hl || !pv.geo) return;
  svg.querySelectorAll(".linked-in, .linked-out").forEach((el) => el.classList.remove("linked-in", "linked-out"));
  svg.classList.toggle("hl", id != null);
  hl.innerHTML = "";
  if (id == null) return;
  let s = "";
  for (const e of pv.geo.edges) {
    const isIn = e.to === id;
    if (!isIn && e.from !== id) continue;
    const cls = isIn ? "in" : "out";
    svg.querySelector(`.node[data-item="${isIn ? e.from : e.to}"]`)?.classList.add(isIn ? "linked-in" : "linked-out");
    const g = pEdgeGeom(e);
    s += `<path class="edge-hl ${cls}" marker-end="url(#arr-${cls})" d="${g.d}"/>
      <circle class="port-hl ${cls}" cx="${g.x1}" cy="${g.y1}" r="6"/><circle class="port-hl ${cls}" cx="${g.x2}" cy="${g.y2}" r="6"/>
      ${pEdgeLabel(e, g, "", true)}`;
  }
  hl.innerHTML = s;
}

function pInit() {
  const svg = $("#p-svg");
  new ResizeObserver(() => { if (pv.geo) pFit(); }).observe(svg);
  svg.addEventListener("mousedown", (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    const node = e.button === 0 && e.target.closest(".node");
    const id = node && Number(node.dataset.item);
    const pos = id && pv.geo?.pos.get(id);
    pv.drag = pos ? { type: "node", id, sx: e.clientX, sy: e.clientY, x: pos.x, y: pos.y } : { type: "pan", sx: e.clientX, sy: e.clientY, vx: pv.x, vy: pv.y };
    pv.moved = false;
    if (e.button === 1) e.preventDefault();
  });
  window.addEventListener("mousemove", (e) => {
    const d = pv.drag;
    if (!d) return;
    if (!pv.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
    pv.moved = true;
    svg.classList.add("panning");
    if (d.type === "node") {
      let pos = { x: d.x + (e.clientX - d.sx) / pv.k, y: d.y + (e.clientY - d.sy) / pv.k };
      if (pv.snap) pos = pSnap(pos);
      const previous = pv.geo.pos.get(d.id);
      if (pos.x === previous.x && pos.y === previous.y) return;
      pv.geo.pos.set(d.id, pos);
      pv.geo.routeGraph = null;
      pv.geo.inputPorts = null;
      plan.positions[d.id] = pos;
      svg.querySelector(`.node[data-item="${d.id}"]`).setAttribute("transform", `translate(${pos.x},${pos.y})`);
      pv.geo.edges.forEach((edge, i) => {
        const g = pEdgeGeom(edge);
        svg.querySelector(`[data-edge="${i}"]`).setAttribute("d", g.d);
        const label = svg.querySelector(`[data-edge-label="${i}"]`);
        label.setAttribute("transform", `translate(${g.mx},${g.ly})`);
        svg.querySelector(`[data-input-port="${i}"]`)?.setAttribute("cy", g.y2 - pv.geo.pos.get(edge.to).y);
      });
      const hover = pv.hover;
      pv.hover = null;
      pHighlight(hover);
    } else {
      pv.x = d.vx + e.clientX - d.sx;
      pv.y = d.vy + e.clientY - d.sy;
      pApplyView();
    }
  });
  window.addEventListener("mouseup", () => { pv.drag = null; svg.classList.remove("panning"); });
  svg.addEventListener("click", (e) => {
    if (pv.moved) { pv.moved = false; return; }
    const node = e.target.closest(".node");
    if (node) chooseBlueprint(Number(node.dataset.item));
  });
  svg.addEventListener("mouseover", (e) => {
    const node = e.target.closest(".node");
    pHighlight(node ? Number(node.dataset.item) : null);
  });
  svg.addEventListener("mouseleave", () => pHighlight(null));
  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const k = Math.min(4, Math.max(Math.min(0.001, pv.k), pv.k * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    pv.x = px - ((px - pv.x) / pv.k) * k;
    pv.y = py - ((py - pv.y) / pv.k) * k;
    pv.k = k;
    pApplyView();
  }, { passive: false });
  $("#p-center").onclick = pFit;
  $("#p-grid-style").onchange = (e) => { pv.grid = e.target.value; renderPlanner(); };
  $("#p-grid-snap").onchange = (e) => { pv.snap = e.target.checked; };
  $("#p-edge-style").onchange = (e) => { pv.edgeStyle = e.target.value; renderPlanner(); };
  $("#p-blueprint-version").onchange = (e) => { plan.blueprintVersion = Number(e.target.value); renderPlanner(); };
  $("#p-layout").onchange = (e) => {
    if (e.target.value === plan.layout) return;
    if (Object.keys(plan.positions).length && !confirm(t("planner.layoutConfirm"))) {
      e.target.value = plan.layout;
      return;
    }
    plan.layout = e.target.value;
    plan.positions = {};
    pv.fitted = false;
    renderPlanner();
  };
}

function renderSummary(calc) {
  const host = $("#view-summary");
  const bld = new Map(), res = [];
  for (const n of calc.nodes.values()) {
    if (n.bp) {
      const key = n.bp.building_id ?? 0;
      const e = bld.get(key) ?? { b: buildingById(key), count: 0, exact: 0, outputs: [] };
      e.count += Math.ceil(n.machines - 1e-9);
      e.exact += n.machines;
      e.outputs.push(`${n.item?.name} (${Math.ceil(n.machines - 1e-9)}×)`);
      bld.set(key, e);
    }
    // Resources: items that are not produced from other items (no blueprint, or an extraction blueprint without inputs)
    if (!n.bp || !n.bp.inputs.length) res.push(n);
  }
  const sorted = [...bld.values()].sort((a, b) => b.count - a.count);
  const totalPower = sorted.reduce((s, e) => s + e.count * (e.b?.power ?? 0), 0);
  const bRows = sorted.map((e) =>
    `<tr><td>${e.b ? iconHtml(e.b.icon, e.b.name, "buildings") + " " + esc(e.b.name) : "<i>" + t("summary.noBuilding") + "</i>"}</td><td class="num">${e.count}</td><td class="num">${fmt(e.exact)}</td><td class="num">${powerHtml(e.count * (e.b?.power ?? 0))}</td><td class="num">${e.b?.temperature == null ? "–" : fmt(e.b.temperature)}</td><td>${esc(e.outputs.join(", "))}</td></tr>`).join("");
  const rRows = res.sort((a, b) => b.demand - a.demand).map((n) =>
    `<tr><td>${iconHtml(n.item?.icon, n.item?.name)} ${esc(n.item?.name)}</td><td class="num">${fmt(n.demand)}</td></tr>`).join("");
  host.innerHTML = `<div class="cols">
    <div><h2>${t("summary.buildings")}</h2><table><tr><th>${t("summary.building")}</th><th class="num">${t("summary.count")}</th><th class="num">${t("summary.utilization")}</th><th class="num">${t("summary.power")}</th><th class="num">${t("summary.temp")}</th><th>${t("summary.produces")}</th></tr>${bRows || `<tr><td colspan="6">–</td></tr>`}
      ${bRows ? `<tr><th>${t("summary.total")}</th><th></th><th></th><th class="num">${powerHtml(totalPower)}</th><th></th><th></th></tr>` : ""}</table></div>
    <div><h2>${t("summary.resources")}</h2><table><tr><th>${t("summary.resource")}</th><th class="num">${t("summary.perMinute")}</th></tr>${rRows || `<tr><td colspan="2">–</td></tr>`}</table></div></div>`;
}

function renderPlanner() {
  const opts = (list, sel) => list.map((i) => `<option value="${i.id}" ${i.id === sel ? "selected" : ""}>${esc(i.icon && !isUrl(i.icon) ? i.icon + " " : "")}${esc(i.name)}</option>`).join("");
  plan.targets = plan.targets.filter((tg) => itemById(tg.item));
  $("#p-blueprint-version").value = String(plan.blueprintVersion);
  $("#p-layout").value = plan.layout;
  const select = $("#p-target");
  const candidates = itemsByName().filter((i) => bpsFor(i.id).length && !isTarget(i.id));
  const prev = Number(select.value);
  select.innerHTML = opts(candidates, candidates.some((i) => i.id === prev) ? prev : null);
  select.disabled = $("#p-add-target").disabled = !candidates.length;
  $("#p-name").value = plan.name;
  $("#p-saved").innerHTML = `<option value="">–</option>` + db.plans.map((p) => `<option value="${p.id}" ${p.id === plan.id ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  const calc = calculate();
  $("#p-warn").textContent = calc.warnings.join(" · ");
  renderGraph(calc);
  renderSummary(calc);
}

function chooseBlueprint(itemId) {
  const list = bpsFor(itemId);
  const target = plan.targets.find((tg) => tg.item === itemId);
  if (!list.length && !target) return toast(t("bp.none", { name: itemById(itemId)?.name }));
  const cur = chosenBlueprint(itemId, new Set())?.id ?? 0;
  const radios = list.length ? [...allBpsFor(itemId).map((b) => ({ v: b.id, disabled: !b.unlocked, label: `${b.name} (${t("graph.perMin", { amount: fmt(b.output_amount) })}${buildingById(b.building_id) ? ", " + buildingById(b.building_id).name : ""})${b.unlocked ? "" : " – " + t("bp.locked")}` })), { v: 0, label: t("bp.asResource") }]
    .map((r) => `<label class="choice"><input type="radio" name="bp" value="${r.v}" ${r.disabled ? "disabled" : ""} ${r.v === cur ? "checked" : ""}> ${esc(r.label)}</label>`).join("") : "";
  const targetBody = target
    ? `<div class="toolbar"><label>${t("planner.rate")} <input name="rate" type="number" min="0.01" step="any" value="${target.rate}"><button type="button" id="dlg-rate-reset">↺</button></label>
        <button type="button" id="dlg-remove-target" class="danger">${t("planner.removeTarget")}</button></div>`
    : `<div class="toolbar"><button type="button" id="dlg-make-target">${t("planner.makeTarget")}</button></div>`;
  let choiceChanged = false;
  const applyChoice = (f) => {
    const bp = new FormData(f).get("bp");
    if (choiceChanged && bp != null) plan.choices[itemId] = Number(bp);
  };
  openDialog(t("bp.chooseTitle", { name: itemById(itemId)?.name }), radios + targetBody, (f) => {
    if (target) {
      const rate = Number(new FormData(f).get("rate"));
      if (!(rate > 0)) { toast(t("planner.rateInvalid")); return false; }
      target.rate = rate;
    }
    applyChoice(f);
    renderPlanner();
  });
  const form = $("#dlg-form"), dlg = $("#dlg");
  form.querySelectorAll('input[name="bp"]').forEach((r) => r.addEventListener("change", () => { choiceChanged = true; }));
  // Default amount is based on the blueprint currently selected in the dialog
  const selectedDefault = () => {
    const v = Number(new FormData(form).get("bp") ?? cur);
    return allBpsFor(itemId).find((b) => b.id === v)?.output_amount;
  };
  const reset = $("#dlg-rate-reset");
  if (reset) {
    const syncReset = () => {
      const amount = selectedDefault();
      reset.disabled = amount == null;
      reset.title = amount == null ? t("planner.rateResetNone") : t("planner.rateReset", { amount: fmt(amount) });
    };
    form.querySelectorAll('input[name="bp"]').forEach((r) => r.addEventListener("change", syncReset));
    reset.onclick = () => { form.elements.rate.value = selectedDefault(); };
    syncReset();
  }
  const remove = $("#dlg-remove-target");
  if (remove) remove.onclick = () => {
    applyChoice(form);
    plan.targets = plan.targets.filter((tg) => tg.item !== itemId);
    dlg.close();
    renderPlanner();
  };
  const make = $("#dlg-make-target");
  if (make) make.onclick = () => {
    applyChoice(form);
    plan.targets.push({ item: itemId, rate: defaultRate(itemId) ?? 60 });
    dlg.close();
    renderPlanner();
  };
}

// ---------- dialog helper ----------

function openDialog(title, body, onOk) {
  const dlg = $("#dlg"), form = $("#dlg-form");
  form.innerHTML = `<h2 style="margin-top:0">${esc(title)}</h2>${body}<div class="actions"><button type="button" value="cancel" id="dlg-cancel">${t("common.cancel")}</button><button class="active" type="submit">${t("common.ok")}</button></div>`;
  $("#dlg-cancel").onclick = () => dlg.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    try { if ((await onOk(form)) !== false) dlg.close(); } catch { /* error already shown */ }
  };
  dlg.showModal();
}

// ---------- CRUD: items & buildings ----------

function stickTableHeader(host) {
  const toolbar = $(".toolbar.sticky", host);
  const table = $("table.sticky-head", host);
  if (!toolbar || !table) return;

  tableHeaderObservers.get(host)?.disconnect();
  const updateOffset = () => table.style.setProperty("--sticky-toolbar-height", `${toolbar.offsetHeight}px`);
  const observer = new ResizeObserver(updateOffset);
  observer.observe(toolbar);
  tableHeaderObservers.set(host, observer);
  updateOffset();
}

function transportInfo(b) {
  const ports = parsePorts(b.ports);
  const parts = [b.throughput != null ? t("graph.perMin", { amount: fmt(b.throughput) }) : "", ports?.layout === "circle" ? t("port.circle") : ports ? PORT_SIDES.filter((s) => ports[s]).map((s) => `${PORT_ARROWS[s]}${ports[s]}`).join(" ") : ""].filter(Boolean);
  return parts.length ? ` <small class="muted">${esc(parts.join(" · "))}</small>` : "";
}

function renderNamed(kind) {
  const host = $("#tab-" + kind);
  const isB = kind === "buildings";
  const what = t(isB ? "kind.building" : "kind.item");
  const v = view.items;
  const sel = (val, cur) => (val === cur ? "selected" : "");
  const controls = isB ? "" : `<label>${t("item.filter")} <input id="item-filter" value="${esc(v.filter)}"></label><label>${t("item.tier")} <select id="item-tier"><option value="">${t("item.allTiers")}</option>${[...new Set(db.items.map((i) => i.tier))].sort((a, b) => a - b).map((tier) => `<option ${sel(String(tier), v.tier)}>${tier}</option>`).join("")}</select></label><label>${t("item.sort")} <select id="item-sort"><option value="tier-name" ${sel("tier-name", v.sort)}>${t("item.sortTierName")}</option><option value="name" ${sel("name", v.sort)}>${t("item.sortName")}</option><option value="tier" ${sel("tier", v.sort)}>${t("item.sortTier")}</option></select></label>`;
  host.innerHTML = `<div class="toolbar sticky">${isAdmin() ? `<button id="add-${kind}" class="active">${t("common.add", { what })}</button>` : ""}${controls}${kind === "items" && !db.items.length && isAdmin() ? `<button id="seed">${t("named.seed")}</button>` : ""}</div>
    <table class="sticky-head"><thead><tr><th>${t("common.icon")}</th><th>${t("common.name")}</th>${isB ? `<th>${t("named.category")}</th><th>${t("bp.status")}</th><th class="num">${t("named.powerShort")}</th><th class="num">${t("named.tempShort")}</th><th class="num">${t("named.areaShort")}</th>` : `<th class="num">${t("item.tier")}</th><th class="num">${t("item.stackSize")}</th>`}<th></th></tr></thead><tbody id="${kind}-rows"></tbody></table>`;
  stickTableHeader(host);
  const renderRows = () => {
    let list = [...db[kind]];
    if (!isB) {
      v.filter = $("#item-filter").value;
      v.tier = $("#item-tier").value;
      v.sort = $("#item-sort").value;
      const filter = v.filter.trim().toLocaleLowerCase(), tier = v.tier, sort = v.sort;
      list = list.filter((n) => (!filter || n.name.toLocaleLowerCase().includes(filter)) && (!tier || String(n.tier) === tier));
      list.sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "tier" ? a.tier - b.tier : a.tier - b.tier || a.name.localeCompare(b.name));
    }
    $("#"+kind+"-rows").innerHTML = list.map((n) => `<tr${isB ? ` class="${n.unlocked ? "bp-unlocked" : "bp-locked"}"` : ""}><td>${iconHtml(n.icon, n.name, kind)}</td><td>${esc(n.name)}</td>${isB ? `<td>${n.category ? esc(t("category." + n.category)) : "–"}${isB && n.category === "transport" ? transportInfo(n) : ""}</td><td class="status">${n.unlocked ? t("bp.unlocked") : t("bp.locked")}</td><td class="num">${powerHtml(n.power)}</td><td class="num">${n.temperature == null ? "–" : fmt(n.temperature)}</td><td class="num">${[n.build_area, n.build_area2].filter(Boolean).map(esc).join(" / ") || "–"}</td>` : `<td class="num">${n.tier}</td><td class="num">${n.stack_size ?? 100}</td>`}    <td>${isB && auth.user ? `<button data-toggle="${n.id}">${t(n.unlocked ? "bp.lock" : "bp.unlock")}</button> ` : ""}${isAdmin() ? `<button data-edit="${n.id}">${t("common.edit")}</button> <button class="danger" data-del="${n.id}">${t("common.delete")}</button>` : ""}</td></tr>`).join("");
    $("#"+kind+"-rows").querySelectorAll("[data-toggle]").forEach((b) => (b.onclick = async () => {
      const n = db.buildings.find((x) => x.id === Number(b.dataset.toggle));
      const body = { unlocked: !n.unlocked };
      if (body.unlocked) {
        const locked = db.blueprints.filter((bp) => bp.building_id === n.id && !bp.unlocked).length;
        if (locked && confirm(t("named.unlockBlueprints", { name: n.name, count: locked }))) body.with_blueprints = true;
      }
      await api("PUT", `/unlocks/buildings/${n.id}`, body);
      await loadAll();
    }));
    $("#"+kind+"-rows").querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => edit(db[kind].find((n) => n.id === Number(b.dataset.edit)))));
    $("#"+kind+"-rows").querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => { const n = db[kind].find((x) => x.id === Number(b.dataset.del)); if (!confirm(t("common.deleteConfirm", { name: n.name }))) return; await api("DELETE", `/${kind}/${n.id}`); await loadAll(); }));
  };
  const edit = (n) => {
    const ports = parsePorts(n?.ports);
    const throughputs = [...new Set([...TRANSPORT_THROUGHPUTS, ...(n?.throughput != null ? [n.throughput] : [])])].sort((a, b) => a - b);
    const transport = `<div id="b-transport" ${n?.category === "transport" ? "" : "hidden"}>
      <label class="field"><span>${t("named.throughput")}</span><select name="throughput"><option value="">–</option>${throughputs.map((v) => `<option value="${v}" ${n?.throughput === v ? "selected" : ""}>${fmt(v)}</option>`).join("")}</select></label>
      <label class="field"><span>${t("named.portLayout")}</span><select name="port-layout"><option value="sides">${t("port.sides")}</option><option value="circle" ${ports?.layout === "circle" ? "selected" : ""}>${t("port.circle")}</option></select></label>
      <div id="b-port-sides" class="field" ${ports?.layout === "circle" ? "hidden" : ""}><span>${t("named.ports")}</span><div class="row ports">${PORT_SIDES.map((s) => `<label>${PORT_ARROWS[s]} ${t("port." + s)} <input type="number" name="port-${s}" min="0" max="16" step="1" value="${ports?.[s] ?? 0}"></label>`).join("")}</div></div></div>`;
    openDialog(t(n ? "named.editTitle" : "named.addTitle", { what }),
    `<label class="field"><span>${t("common.name")}</span><input name="name" required value="${esc(n?.name)}"></label>
     <label class="field"><span>${t("named.icon")}</span><input name="icon" value="${esc(n?.icon)}"></label>` +
    (!isB ? `<label class="field"><span>${t("item.tier")}</span><input type="number" name="tier" min="0" step="1" value="${n?.tier ?? 0}"></label>
     <label class="field"><span>${t("item.stackSize")}</span><input type="number" name="stack_size" min="1" step="1" value="${n?.stack_size ?? 100}"></label>` : "") +
    (isB ? `<label class="field"><span>${t("named.category")}</span><select name="category"><option value="">–</option>${BUILDING_CATEGORIES.map((c) => `<option value="${c}" ${n?.category === c ? "selected" : ""}>${t("category." + c)}</option>`).join("")}</select></label>
     <label class="field"><span>${t("bp.status")}</span><select name="unlocked"><option value="true" ${n?.unlocked !== false ? "selected" : ""}>${t("bp.unlocked")}</option><option value="false" ${n?.unlocked === false ? "selected" : ""}>${t("bp.locked")}</option></select></label>
     <label class="field"><span>${t("named.power")}</span><input type="number" name="power" step="any" value="${n?.power ?? 0}"></label>
     <label class="field"><span>${t("named.temperature")}</span><input type="number" name="temperature" step="any" value="${n?.temperature ?? ""}"></label>
     <label class="field"><span>${t("named.buildArea")}</span>     <input name="build_area" pattern="\s*[1-9][0-9]*\s*\*\s*[1-9][0-9]*\s*" placeholder="4*4" value="${esc(n?.build_area)}"></label>
          <label class="field"><span>${t("named.buildArea2")}</span><input name="build_area2" pattern="\s*[1-9][0-9]*\s*\*\s*[1-9][0-9]*\s*" placeholder="4*4" value="${esc(n?.build_area2)}"></label>${transport}` : ""),
    async (f) => {
      const d = Object.fromEntries(new FormData(f));
      const body = { name: d.name.trim(), icon: d.icon.trim() };
      if (!isB) {
        body.tier = Number(d.tier);
        body.stack_size = Number(d.stack_size);
      }
      if (isB) {
        body.category = d.category || null;
        body.unlocked = d.unlocked === "true";
        body.power = d.power === "" ? 0 : Number(d.power);
        body.temperature = d.temperature === "" ? null : Number(d.temperature);
        body.build_area = d.build_area.replace(/\s+/g, "") || null;
        body.build_area2 = d.build_area2.replace(/\s+/g, "") || null;
        const isTransport = body.category === "transport";
        const counts = Object.fromEntries(PORT_SIDES.map((s) => [s, Math.min(16, Math.max(0, Math.floor(Number(d["port-" + s]) || 0)))]));
        body.throughput = isTransport && d.throughput !== "" ? Number(d.throughput) : null;
        body.ports = isTransport && d["port-layout"] === "circle" ? JSON.stringify({ layout: "circle", top: 2, right: 2, bottom: 2, left: 2 })
          : isTransport && PORT_SIDES.some((s) => counts[s]) ? JSON.stringify(Object.fromEntries(PORT_SIDES.filter((s) => counts[s]).map((s) => [s, counts[s]]))) : null;
      }
      let query = "";
      if (isB && n && !n.unlocked && body.unlocked) {
        const locked = db.blueprints.filter((bp) => bp.building_id === n.id && !bp.unlocked).length;
        if (locked && confirm(t("named.unlockBlueprints", { name: n.name, count: locked }))) query = "?with_blueprints=true";
      }
      if (n) await api("PUT", `/${kind}/${n.id}${query}`, body); else await api("POST", `/${kind}`, body);
      await loadAll();
    });
    const category = $("#dlg-form select[name=category]");
    if (category) category.onchange = () => { $("#b-transport").hidden = category.value !== "transport"; };
    const portLayout = $("#dlg-form select[name=port-layout]");
    if (portLayout) portLayout.onchange = () => { $("#b-port-sides").hidden = portLayout.value === "circle"; };
  };
  if (isAdmin()) $("#add-" + kind).onclick = () => edit(null);
  if (!isB) { $("#item-filter").oninput = renderRows; $("#item-tier").onchange = renderRows; $("#item-sort").onchange = renderRows; }
  renderRows();
  const seed = $("#seed");
  if (seed) seed.onclick = seedData;
}

async function seedData() {
  const names = t("seed.items", { returnObjects: true }), bnames = t("seed.buildings", { returnObjects: true });
  const it = {};
  for (const [k, icon] of [["ore", "⛏️"], ["ingot", "🧱"], ["plate", "📄"], ["rod", "📏"], ["screw", "🔩"]])
    it[k] = (await api("POST", "/items", { name: names[k], icon })).id;
  const b = {};
  for (const [k, icon, power, temperature] of [["smelter", "🔥", -4, 1200], ["constructor", "🏗️", -4, null]])
    b[k] = (await api("POST", "/buildings", { name: bnames[k], icon, power, temperature })).id;
  const bp = (name, building_id, out, amt, inputs) => api("POST", "/blueprints", { name, icon: "", building_id, output_item_id: out, output_amount: amt, inputs: inputs.map(([item_id, amount]) => ({ item_id, amount })) });
  await bp(names.ingot, b.smelter, it.ingot, 30, [[it.ore, 30]]);
  await bp(names.plate, b.constructor, it.plate, 20, [[it.ingot, 30]]);
  await bp(names.rod, b.constructor, it.rod, 15, [[it.ingot, 15]]);
  await bp(names.screw, b.constructor, it.screw, 40, [[it.rod, 10]]);
  await loadAll();
}

// ---------- CRUD: blueprints ----------

function renderBlueprints() {
  const host = $("#tab-blueprints");
  const v = view.blueprints;
  const sel = (val) => (val === v.status ? "selected" : "");
  host.innerHTML = `<div class="toolbar sticky">${isAdmin() ? `<button id="add-bp" class="active">${t("common.add", { what: t("kind.blueprint") })}</button>` : ""}
    <label>${t("bp.search")} <input id="bp-search" type="search" placeholder="${esc(t("bp.searchHint"))}" value="${esc(v.search)}"></label>
    <label>${t("bp.status")} <select id="bp-status"><option value="" ${sel("")}>${t("bp.allStatus")}</option><option value="unlocked" ${sel("unlocked")}>${t("bp.unlocked")}</option><option value="locked" ${sel("locked")}>${t("bp.locked")}</option></select></label>
    ${auth.user ? `<span class="sep"></span><label>${t("bp.tierRange")} <input id="bp-tier-from" type="number" min="0" step="1" class="tier-in" placeholder="${t("bp.tierFrom")}" value="${esc(v.tierFrom)}"> – <input id="bp-tier-to" type="number" min="0" step="1" class="tier-in" placeholder="${t("bp.tierTo")}" value="${esc(v.tierTo)}"></label>
    <button id="bp-tier-unlock" type="button">${t("bp.unlockTier")}</button><button id="bp-tier-lock" type="button">${t("bp.lockTier")}</button>` : ""}</div>
    <table class="sticky-head"><thead><tr><th>${t("common.icon")}</th><th>${t("common.name")}</th><th>${t("bp.status")}</th><th class="num">${t("item.tier")}</th><th>${t("bp.building")}</th><th>${t("bp.inputsShort")}</th><th>${t("bp.outputShort")}</th><th></th></tr></thead><tbody id="bp-rows"></tbody></table>`;
  stickTableHeader(host);

  const renderRows = () => {
    v.search = $("#bp-search").value;
    v.status = $("#bp-status").value;
    const q = v.search.trim().toLocaleLowerCase();
    const tierOf = (b) => itemById(b.output_item_id)?.tier ?? 0;
    const text = (b) => [b.name, itemById(b.output_item_id)?.name, buildingById(b.building_id)?.name, ...b.inputs.map((i) => itemById(i.item_id)?.name)].join("\n").toLocaleLowerCase();
    const list = db.blueprints
      .filter((b) => (!q || text(b).includes(q)) && (!v.status || (v.status === "unlocked") === b.unlocked))
      .sort((a, b) => tierOf(a) - tierOf(b) || a.name.localeCompare(b.name));
    $("#bp-rows").innerHTML = list.map((b) => {
      const ins = b.inputs.map((i) => `${fmt(i.amount)}× ${esc(itemById(i.item_id)?.name)}`).join(", ") || "–";
      const bld = buildingById(b.building_id);
      return `<tr class="${b.unlocked ? "bp-unlocked" : "bp-locked"}"><td>${iconHtml(blueprintIcon(b))}</td><td>${esc(b.name)}</td><td class="status">${b.unlocked ? t("bp.unlocked") : t("bp.locked")}</td><td class="num">${tierOf(b)}</td><td>${bld ? iconHtml(bld.icon, bld.name, "buildings") + " " + esc(bld.name) + (bld.unlocked ? "" : " 🔒") : "–"}</td>
        <td>${ins}</td><td>${fmt(b.output_amount)}× ${esc(itemById(b.output_item_id)?.name)}</td>
        <td>${auth.user ? `<button data-toggle="${b.id}">${t(b.unlocked ? "bp.lock" : "bp.unlock")}</button> ` : ""}${isAdmin() ? `<button data-edit="${b.id}">${t("common.edit")}</button> <button class="danger" data-del="${b.id}">${t("common.delete")}</button>` : ""}</td></tr>`;
    }).join("") || `<tr><td colspan="8" class="muted">${t("bp.noResults")}</td></tr>`;
    const rows = $("#bp-rows");
    rows.querySelectorAll("[data-toggle]").forEach((x) => (x.onclick = async () => {
      const b = db.blueprints.find((w) => w.id === Number(x.dataset.toggle));
      if (!b.unlocked && buildingById(b.building_id)?.unlocked === false) return toast(t("bp.buildingLocked"));
      await api("PUT", `/unlocks/blueprints/${b.id}`, { unlocked: !b.unlocked });
      await loadAll();
    }));
    rows.querySelectorAll("[data-edit]").forEach((x) => (x.onclick = () => editBlueprint(db.blueprints.find((b) => b.id === Number(x.dataset.edit)))));
    rows.querySelectorAll("[data-del]").forEach((x) => (x.onclick = async () => {
      const b = db.blueprints.find((w) => w.id === Number(x.dataset.del));
      if (!confirm(t("common.deleteConfirm", { name: b.name }))) return;
      await api("DELETE", `/blueprints/${b.id}`);
      await loadAll();
    }));
  };
  if (isAdmin()) $("#add-bp").onclick = () => editBlueprint(null);
  if (auth.user) {
    const bulk = async (unlocked) => {
      v.tierFrom = $("#bp-tier-from").value.trim();
      v.tierTo = $("#bp-tier-to").value.trim();
      if (v.tierFrom === "" && v.tierTo === "") return toast(t("bp.tierMissing"));
      const from = Number(v.tierFrom === "" ? v.tierTo : v.tierFrom), to = Number(v.tierTo === "" ? v.tierFrom : v.tierTo);
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from > to) return toast(t("bp.tierInvalid"));
      const count = db.blueprints.filter((b) => { const tier = itemById(b.output_item_id)?.tier ?? 0; return tier >= from && tier <= to; }).length;
      if (!count) return toast(t("bp.tierNone"));
      const range = from === to ? String(from) : `${from}–${to}`;
      if (!confirm(t(unlocked ? "bp.unlockTierConfirm" : "bp.lockTierConfirm", { count, range }))) return;
      const res = await api("PUT", "/unlocks/blueprints", { unlocked, tier_min: from, tier_max: to });
      await loadAll();
      toast(t("bp.tierDone", { changed: res.changed, skipped: res.skipped }), true);
    };
    $("#bp-tier-unlock").onclick = () => bulk(true);
    $("#bp-tier-lock").onclick = () => bulk(false);
  }
  $("#bp-search").oninput = renderRows;
  $("#bp-status").onchange = renderRows;
  renderRows();
}

function editBlueprint(bp) {
  if (!db.items.length) return toast(t("bp.itemsFirst"));
  const itemOpts = (sel) => itemsByName().map((i) => `<option value="${i.id}" ${i.id === sel ? "selected" : ""}>${esc(i.name)}</option>`).join("");
  const inputRow = (i) => `<div class="row"><select name="in-item">${itemOpts(i?.item_id)}</select><input type="number" name="in-amt" min="0.0001" step="any" required value="${i ? i.amount : 1}"><button type="button" class="danger rm">✕</button></div>`;
  // Blueprints are only possible for buildings of these categories; a building already assigned remains when editing
  const BLUEPRINT_BUILDING_CATEGORIES = ["extraction", "manufacturing", "processing"];
  const bOpts = `<option value="">${t("bp.noBuilding")}</option>` + db.buildings.filter((b) => b.id === bp?.building_id || BLUEPRINT_BUILDING_CATEGORIES.includes(b.category)).map((b) => `<option value="${b.id}" ${b.id === bp?.building_id ? "selected" : ""}>${esc(b.name)}${b.unlocked ? "" : " 🔒"}</option>`).join("");
  openDialog(t(bp ? "named.editTitle" : "named.addTitle", { what: t("kind.blueprint") }),
    `<label class="field"><span>${t("common.name")}</span><input name="name" required value="${esc(bp?.name)}"></label>
     <label class="field"><span>${t("bp.icon")}</span><input name="icon" value="${esc(bp?.icon)}"></label>
     <label class="field"><span>${t("bp.status")}</span><select name="unlocked"><option value="true" ${bp?.unlocked !== false ? "selected" : ""}>${t("bp.unlocked")}</option><option value="false" ${bp?.unlocked === false ? "selected" : ""}>${t("bp.locked")}</option></select></label>
     <label class="field"><span>${t("bp.building")}</span><select name="building">${bOpts}</select></label>
     <div class="field"><span>${t("bp.output")}</span><div class="row"><select name="out-item">${itemOpts(bp?.output_item_id)}</select><input type="number" name="out-amt" min="0.0001" step="any" required value="${bp ? bp.output_amount : 1}"></div></div>
     <div class="field"><span>${t("bp.inputs")}</span><div id="inputs">${(bp?.inputs ?? []).map(inputRow).join("")}</div><div><button type="button" id="add-in">${t("bp.addInput")}</button></div></div>`,
    async (f) => {
      const items = [...f.querySelectorAll('[name="in-item"]')].map((s) => Number(s.value));
      const amts = [...f.querySelectorAll('[name="in-amt"]')].map((s) => Number(s.value));
      const d = Object.fromEntries(new FormData(f));
      const body = {
        name: d.name.trim(), icon: d.icon.trim(),
        building_id: d.building ? Number(d.building) : null,
        output_item_id: Number(d["out-item"]), output_amount: Number(d["out-amt"]),
        unlocked: d.unlocked === "true",
        inputs: items.map((item_id, i) => ({ item_id, amount: amts[i] })),
      };
      if (body.unlocked && buildingById(body.building_id)?.unlocked === false) { toast(t("bp.buildingLocked")); return false; }
      if (bp) await api("PUT", `/blueprints/${bp.id}`, body); else await api("POST", "/blueprints", body);
      await loadAll();
    });
  const wrap = $("#inputs");
  const bind = () => wrap.querySelectorAll(".rm").forEach((b) => (b.onclick = () => b.parentElement.remove()));
  bind();
  $("#add-in").onclick = () => { wrap.insertAdjacentHTML("beforeend", inputRow(null)); bind(); };
}

// ---------- plan save / load ----------

const planData = () => JSON.stringify({ targets: plan.targets, choices: plan.choices, positions: plan.positions, blueprintVersion: plan.blueprintVersion, layout: plan.layout });

async function savePlan(asNew) {
  const name = $("#p-name").value.trim();
  if (!name) return toast(t("planner.nameRequired"));
  plan.name = name;
  const body = { name, data: planData() };
  const saved = plan.id && !asNew ? await api("PUT", `/plans/${plan.id}`, body) : await api("POST", "/plans", body);
  plan.id = saved.id;
  db.plans = await api("GET", "/plans");
  renderPlanner();
  toast(t("planner.saved"), true);
}

function loadPlan() {
  const p = db.plans.find((x) => x.id === Number($("#p-saved").value));
  if (!p) return;
  const d = JSON.parse(p.data);
  // Older plans save exactly one target (target/rate)
  const targets = Array.isArray(d.targets) ? d.targets : d.target ? [{ item: d.target, rate: d.rate }] : [];
  Object.assign(plan, { id: p.id, name: p.name, targets: targets.filter((tg) => tg.item && tg.rate > 0).map((tg) => ({ item: Number(tg.item), rate: Number(tg.rate) })), choices: d.choices ?? {}, positions: d.positions ?? {}, blueprintVersion: [1, 2, 3].includes(d.blueprintVersion) ? d.blueprintVersion : 1, layout: ["layered", "connected"].includes(d.layout) ? d.layout : "layered" });
  pv.fitted = false;
  renderPlanner();
}

// ---------- material flow matrix ----------

// Rows = produced items (output), columns = required items (input). Rows and columns are sorted the same way: by tier and name,
// with an item (according to blueprints) always appearing after its inputs.
function renderFlow() {
  const host = $("#tab-flow");
  const v = view.flow;
  host.innerHTML = `<div class="toolbar sticky">
    <label><input id="fl-unlocked" type="checkbox" ${v.unlockedOnly ? "checked" : ""}> ${t("flow.unlockedOnly")}</label>
    <label>${t("flow.search")} <input id="fl-search" type="search" value="${esc(v.search)}"></label>
    <span class="info flow-info">${t("flow.info")}</span></div><div id="fl-body"></div>`;

  const draw = () => {
    v.unlockedOnly = $("#fl-unlocked").checked;
    v.search = $("#fl-search").value;
    const bps = db.blueprints.filter((b) => !v.unlockedOnly || b.unlocked);

    const cell = new Map(); // "out>in" -> Set(amount)
    const outs = new Set(), ins = new Set();
    const outAmounts = new Map(); // out -> Set(Ausgabemenge)
    for (const b of bps) {
      if (!outAmounts.has(b.output_item_id)) outAmounts.set(b.output_item_id, new Set());
      outAmounts.get(b.output_item_id).add(b.output_amount);
      for (const inp of b.inputs) {
        outs.add(b.output_item_id);
        ins.add(inp.item_id);
        const k = b.output_item_id + ">" + inp.item_id;
        if (!cell.has(k)) cell.set(k, new Set());
        cell.get(k).add(inp.amount);
      }
    }

    // For dependencies, only count blueprints without "v2" buildings
    // (regardless of the unlock filter); only use the remaining ones for items without such a blueprint.
    const isUpgrade = (b) => /\bv([2-9]|\d{2,})\b/i.test(buildingById(b.building_id)?.name ?? "");
    const baseBps = db.blueprints.filter((b) => !isUpgrade(b));
    const hasBase = new Set(baseBps.map((b) => b.output_item_id));
    const inputsOf = new Map();
    for (const b of db.blueprints) {
      if (isUpgrade(b) && hasBase.has(b.output_item_id)) continue;
      inputsOf.set(b.output_item_id, [...(inputsOf.get(b.output_item_id) ?? []), ...b.inputs.map((i) => i.item_id)]);
    }
    const byTier = (a, b) => (itemById(a)?.tier ?? 0) - (itemById(b)?.tier ?? 0) || String(itemById(a)?.name).localeCompare(itemById(b)?.name);
    // Basic order: tier, then name. However, before each item, its (not yet placed) inputs are placed first.
    const pos = new Map();
    const place = (id, stack = new Set()) => {
      if (pos.has(id) || stack.has(id)) return;
      stack.add(id);
      [...new Set(inputsOf.get(id) ?? [])].sort(byTier).forEach((i) => place(i, stack));
      stack.delete(id);
      pos.set(id, pos.size);
    };
    [...new Set([...outs, ...ins])].filter((id) => itemById(id)).sort(byTier).forEach((id) => place(id));
    const order = (a, b) => (pos.get(a) ?? 0) - (pos.get(b) ?? 0);
    const rows = [...outs].filter((id) => itemById(id)).sort(order);
    const cols = [...ins].filter((id) => itemById(id)).sort(order);
    const shownRows = rows, shownCols = cols;

    // An input occupies the transport network from its first to its last usage (row index in `rows`)
    const span = new Map();
    for (const c of shownCols) {
      const used = rows.map((r, i) => (cell.has(r + ">" + c) ? i : -1)).filter((i) => i >= 0);
      if (used.length) span.set(c, [used[0], used[used.length - 1]]);
    }

    if (!shownRows.length || !shownCols.length) {
      $("#fl-body").innerHTML = `<p class="muted">${t("flow.empty")}</p>`;
      return;
    }
    const head = shownCols.map((c, ci) => {
      const it = itemById(c);
      const uses = shownRows.filter((r) => cell.has(r + ">" + c)).length;
      return `<th class="fl-col" data-c="${ci}" title="${esc(t("flow.usedBy", { count: uses }))}"><div>${iconHtml(it.icon, it.name)}<span>${esc(it.name)}</span></div></th>`;
    }).join("");
    const body = shownRows.map((r) => {
      const it = itemById(r);
      const ri = rows.indexOf(r);
      const tds = shownCols.map((c, ci) => {
        const amounts = cell.get(r + ">" + c);
        const [first, last] = span.get(c) ?? [-1, -1];
        if (amounts) {
          const edge = ri === first ? " first" : ri === last ? " last" : "";
          const title = `${itemById(c).name} → ${it.name}`;
          return `<td class="fl-use${edge}" data-c="${ci}" title="${esc(title)}">${[...amounts].map(fmt).join(" / ")}</td>`;
        }
        return `<td class="${ri > first && ri < last ? "fl-gap" : ""}" data-c="${ci}"></td>`;
      }).join("");
      return `<tr data-r="${ri}"><th class="fl-row">${iconHtml(it.icon, it.name)} ${esc(it.name)}<span class="muted"> · ${t("item.tier")} ${it.tier ?? 0}</span><span class="muted"> · ${[...(outAmounts.get(r) ?? [])].map(fmt).join(" / ")}×</span></th>${tds}</tr>`;
    }).join("");
    const host$ = $("#fl-body");
    host$.innerHTML = `<div class="flow-wrap"><table class="flow"><thead><tr><th class="fl-corner">${t("flow.corner")}</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;

    const table = host$.querySelector("table");
    const mark = (r, c, on, cls = "hl") => {
      table.querySelectorAll(`tbody tr[data-r="${r}"]`).forEach((e) => e.classList.toggle(cls, on));
      table.querySelectorAll(`[data-c="${c}"]`).forEach((e) => e.classList.toggle(cls, on));
    };
    // Clicked row/column remains highlighted (stored as item IDs so it persists through a redraw)
    const pinIdx = () => [v.pin?.r != null ? rows.indexOf(v.pin.r) : "", v.pin?.c != null ? shownCols.indexOf(v.pin.c) : ""];
    mark(...pinIdx(), true, "pin");
    let cur = null;
    table.onmouseover = (e) => {
      const td = e.target.closest("td,th.fl-col,th.fl-row");
      if (!td || !table.contains(td)) return;
      const next = [td.parentElement.dataset.r ?? "", td.dataset.c ?? ""];
      if (cur) mark(cur[0], cur[1], false);
      cur = next;
      mark(cur[0], cur[1], true);
    };
    table.onmouseleave = () => { if (cur) mark(cur[0], cur[1], false); cur = null; };
    table.onclick = (e) => {
      const td = e.target.closest("td,th.fl-col,th.fl-row");
      if (!td || !table.contains(td)) return;
      const r = td.parentElement.dataset.r, c = td.dataset.c;
      const next = { r: r != null ? rows[Number(r)] : null, c: c != null ? shownCols[Number(c)] : null };
      mark(...pinIdx(), false, "pin");
      v.pin = v.pin && v.pin.r === next.r && v.pin.c === next.c ? null : next;
      mark(...pinIdx(), true, "pin");
    };
  };
  const search = () => {
    v.search = $("#fl-search").value;
    const q = v.search.trim().toLocaleLowerCase();
    if (!q) return;
    const row = [...host.querySelectorAll("tbody tr")].find((r) => r.querySelector(".fl-row")?.textContent.toLocaleLowerCase().includes(q));
    if (row) {
      const wrap = host.querySelector(".flow-wrap"), heading = host.querySelector("thead");
      wrap.scrollTop += row.getBoundingClientRect().top - wrap.getBoundingClientRect().top - heading.getBoundingClientRect().height;
    }
  };
  $("#fl-unlocked").onchange = draw;
  $("#fl-search").oninput = search;
  draw();
}

// ---------- wiring ----------

function applyStaticTexts() {
  document.documentElement.lang = i18next.language;
  document.querySelectorAll("[data-i18n]").forEach((e) => (e.textContent = t(e.dataset.i18n)));
  document.querySelectorAll("[data-i18n-title]").forEach((e) => (e.title = t(e.dataset.i18nTitle)));
  document.querySelectorAll("[data-i18n-placeholder]").forEach((e) => (e.placeholder = t(e.dataset.i18nPlaceholder)));
  const counts = { planner: null, blueprints: db.blueprints.length, buildings: db.buildings.length, items: db.items.length };
  document.querySelectorAll("#tabs button").forEach((b) => {
    const n = counts[b.dataset.tab];
    b.textContent = t("tab." + b.dataset.tab) + (n == null ? "" : ` (${n})`);
  });
}

function renderAll() {
  applyStaticTexts();
  renderPlanner();
  renderBlueprints();
  renderNamed("buildings");
  renderNamed("items");
  renderFlow();
  renderManual();
  renderMap();
  applyAuthUi();
}

// Header (Login/Logout) and controls that require a user
function applyAuthUi() {
  const host = $("#auth");
  if (!auth.enabled) host.innerHTML = "";
  else if (auth.user) host.innerHTML = `<span class="user">@${esc(auth.user.login)}</span> <button id="logout" type="button">${t("auth.logout")}</button>`;
  else host.innerHTML = `<a id="login" class="btn" href="/auth/login">${t("auth.login")}</a>`;
  const logout = $("#logout");
  if (logout) logout.onclick = async () => {
    try { await api("POST", "/logout"); } catch { return; }
    mpSwitchUser("");
    location.reload();
  };
  const anon = !auth.user;
  $("#backup-export").disabled = $("#backup-import").disabled = anon;
  for (const id of ["p-saved", "p-load", "p-name", "p-save", "p-saveas", "p-del", "m-saved", "m-load", "m-name", "m-save", "m-saveas", "m-delplan"]) {
    const el = $("#" + id);
    el.title = anon ? t("auth.loginHint") : "";
    if (anon) el.disabled = true;
    else if (id !== "m-delplan") el.disabled = false;
  }
}

document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("active", x === b));
  document.querySelectorAll("main > section").forEach((s) => (s.hidden = s.id !== "tab-" + b.dataset.tab));
  if (!pv.fitted) pFit();
  pFitTitles();
  if (b.dataset.tab === "map") openMap();
}));
document.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("active", x === b));
  $("#view-graph").hidden = b.dataset.view !== "graph";
  $("#view-summary").hidden = b.dataset.view !== "summary";
  if (!pv.fitted) pFit();
  pFitTitles();
}));
pInit();
$("#p-add-target").onclick = () => {
  const id = Number($("#p-target").value);
  if (!id || isTarget(id)) return;
  plan.targets.push({ item: id, rate: defaultRate(id) ?? 60 });
  renderPlanner();
};$("#p-load").onclick = loadPlan;
$("#p-save").onclick = () => savePlan(false);
$("#p-saveas").onclick = () => savePlan(true);
$("#p-del").onclick = async () => {
  if (!plan.id || !confirm(t("planner.deleteConfirm"))) return;
  await api("DELETE", `/plans/${plan.id}`);
  plan.id = null;
  db.plans = await api("GET", "/plans");
  renderPlanner();
};

const LANG_KEY = "language";
const langSelect = $("#lang");
$("#backup-export").onclick = () => exportBackup();
$("#backup-import").onclick = () => $("#backup-file").click();
$("#backup-file").onchange = (event) => importBackup(event);
langSelect.innerHTML = LANGUAGES.map((l) => `<option value="${l.code}">${l.flag} ${l.label}</option>`).join("");
langSelect.onchange = async () => {
  await i18next.changeLanguage(langSelect.value);
  if (auth.user) await api("PUT", "/settings", { language: langSelect.value });
  renderAll();
};

async function init() {
  let lang = "en";
  await i18next.init({ lng: lang, fallbackLng: "en", supportedLngs: LANGUAGES.map((l) => l.code), resources: RESOURCES });
  langSelect.value = lang;
  applyStaticTexts();
  if (STATIC_MODE) {
    try { await Offline.init(); } catch (e) { toast(String(e?.message ?? e)); return; }
  }
  try {
    const me = await api("GET", "/me");
    auth.enabled = me.auth_enabled;
    auth.user = me.user;
  } catch { /* treat as signed out */ }
  if (auth.user) {
    const settings = await api("GET", "/settings");
    const legacy = localStorage.getItem(LANG_KEY);
    if (LANGUAGES.some((l) => l.code === legacy)) {
      await api("PUT", "/settings", { language: legacy });
      localStorage.removeItem(LANG_KEY);
      lang = legacy;
    } else if (LANGUAGES.some((l) => l.code === settings.language)) lang = settings.language;
    await i18next.changeLanguage(lang);
    langSelect.value = lang;
  }
  mpSwitchUser(auth.user?.login ?? "");
  await loadMapData();
  await loadAll();
}

init().catch((e) => toast(String(e?.message ?? e)));
