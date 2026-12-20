const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { join } = require("node:path");

const source = readFileSync(join(__dirname, "..", "static", "map.js"), "utf8");
const map = runInNewContext(`${source}\n({ column: mapColumn, groups: mapGridGroups, label: mapGridLabel, valid: validMap, onMap: markerOnMap, defaults: MAP_DEFAULTS })`, { structuredClone });

test("grid labels span A through AB", () => {
  const labels = Array.from({ length: 28 }, (_, i) => map.column(i));
  assert.equal(new Set(labels).size, 28);
  assert.equal(labels[0], "A");
  assert.equal(labels[25], "Z");
  assert.equal(labels[26], "AA");
  assert.equal(labels[27], "AB");
});

test("grid groups expand with zoom and cover the entire map", () => {
  for (const [zoom, step, count] of [[5, 1, 28], [4, 2, 14], [3, 3, 10], [2, 4, 7], [0, 4, 7]]) {
    const groups = map.groups(zoom);
    assert.equal(groups.length, count);
    for (let i = 0; i < groups.length; i++) {
      assert.equal(groups[i].start, i * step);
      assert.equal(groups[i].end, Math.min((i + 1) * step, 28));
    }
    assert.equal(groups.at(-1).end, 28);
  }
  assert.equal(map.label(0, 4, true), "A-D");
  assert.equal(map.label(24, 28, true), "Y-AB");
  assert.equal(map.label(27, 28, true), "AB");
  assert.equal(map.label(0, 4, false), "1-4");
  assert.equal(map.label(27, 28, false), "28");
});

test("map backup rejects duplicate markers and coordinates outside the map", () => {
  const data = structuredClone(map.defaults);
  const marker = { id: "1", kind: "fixed", title: "Keycard", description: "", icon: "", category: "Keycard", done: false, x: 7168, y: 0 };
  data.markers.push(marker);
  assert.equal(map.valid(data), true);
  data.markers.push({ ...marker });
  assert.equal(map.valid(data), false);
  data.markers.pop();
  marker.x = 7169;
  assert.equal(map.valid(data), false);
});

test("map validation checks personal subcategories", () => {
  const data = structuredClone(map.defaults);
  data.personalCategories.push({ id: "a", name: "Base", icon: "🏠", color: "#aabbcc" });
  assert.equal(map.valid(data), true);
  delete data.personalCategories;
  assert.equal(map.valid(data), true);
  data.personalCategories = [{ id: "a", name: "Base", icon: "", color: "red" }];
  assert.equal(map.valid(data), false);
  data.personalCategories = [{ id: "a", name: "A", icon: "", color: "#000000" }, { id: "a", name: "B", icon: "", color: "#000000" }];
  assert.equal(map.valid(data), false);
});

test("marker map assignments filter both marker types and preserve older backups", () => {
  for (const kind of ["fixed", "personal"]) {
    const marker = { id: kind, kind, title: "Test", description: "", icon: "", category: "Keycard", done: false, x: 0, y: 0 };
    const data = structuredClone(map.defaults);
    data.markers.push(marker);
    for (const [assignment, visible0, visible1] of [[undefined, true, true], ["both", true, true], ["0", true, false], ["1", false, true]]) {
      if (assignment === undefined) delete marker.mapState;
      else marker.mapState = assignment;
      const restored = JSON.parse(JSON.stringify(data));
      assert.equal(map.valid(restored), true);
      assert.equal(map.onMap(restored.markers[0], "0"), visible0);
      assert.equal(map.onMap(restored.markers[0], "1"), visible1);
    }
    for (const invalid of ["2", null, 0, []]) {
      marker.mapState = invalid;
      assert.equal(map.valid(data), false);
    }
  }
});

test("redrawing markers reuses map tiles, while switching maps updates the tile URL", () => {
  const tiles = [], markers = [];
  const L = {
    tileLayer(url) {
      const tile = { url, changes: [], addTo() { return this; }, setUrl(next) { this.changes.push(next); } };
      tiles.push(tile);
      return tile;
    },
    divIcon(options) { return options; },
    marker(position, options) {
      const marker = { position, options, addTo() { markers.push(this); return this; }, bindTooltip() {}, bindPopup() {} };
      return marker;
    },
  };
  const document = { createElement: () => ({ append() {} }) };
  const subject = runInNewContext(`${source}
    leafletMap = {};
    gridLayer = { remove() {} };
    markerLayer = { clearLayers() {} };
    mapData.grid = false;
    mapData.markers = [{ id: "1", kind: "personal", title: "Test", description: "", icon: "", category: "Test", done: false, x: 0, y: 0 }];
    ({ draw: drawMap, state: mapData })`, { structuredClone, L, document, auth: { user: null }, esc: String });

  subject.draw();
  subject.state.personalOpacity = 50;
  subject.draw();
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].changes.length, 0);
  assert.equal(markers.at(-1).options.opacity, 0.5);
  assert.equal(markers.at(-1).options.pane, "mapMarkers");
  subject.state.state = "1";
  subject.draw();
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].changes.length, 1);
  assert.match(tiles[0].changes[0], /tiles\/1\//);
});

test("offline restore replaces seeded user data with saved browser data", async () => {
  const initSqlJs = require("../static/vendor/sql-wasm.js");
  const SQL = await initSqlJs({ locateFile: (file) => join(__dirname, "..", "static", "vendor", file) });
  const offlineSource = readFileSync(join(__dirname, "..", "static", "offline-api.js"), "utf8")
    .replace("return { init, fetchApi };", "return { SCHEMA, restore, setDb(value) { db = value; } };");
  const saved = { plans: [{ id: 1, name: "Saved plan", data: "{}", updated_at: "2026-01-01" }], map: { markers: [] } };
  const offline = runInNewContext(`${offlineSource}\nOffline`, {
    localStorage: { getItem: () => JSON.stringify(saved) },
  });
  const db = new SQL.Database();
  db.run("PRAGMA foreign_keys = ON");
  db.run(offline.SCHEMA);
  db.run(readFileSync(join(__dirname, "..", "seed.sql"), "utf8"));
  assert.ok(db.exec("SELECT data FROM user_map WHERE user_id = 1")[0].values[0][0]);
  db.run(readFileSync(join(__dirname, "..", "static", "map-migration.sql"), "utf8"));

  offline.setDb(db);
  offline.restore();
  assert.deepEqual(db.exec("SELECT id, name FROM plans WHERE user_id = 1")[0].values, [[1, "Saved plan"]]);
  assert.ok(db.exec("SELECT count(*) FROM map_fixed_markers")[0].values[0][0] > 2000);
  db.close();
});

test("offline item data includes the default stack size", async () => {
  const initSqlJs = require("../static/vendor/sql-wasm.js");
  const SQL = await initSqlJs({ locateFile: (file) => join(__dirname, "..", "static", "vendor", file) });
  const offlineSource = readFileSync(join(__dirname, "..", "static", "offline-api.js"), "utf8")
    .replace("return { init, fetchApi };", "return { SCHEMA, route, setDb(value) { db = value; } };");
  const offline = runInNewContext(`${offlineSource}\nOffline`, {});
  const db = new SQL.Database();
  db.run(offline.SCHEMA);
  db.run(readFileSync(join(__dirname, "..", "seed.sql"), "utf8"));
  db.run("INSERT INTO items (name) VALUES ('Default stack size test')");
  offline.setDb(db);
  const items = offline.route("GET", "/items");
  assert.ok(items.length > 0);
  assert.equal(items.find((item) => item.name === "Default stack size test").stack_size, 100);
  db.close();
});

test("offline backups preserve fixed definitions and lock omitted unlocks", async () => {
  const initSqlJs = require("../static/vendor/sql-wasm.js");
  const SQL = await initSqlJs({ locateFile: (file) => join(__dirname, "..", "static", "vendor", file) });
  const offlineSource = readFileSync(join(__dirname, "..", "static", "offline-api.js"), "utf8")
    .replace("return { init, fetchApi };", "return { SCHEMA, route, setDb(value) { db = value; } };");
  const offline = runInNewContext(`${offlineSource}\nOffline`, { Blob, localStorage: { setItem() {} } });
  const db = new SQL.Database();
  db.run("PRAGMA foreign_keys = ON");
  db.run(offline.SCHEMA);
  db.run(readFileSync(join(__dirname, "..", "seed.sql"), "utf8"));
  db.run(readFileSync(join(__dirname, "..", "static", "map-migration.sql"), "utf8"));
  offline.setDb(db);
  const original = db.exec("SELECT id, data FROM map_fixed_markers LIMIT 1")[0].values[0];
  const backup = offline.route("GET", "/backup");
  backup.manual_templates = [{ name: "Template", nodes: [], links: [] }];
  assert.ok(backup.map.markers.every((m) => m.kind !== "fixed" || Object.keys(m).sort().join() === "done,id,kind"));
  backup.map.markers = [{ id: original[0], kind: "fixed", done: true, title: "tampered" }];
  backup.building_unlocks = [];
  backup.blueprint_unlocks = [];
  offline.route("PUT", "/backup", backup);
  assert.equal(offline.route("GET", "/backup").manual_templates[0].name, "Template");
  delete backup.manual_templates;
  offline.route("PUT", "/backup", backup);
  assert.equal(offline.route("GET", "/backup").manual_templates[0].name, "Template");
  assert.equal(db.exec("SELECT data FROM map_fixed_markers WHERE id = ?", [original[0]])[0].values[0][0], original[1]);
  assert.equal(db.exec("SELECT count(*) FROM user_building_unlocks WHERE user_id = 1 AND unlocked != 0")[0].values[0][0], 0);
  assert.equal(db.exec("SELECT count(*) FROM user_blueprint_unlocks WHERE user_id = 1 AND unlocked != 0")[0].values[0][0], 0);
  assert.equal(db.exec("SELECT done FROM map_fixed_status WHERE user_id = 1 AND marker_id = ?", [original[0]])[0].values[0][0], 1);
  db.close();
});
