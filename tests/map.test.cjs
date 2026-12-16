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

  offline.setDb(db);
  offline.restore();
  assert.deepEqual(db.exec("SELECT id, name FROM plans WHERE user_id = 1")[0].values, [[1, "Saved plan"]]);
  const restored = JSON.parse(db.exec("SELECT data FROM user_map WHERE user_id = 1")[0].values[0][0]);
  const seededFixed = restored.markers.filter((m) => m.kind === "fixed");
  assert.ok(seededFixed.length > 2000);
  db.close();
});
