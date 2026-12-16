"use strict";

const MAP_CATEGORIES = {
  "Points of Interest": ["Abandoned Base", "Food Station (Destroyed)", "Forgotten Engine", "Geo Scanner", "Helium-3 Extractor (Destroyed)", "Item Printer (Destroyed)", "Monolith", "Orbital Lander", "Ore Excavator (Destroyed)", "Personal Storage", "Storage", "Sulfur Extractor (Destroyed)", "Underground Cave"],
  Foundables: ["Dead Body", "Drone Wreck", "Keycard", "LEM Combat T1", "LEM Combat T2", "LEM Combat T3", "LEM Movement T1", "LEM Movement T2", "LEM Movement T3", "LEM Survival T1", "LEM Survival T2", "LEM Survival T3", "Rubble Pile", "Storage Box"],
  Resources: ["Titanium (Impure)", "Titanium (Normal)", "Titanium (Pure)", "Wolfram (Impure)", "Wolfram (Normal)", "Wolfram (Pure)", "Calcium (Impure)", "Calcium (Normal)", "Calcium (Pure)", "Helium-3", "Sulfur", "Goethite", "Powerium"],
  Blueprints: ["Anti-Radiation Covers", "Chemicals", "Condenser", "Electromagnetic Coil", "Electronics", "Explosive Charge", "Goethite Lattice", "Hardening Agent", "Heat Shield", "Nanosyringe", "Plastic Dust", "Rotor", "Stabilizer", "Stator", "Synthetic Silicon", "Tube", "Turbine", "Uberfilament", "Valve"],
};
const MAP_NAMES = Object.values(MAP_CATEGORIES).flat();
const MAP_DEFAULTS = { state: "0", grid: true, fixedOpacity: 100, fixedDoneOpacity: 35, personalOpacity: 100, personalDoneOpacity: 35, fixedSize: 32, personalSize: 32, fixedHideDone: false, personalHideDone: false, personalVisible: true, hidden: [], markers: [], personalCategories: [], hiddenPersonal: [] };
let mapImageFiles = [], mapData = structuredClone(MAP_DEFAULTS), leafletMap, tileLayer, tileState, gridLayer, markerLayer, mapSaveQueue = Promise.resolve();
let gridStep = 0, gridLabels = [];
const mapOpenGroups = new Set(), mapMarkerRefs = new Map();

function validMap(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  if (Object.keys(data).length === 0) return true;
  return ["0", "1"].includes(data.state) && ["grid", "fixedHideDone", "personalHideDone", "personalVisible"].every((k) => typeof data[k] === "boolean") &&
    ["fixedOpacity", "fixedDoneOpacity", "personalOpacity", "personalDoneOpacity"].every((k) => Number.isFinite(data[k]) && data[k] >= 0 && data[k] <= 100) &&
    ["fixedSize", "personalSize"].every((k) => Number.isFinite(data[k]) && data[k] >= 12 && data[k] <= 80) &&
    Array.isArray(data.hidden) && data.hidden.every((v) => MAP_NAMES.includes(v)) && Array.isArray(data.markers) && validPersonalCategories(data.personalCategories) && (data.hiddenPersonal === undefined || (Array.isArray(data.hiddenPersonal) && data.hiddenPersonal.every((v) => typeof v === "string"))) &&
    new Set(data.markers.map((m) => m?.id)).size === data.markers.length &&
    data.markers.every((m) => m && typeof m.id === "string" && ["fixed", "personal"].includes(m.kind) && typeof m.title === "string" && typeof m.description === "string" && typeof m.icon === "string" && typeof m.category === "string" && (m.kind !== "fixed" || MAP_NAMES.includes(m.category)) && (m.mapState === undefined || ["both", "0", "1"].includes(m.mapState)) && typeof m.done === "boolean" && Number.isFinite(m.x) && m.x >= 0 && m.x <= 7168 && Number.isFinite(m.y) && m.y >= 0 && m.y <= 7168);
}
function validPersonalCategories(list) {
  if (list === undefined) return true;
  return Array.isArray(list) && list.length <= 200 && new Set(list.map((c) => c?.id)).size === list.length &&
    list.every((c) => c && typeof c.id === "string" && c.id && typeof c.name === "string" && c.name.trim() && c.name.length <= 100 && typeof c.icon === "string" && c.icon.length <= 200 && /^#[0-9a-f]{6}$/i.test(c.color));
}
function personalCategory(id) { return mapData.personalCategories.find((c) => c.id === id); }
function contrastColor(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#111111" : "#ffffff";
}
function markerOnMap(marker, state) { return marker.mapState === undefined || marker.mapState === "both" || marker.mapState === state; }
async function loadMapData() {
  if (!auth.user) { mapData = structuredClone(MAP_DEFAULTS); return; }
  const data = await api("GET", "/map");
  if (!validMap(data)) throw new Error("Invalid saved map data");
  mapData = Object.keys(data).length ? { ...structuredClone(MAP_DEFAULTS), ...data } : structuredClone(MAP_DEFAULTS);
}
function saveMap() {
  if (!auth.user) return Promise.resolve();
  const snapshot = structuredClone(mapData);
  mapSaveQueue = mapSaveQueue.catch(() => {}).then(() => api("PUT", "/map", snapshot)).catch((e) => {
    toast(String(e?.message ?? e));
    throw e;
  });
  return mapSaveQueue;
}
function queueMapSave() { saveMap().catch(() => {}); }
function mapIcon(name) {
  const file = mapImageFiles.find((f) => /\.(png|webp)$/i.test(f) && f.replace(/\.[^.]+$/, "").toLowerCase() === name.toLowerCase());
  return file ? `images/map/icons/${encodeURIComponent(file)}` : "";
}
function iconMarkup(name) {
  const url = mapIcon(name);
  return url ? `<img src="${esc(url)}" alt="">` : `<span>${esc(name || "📍")}</span>`;
}
function mapColumn(n) { return n < 26 ? String.fromCharCode(65 + n) : "A" + String.fromCharCode(65 + n - 26); }
function mapGridStep(zoom) { return zoom >= 5 ? 1 : zoom >= 4 ? 2 : zoom >= 3 ? 3 : 4; }
function mapGridGroups(zoom) {
  const step = mapGridStep(zoom), groups = [];
  for (let start = 0; start < 28; start += step) groups.push({ start, end: Math.min(start + step, 28) });
  return groups;
}
function mapGridLabel(start, end, column) {
  const label = (n) => column ? mapColumn(n) : String(n + 1);
  return end - start === 1 ? label(start) : `${label(start)}-${label(end - 1)}`;
}

function positionGridLabels() {
  if (!mapData.grid || !leafletMap || !gridLabels.length) return;
  const bounds = leafletMap.getBounds();
  const top = Math.max(-224, Math.min(0, bounds.getNorth()));
  const left = Math.min(224, Math.max(0, bounds.getWest()));
  const origin = leafletMap.latLngToContainerPoint([0, 0]);
  const canvas = leafletMap.getContainer();
  canvas.classList.toggle("map-grid-top-outside", origin.y >= 18);
  canvas.classList.toggle("map-grid-left-outside", origin.x >= 38);
  for (const { marker, center, column } of gridLabels) marker.setLatLng(column ? [top, center] : [-center, left]);
}

function updateGrid() {
  if (!mapData.grid) { gridLayer.remove(); return; }
  const zoom = leafletMap.getZoom(), step = mapGridStep(zoom);
  if (step !== gridStep) {
    gridStep = step;
    gridLayer.clearLayers();
    gridLabels = [];
    const groups = mapGridGroups(zoom);
    const gridStyle = { color: "#fff", weight: 1, opacity: 0.45, interactive: false };
    for (const i of [...groups.map((group) => group.start), 28]) {
      L.polyline([[0, i * 8], [-224, i * 8]], gridStyle).addTo(gridLayer);
      L.polyline([[-i * 8, 0], [-i * 8, 224]], gridStyle).addTo(gridLayer);
    }
    for (const { start, end } of groups) {
      const center = (start + end) * 4;
      for (const column of [true, false]) {
        const icon = L.divIcon({
          className: `map-grid-label ${column ? "map-grid-column" : "map-grid-row"}`,
          html: `<span>${mapGridLabel(start, end, column)}</span>`,
          iconSize: [36, 16],
          iconAnchor: column ? [18, 0] : [0, 8],
        });
        const marker = L.marker([0, 0], { interactive: false, keyboard: false, icon }).addTo(gridLayer);
        gridLabels.push({ marker, center, column });
      }
    }
  }
  gridLayer.addTo(leafletMap);
  positionGridLabels();
}

function openMap() {
  if (!leafletMap) {
    leafletMap = L.map("map-canvas", { crs: L.CRS.Simple, minZoom: 0, maxZoom: 5, maxBounds: [[-240, -16], [16, 240]] }).setView([-112, 112], 1);
    leafletMap.createPane("mapMarkers").style.zIndex = "625";
    gridLayer = L.layerGroup();
    markerLayer = L.layerGroup().addTo(leafletMap);
    leafletMap.on("move", positionGridLabels);
    leafletMap.on("zoomend", updateGrid);
    leafletMap.on("click", (e) => {
      const x = e.latlng.lng * 32, y = -e.latlng.lat * 32;
      if (auth.user && x >= 0 && x <= 7168 && y >= 0 && y <= 7168) editMapMarker(null, x, y);
    });
  }
  leafletMap.invalidateSize();
  drawMap();
}

function drawMap() {
  if (!leafletMap) return;
  if (!tileLayer || tileState !== mapData.state) {
    const url = `images/map/tiles/${mapData.state}/{z}/{x}/{y}.webp`;
    if (tileLayer) tileLayer.setUrl(url);
    else tileLayer = L.tileLayer(url, { minZoom: 0, maxZoom: 5, noWrap: true, bounds: [[-224, 0], [0, 224]] }).addTo(leafletMap);
    tileState = mapData.state;
  }
  updateGrid();
  markerLayer.clearLayers();
  mapMarkerRefs.clear();
  for (const m of mapData.markers) {
    const fixed = m.kind === "fixed", prefix = fixed ? "fixed" : "personal";
    if (!markerOnMap(m, mapData.state) || (fixed && mapData.hidden.includes(m.category)) || (!fixed && !mapData.personalVisible) || (!fixed && mapData.hiddenPersonal.includes(personalCategory(m.category)?.id ?? "")) || (m.done && mapData[prefix + "HideDone"])) continue;
    const size = mapData[prefix + "Size"];
    let icon;
    if (fixed) icon = L.divIcon({ className: "map-marker", html: iconMarkup(m.category), iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
    else {
      const color = personalCategory(m.category)?.color ?? "#808080";
      icon = L.divIcon({ className: "map-marker-rect", iconSize: [0, 0], iconAnchor: [0, 0],
        html: `<div class="map-pm" style="--c:${color};--fg:${contrastColor(color)};height:${size}px;font-size:${Math.round(size * 0.5)}px">${m.icon ? `<span class="map-pm-icon">${iconMarkup(m.icon)}</span>` : ""}<span>${esc(m.title)}</span></div>` });
    }
    const marker = L.marker([-m.y / 32, m.x / 32], { pane: "mapMarkers", icon, opacity: mapData[prefix + (m.done ? "DoneOpacity" : "Opacity")] / 100 }).addTo(markerLayer);
    const label = m.title || (fixed ? m.category : personalCategory(m.category)?.name ?? "");
    marker.bindTooltip(label);
    mapMarkerRefs.set(m.id, marker);
    const box = document.createElement("div");
    const title = document.createElement("strong"); title.textContent = label; box.append(title);
    const desc = document.createElement("p"); desc.textContent = m.description; box.append(desc);
    if (auth.user) {
      const done = document.createElement("button"); done.textContent = t(m.done ? "map.undo" : "map.done"); done.onclick = () => { m.done = !m.done; queueMapSave(); renderMap(); };
      const edit = document.createElement("button"); edit.textContent = t("common.edit"); edit.onclick = () => editMapMarker(m); edit.hidden = fixed && STATIC_MODE;
      const del = document.createElement("button"); del.hidden = fixed && STATIC_MODE; del.textContent = t("common.delete"); del.onclick = () => { if (confirm(t("map.deleteConfirm"))) { mapData.markers = mapData.markers.filter((v) => v.id !== m.id); queueMapSave(); renderMap(); } };
      box.append(done, edit, del);
    }
    marker.bindPopup(box);
  }
}

function editMapMarker(marker, x, y) {
  const m = marker || { kind: "personal", title: "", description: "", category: MAP_NAMES[0], icon: "", done: false, x: Math.round(x), y: Math.round(y) };
  const options = MAP_NAMES.map((n) => `<option value="${esc(n)}" ${m.category === n ? "selected" : ""}>${esc(n)}</option>`).join("");
    const personalOptions = `<option value="">${t("map.subNone")}</option>` + mapData.personalCategories.map((c) => `<option value="${esc(c.id)}" ${m.kind === "personal" && m.category === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("");
    const fixedKind = STATIC_MODE ? "" : `<option value="fixed" ${m.kind === "fixed" ? "selected" : ""}>${t("map.fixed")}</option>`;
  openDialog(t(marker ? "map.editMarker" : "map.addMarker"), `
    <label class="field"><span>${t("map.kind")}</span><select name="kind"><option value="personal" ${m.kind === "personal" ? "selected" : ""}>${t("map.personal")}</option>${fixedKind}</select></label>
    <label class="field"><span>${t("map.markerState")}</span><select name="mapState"><option value="both" ${!m.mapState || m.mapState === "both" ? "selected" : ""}>${t("map.both")}</option><option value="0" ${m.mapState === "0" ? "selected" : ""}>${t("map.radioactive")}</option><option value="1" ${m.mapState === "1" ? "selected" : ""}>${t("map.clean")}</option></select></label>
    <label class="field"><span>${t("map.title")}</span><input name="title" maxlength="200" value="${esc(m.title)}" required></label>
    <label class="field"><span>${t("map.description")}</span><textarea name="description" maxlength="4000">${esc(m.description)}</textarea></label>
    <label class="field" id="map-fixed-category"><span>${t("map.category")}</span><select name="fixedCategory">${options}</select></label>
    <label class="field" id="map-personal-category"><span>${t("map.subcategory")}</span><select name="personalCategory">${personalOptions}</select></label>
    <label class="field" id="map-personal-icon"><span>${t("map.icon")}</span><input name="icon" maxlength="200" value="${esc(m.icon)}"></label>
    <div class="row"><label>X <input name="x" type="number" min="0" max="7168" step="any" value="${m.x}" required></label><label>Y <input name="y" type="number" min="0" max="7168" step="any" value="${m.y}" required></label></div>
    <label><input name="done" type="checkbox" ${m.done ? "checked" : ""}> ${t("map.done")}</label>`, async (form) => {
    const d = new FormData(form), kind = d.get("kind"), mapState = d.get("mapState");
    if (!["both", "0", "1"].includes(mapState)) { toast(t("err.invalid")); return false; }
    const next = { id: marker?.id || crypto.randomUUID(), kind, mapState, title: d.get("title").trim(), description: d.get("description"), category: kind === "fixed" ? d.get("fixedCategory") : d.get("personalCategory"), icon: d.get("icon").trim(), x: Number(d.get("x")), y: Number(d.get("y")), done: d.has("done") };
    if (!next.title || (kind === "fixed" && !next.category)) { toast(t("map.required")); return false; }
    const previous = structuredClone(mapData.markers);
    if (marker) mapData.markers = mapData.markers.map((item) => item.id === marker.id ? next : item);
    else mapData.markers.push(next);
    try { await saveMap(); } catch (e) { mapData.markers = previous; drawMap(); throw e; }
    renderMap();
  });
  const form = $("#dlg-form"), update = () => {
    const fixed = form.elements.kind.value === "fixed";
    $("#map-fixed-category").hidden = !fixed;
    $("#map-personal-category").hidden = fixed;
    $("#map-personal-icon").hidden = fixed;
  };
  form.elements.kind.onchange = update; update();
}

function personalSubHtml(c) {
  const id = c?.id ?? "";
  const markers = mapData.markers.filter((m) => m.kind === "personal" && (c ? m.category === id : !personalCategory(m.category)));
  const color = c?.color ?? "#808080";
  const check = `<input type="checkbox" data-map-personal-cat="${esc(id)}" style="accent-color:${color}" ${mapData.hiddenPersonal.includes(id) ? "" : "checked"}>`;
  const head = c
    ? `${check}${c.icon ? `<span class="map-sub-icon">${iconMarkup(c.icon)}</span>` : ""}<span class="map-sub-name">${esc(c.name)}</span><b>${markers.length}</b><button type="button" data-map-sub-edit="${esc(id)}" title="${t("common.edit")}">✎</button><button type="button" class="danger" data-map-sub-del="${esc(id)}" title="${t("common.delete")}">✕</button>`
    : `${check}<span class="map-sub-name">${t("map.subNone")}</span><b>${markers.length}</b>`;
  return `<div class="map-sub-group"><div class="map-sub">${head}</div>${markers.map((m) => `<button type="button" class="map-personal-item" data-map-personal="${esc(m.id)}">${m.icon ? `<span class="map-sub-icon">${iconMarkup(m.icon)}</span>` : ""}<span>${esc(m.title)}</span></button>`).join("")}</div>`;
}

function editPersonalCategory(category) {
  const c = category || { id: "", name: "", icon: "", color: "#808080" };
  openDialog(t(category ? "map.subEdit" : "map.subAdd"), `
    <label class="field"><span>${t("map.subName")}</span><input name="name" maxlength="100" value="${esc(c.name)}" required></label>
    <label class="field"><span>${t("map.icon")}</span><input name="icon" maxlength="200" value="${esc(c.icon)}"></label>
    <label class="field"><span>${t("map.subColor")}</span><input name="color" type="color" value="${esc(c.color)}"></label>`, async (form) => {
    const d = new FormData(form), name = d.get("name").trim();
    if (!name) { toast(t("map.required")); return false; }
    const next = { id: c.id || crypto.randomUUID(), name, icon: d.get("icon").trim(), color: d.get("color") };
    const previous = structuredClone(mapData.personalCategories);
    mapData.personalCategories = category ? mapData.personalCategories.map((v) => v.id === c.id ? next : v) : [...mapData.personalCategories, next];
    try { await saveMap(); } catch (e) { mapData.personalCategories = previous; throw e; }
    renderMap();
  });
}

function renderMap() {
  const host = $("#tab-map");
  if (!host.firstElementChild) host.innerHTML = `<aside class="map-sidebar"></aside><div class="map-main"><div class="map-toolbar toolbar"></div><div id="map-canvas"></div></div>`;
  const sidebar = $(".map-sidebar", host), toolbar = $(".map-toolbar", host);
  toolbar.innerHTML = `<label>${t("map.state")} <select id="map-state"><option value="0">${t("map.radioactive")}</option><option value="1">${t("map.clean")}</option></select></label>
    <label><input type="checkbox" id="map-grid" ${mapData.grid ? "checked" : ""}> ${t("map.grid")}</label>
    <button id="map-export" type="button">${t("map.export")}</button><button id="map-import" type="button">${t("map.import")}</button><input id="map-file" type="file" accept=".json,application/json" hidden>
    <span class="info">${t("map.hint")}</span>`;
  $("#map-state").value = mapData.state;
  $("#map-state").onchange = (e) => { mapData.state = e.target.value; queueMapSave(); updateMapCounts(); drawMap(); };
  $("#map-grid").onchange = (e) => { mapData.grid = e.target.checked; queueMapSave(); drawMap(); };
  $("#map-export").disabled = $("#map-import").disabled = !auth.user;
  $("#map-export").onclick = exportBackup;
  $("#map-import").onclick = () => $("#map-file").click();
  $("#map-file").onchange = importBackup;
  const disabled = "";
  sidebar.innerHTML = `<div class="toolbar"><button id="map-show-all" ${disabled}>${t("map.showAll")}</button><button id="map-hide-all" ${disabled}>${t("map.hideAll")}</button></div>
    ${["fixed", "personal"].map((kind) => `<details><summary>${t("map." + kind)}</summary>
      ${kind === "personal" ? `<label><input type="checkbox" data-map-bool="personalVisible" ${mapData.personalVisible ? "checked" : ""} ${disabled}> ${t("map.visible")}</label>` : ""}
      ${[["Opacity", "opacity"], ["DoneOpacity", "doneOpacity"], ["Size", "size"]].map(([key, label]) => `<label>${t("map." + label)} <input type="range" min="${key === "Size" ? 12 : 0}" max="${key === "Size" ? 80 : 100}" value="${mapData[kind + key]}" data-map-range="${kind + key}" ${disabled}><output>${mapData[kind + key]}</output></label>`).join("")}
      <label><input type="checkbox" data-map-bool="${kind}HideDone" ${mapData[kind + "HideDone"] ? "checked" : ""} ${disabled}> ${t("map.hideDone")}</label></details>`).join("")}
    ${Object.entries(MAP_CATEGORIES).map(([category, names]) => `<div class="map-group" data-map-group="${esc(category)}"><div class="map-group-head"><button type="button" class="map-group-name" data-map-group-toggle="${esc(category)}">${esc(category)}</button><button type="button" class="map-group-fold" data-map-group-fold="${esc(category)}" aria-expanded="${mapOpenGroups.has(category)}">${mapOpenGroups.has(category) ? "▲" : "▼"}</button></div><div class="map-group-body" ${mapOpenGroups.has(category) ? "" : "hidden"}>${names.map((name) => `<label class="map-category"><input type="checkbox" data-map-category="${esc(name)}" ${mapData.hidden.includes(name) ? "" : "checked"} ${disabled}>${iconMarkup(name)}<span>${esc(name)}</span><b data-map-count="${esc(name)}"></b></label>`).join("")}</div></div>`)    .join("")}
        <div class="map-group" data-map-group="__personal"><div class="map-group-head"><button type="button" class="map-group-name" data-map-group-toggle="__personal">${t("map.personal")} (${mapData.markers.filter((m) => m.kind === "personal").length})</button><button type="button" id="map-sub-add" class="map-group-fold" title="${t("map.subAdd")}">+</button><button type="button" class="map-group-fold" data-map-group-fold="__personal" aria-expanded="${mapOpenGroups.has("__personal")}">${mapOpenGroups.has("__personal") ? "▲" : "▼"}</button></div><div class="map-group-body" ${mapOpenGroups.has("__personal") ? "" : "hidden"}>
                  ${personalSubHtml(null)}${mapData.personalCategories.map(personalSubHtml).join("")}</div></div>`;
  updateMapCounts();
  $("#map-sub-add").onclick = () => editPersonalCategory();
  sidebar.querySelectorAll("[data-map-personal-cat]").forEach((el) => {
    el.onchange = () => {
      const id = el.dataset.mapPersonalCat;
      mapData.hiddenPersonal = mapData.hiddenPersonal.filter((v) => v !== id);
      if (!el.checked) mapData.hiddenPersonal.push(id);
      queueMapSave(); drawMap();
    };
  });
  sidebar.querySelectorAll("[data-map-sub-edit]").forEach((el) => { el.onclick = () => editPersonalCategory(personalCategory(el.dataset.mapSubEdit)); });
  sidebar.querySelectorAll("[data-map-sub-del]").forEach((el) => {
    el.onclick = async () => {
      if (!confirm(t("map.subDeleteConfirm"))) return;
      const id = el.dataset.mapSubDel, previous = structuredClone(mapData);
      mapData.personalCategories = mapData.personalCategories.filter((c) => c.id !== id);
      mapData.hiddenPersonal = mapData.hiddenPersonal.filter((v) => v !== id);
      mapData.markers.forEach((m) => { if (m.kind === "personal" && m.category === id) m.category = ""; });
      try { await saveMap(); } catch { mapData = previous; }
      renderMap();
    };
  });
  sidebar.querySelectorAll("[data-map-personal]").forEach((el) => {
    el.onclick = () => {
      const m = mapData.markers.find((v) => v.id === el.dataset.mapPersonal);
      if (!m || !leafletMap) return;
      leafletMap.setView([-m.y / 32, m.x / 32], Math.max(leafletMap.getZoom(), 3));
      mapMarkerRefs.get(m.id)?.openPopup();
    };
  });
  sidebar.querySelectorAll("[data-map-group-fold]").forEach((el) => {
    el.onclick = () => {
      const group = el.dataset.mapGroupFold, body = el.closest(".map-group").querySelector(".map-group-body");
      body.hidden = !body.hidden;
      el.textContent = body.hidden ? "▼" : "▲";
      el.setAttribute("aria-expanded", String(!body.hidden));
      if (body.hidden) mapOpenGroups.delete(group); else mapOpenGroups.add(group);
    };
  });
  sidebar.querySelectorAll("[data-map-group-toggle]").forEach((el) => {
    el.onclick = () => {
      if (el.dataset.mapGroupToggle === "__personal") {
        const ids = ["", ...mapData.personalCategories.map((c) => c.id)];
        const show = !mapData.personalVisible || ids.some((id) => mapData.hiddenPersonal.includes(id));
        mapData.hiddenPersonal = show ? [] : ids;
        if (show) mapData.personalVisible = true;
        const box = sidebar.querySelector("[data-map-bool=personalVisible]");
        if (box) box.checked = mapData.personalVisible;
        el.closest(".map-group").querySelectorAll("[data-map-personal-cat]").forEach((b) => { b.checked = show; });
        queueMapSave(); drawMap();
        return;
      }
      const names = MAP_CATEGORIES[el.dataset.mapGroupToggle], show = names.some((n) => mapData.hidden.includes(n));
      mapData.hidden = mapData.hidden.filter((n) => !names.includes(n));
      if (!show) mapData.hidden.push(...names);
      el.closest(".map-group").querySelectorAll("[data-map-category]").forEach((box) => { box.checked = show; });
      queueMapSave(); drawMap();
    };
  });
  $("#map-show-all").onclick = () => { mapData.hidden = []; mapData.hiddenPersonal = []; mapData.personalVisible = true; mapData.fixedHideDone = false; mapData.personalHideDone = false; queueMapSave(); renderMap(); };
  $("#map-hide-all").onclick = () => { mapData.hidden = [...MAP_NAMES]; mapData.personalVisible = false; queueMapSave(); renderMap(); };
  sidebar.querySelectorAll("[data-map-range]").forEach((el) => { el.oninput = () => { mapData[el.dataset.mapRange] = Number(el.value); el.nextElementSibling.value = el.value; drawMap(); }; el.onchange = () => queueMapSave(); });
  sidebar.querySelectorAll("[data-map-bool]").forEach((el) => { el.onchange = () => { mapData[el.dataset.mapBool] = el.checked; queueMapSave(); drawMap(); }; });
  sidebar.querySelectorAll("[data-map-category]").forEach((el) => { el.onchange = () => { mapData.hidden = mapData.hidden.filter((n) => n !== el.dataset.mapCategory); if (!el.checked) mapData.hidden.push(el.dataset.mapCategory); queueMapSave(); drawMap(); }; });
  drawMap();
}
function updateMapCounts() {
  document.querySelectorAll("[data-map-count]").forEach((el) => {
    el.textContent = mapData.markers.filter((m) => m.kind === "fixed" && m.category === el.dataset.mapCount && markerOnMap(m, mapData.state)).length;
  });
}

async function exportBackup() {
  try {
    let handle;
    if (window.showSaveFilePicker) handle = await window.showSaveFilePicker({ suggestedName: "production-planner-backup.json", types: [{ description: "JSON", accept: { "application/json": [".json"] } }] });
    await mapSaveQueue;
    const data = { format: "production-planner", version: 1, userdata: await api("GET", "/backup"), browser: { language: localStorage.getItem(LANG_KEY), manualDraft: JSON.parse(localStorage.getItem(STORE_KEY) || "null") } };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    if (blob.size > 32 * 1024 * 1024) throw new Error(t("map.backupTooLarge"));
    if (handle) {
      const file = await handle.createWritable(); await file.write(blob); await file.close();
    } else {
      const url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = "production-planner-backup.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch (e) { if (e.name !== "AbortError") toast(String(e.message || e)); }
}
async function importBackup(event) {
  const file = event.target.files[0]; event.target.value = "";
  if (!file) return;
  try {
    if (file.size > 32 * 1024 * 1024) throw new Error(t("map.backupInvalid"));
    const backup = JSON.parse(await file.text());
    if (!backup || backup.format !== "production-planner" || backup.version !== 1 || !backup.userdata || !validMap(backup.userdata.map) || !backup.browser ||
        (backup.browser.language !== null && !LANGUAGES.some((l) => l.code === backup.browser.language)) ||
        (backup.browser.manualDraft !== null && (typeof backup.browser.manualDraft !== "object" || Array.isArray(backup.browser.manualDraft) || !Array.isArray(backup.browser.manualDraft.nodes) || !Array.isArray(backup.browser.manualDraft.links)))) throw new Error(t("map.backupInvalid"));
    if (!confirm(t("map.importConfirm"))) return;
    await mapSaveQueue;
    await api("PUT", "/backup", backup.userdata);
    if (backup.browser.manualDraft) localStorage.setItem(STORE_KEY, JSON.stringify({ ...backup.browser.manualDraft, owner: auth.user.login, planId: null }));
    else localStorage.removeItem(STORE_KEY);
    if (backup.browser.language) localStorage.setItem(LANG_KEY, backup.browser.language);
    else localStorage.removeItem(LANG_KEY);
    location.reload();
  } catch (e) { toast(String(e.message || e)); }
}
