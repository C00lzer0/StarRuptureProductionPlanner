# 🏭 Production Planner for StarRupture

[Deutsch](#deutsch) | [English](#english)

---

## Deutsch

**Production Planner** ist ein lokales Web-Tool zur Planung von Produktionsketten im Spiel **StarRupture**. Man hinterlegt Items, Gebäude und Blueprints (Rezepte); der Planer berechnet daraus den kompletten Produktionsbaum für ein Zielitem mit gewünschter Rate.

> 🤖 Dieses Tool wurde mithilfe von KI (GitHub Copilot) erstellt.

### Funktionen

- **Planer**: Startet leer; beliebig viele Zielitems hinzufügen und ihre Mengen per Klick auf die Node ändern. Ein Standard-Blueprint (1, V2/V2 A oder V2 B) gilt für Nodes ohne eigene Auswahl; falls nicht freigeschaltet, wird Blueprint 1 oder ein anderer freigeschalteter Blueprint verwendet. Nodes lassen sich verschieben und ihre Positionen im Plan speichern. Farbige Verbindungen zeigen Item und Menge und werden standardmäßig beim Verschieben um Nodes herumgeführt; mehrere Eingänge werden dabei versetzt dargestellt. Andere Verbindungsstile sind auswählbar. Die Ansicht passt den Graphen ein; beide Planer bieten ein Linien- oder Punkteraster.
- Für den Produktionsgraphen stehen eine Ebenenanordnung und eine verbindungsorientierte Ebenenanordnung zur Reduzierung von Kreuzungen zur Auswahl. Die Auswahl wird im Plan gespeichert; beim Wechsel werden manuell verschobene Nodes nach Bestätigung zurückgesetzt.
- **Manueller Planer**: Anschlüsse durch Ziehen oder zwei Klicks verbinden; Rail V1/V2/V3 gilt für neue Verbindungen. Der Verbindungsstil (Bézier, orthogonal, abgerundet oder automatisch um Gebäude herum) und das Einrasten am Raster sind auswählbar. Beide Einstellungen gelten für die aktuelle Ansicht; standardmäßig sind Bézier und Rasterfang aktiviert. Ausgewählte Schienen können mit +/- auf- oder abgewertet und, sofern die Anschlussrichtungen es erlauben, umgekehrt werden. Gebäude-Eingänge sind nicht an einzelne Items gebunden; direkt verbundene Produktionsgebäude benötigen jedoch ein passendes Rezept. Item-Symbole mit Mengen zeigen verfügbare und fehlende Eingaben; rote Schienen warnen vor Überlastung oder fehlendem Nachschub. Die deterministische Schätzung verteilt Bedarf in Gebäudereihenfolge über kürzeste gerichtete Wege und berücksichtigt Kapazität sowie fehlende Vorprodukte; sie ist keine vollständige Simulation. Umschalt+Ziehen wählt mehrere Gebäude, Strg+Klick oder Strg+Ziehen ergänzt die Auswahl; ausgewählte Gebäude lassen sich gemeinsam verschieben oder als benutzerbezogene Blueprint-Vorlage mit Rezepten und internen Verbindungen speichern und erneut platzieren.
- Die einklappbare Seitenleiste enthält Gebäude, Pläne, Blueprint-Vorlagen und Einstellungen; ein erneuter Klick auf den aktiven Tab klappt sie ein. Das Raster kann ausgeschaltet oder als Punkte, gestrichelte Linien oder Linien angezeigt werden. Blueprints werden unter dem Gebäudesymbol über ein Menü mit Ausgabe-Icons gewählt; F kehrt eine ausgewählte Schiene um.
- **Materialfluss**: Matrix aller Blueprints (Zeilen = produziertes Item, Spalten = benötigte Inputs, nach Produktionsstufe sortiert). Die Suche scrollt zur ersten passenden Ausgabezeile, ohne die Matrix zu filtern.
- **Pläne speichern**: Pläne benennen, speichern, laden und löschen.
- **Karte**: Leaflet-Karte mit beiden Spielzuständen, zuschaltbarem 28×28-Raster (A–AB / 1–28) und benutzerbezogenen fixen und persönlichen Markern. Die Randbeschriftung bleibt beim Verschieben sichtbar; beim Herauszoomen fasst das Raster 2, 3 bzw. 4 Zellen zusammen. Ein Klick auf die Karte erstellt einen Marker; vorhandene Marker lassen sich bearbeiten, erledigen und löschen. Marker können einem oder beiden Kartenzuständen zugeordnet werden; ältere Marker gelten für beide. Der Snapshot enthält die gespeicherten Marker des lokalen Benutzers (ca. 2.500 fixe Marker von MetaForge für beide Kartenzustände). Die vier Hauptkategorien (Points of Interest, Foundables, Resources, Blueprints) lassen sich über den Pfeil rechts ein-/ausklappen; ein Klick auf den Kategorienamen blendet alle Unterkategorien ein bzw. aus. Persönliche Marker werden als Rechtecke mit Titel und optionalem Icon links davon dargestellt und haben eine eigene Kategoriegruppe: „+“ im Kopf legt Unterkategorien an, ✎ bearbeitet, ✕ löscht sie (Name, Icon, Farbe; Standard Grau). Marker nutzen die Farbe ihrer Unterkategorie, werden darunter aufgelistet („Keine Unterkategorie“ zuerst) und jede Unterkategorie hat eine Ein-/Ausblend-Checkbox in ihrer Farbe; ein Klick auf den Gruppennamen schaltet alle um. Auf GitHub Pages sind fixe Marker schreibgeschützt (kein Erstellen, Bearbeiten, Löschen; „erledigt“ bleibt möglich), persönliche Marker funktionieren normal. Icons werden anhand des Unterkategorienamens unter `images/map/icons/` als PNG oder WebP gefunden. Kacheln liegen unter `images/map/tiles/0/` und `images/map/tiles/1/`.
- **Backup**: Über das Hauptmenü lassen sich gespeicherte Pläne, Blueprint-Vorlagen, freigeschaltete Gebäude und Blueprints sowie persönliche Kartendaten und Marker-Einstellungen als JSON exportieren und nach Bestätigung importieren (maximal 32 MiB). Nicht aufgeführte Gebäude und Blueprints sind nach dem Import gesperrt. Fixe Markerdefinitionen, Sprache und lokaler manueller Entwurf sind nicht enthalten; ältere Backups behalten vorhandene Vorlagen und überschreiben keine fixen Marker.
- **Blueprints, Gebäude, Items**: Verwaltung (anlegen, bearbeiten, löschen) inklusive Icons, Tier und Stapelgröße (standardmäßig 100), Energie (negativ = Verbrauch, positiv = Erzeugung), Temperatur, Baufläche, Kategorie und Freischalt-Status. Transportgebäude haben zusätzlich einen optionalen Durchsatz (Items/min, z. B. 120/240/480 bei den Rails) und wahlweise Anschlüsse je Seite oder acht kreisförmige Anschlüsse wie beim Drone Roundabout, die im manuellen Planer angezeigt werden. Beim Entsperren eines Gebäudes wird nachgefragt, ob auch dessen Blueprints entsperrt werden sollen; Blueprints lassen sich zusätzlich per Tier bzw. Tier-Bereich gesammelt sperren/entsperren.
- **Mehrsprachig**: Oberfläche auf Deutsch, Englisch, Spanisch und Französisch (i18next); die Sprache wird pro Benutzer in den Einstellungen gespeichert.
- **Lokale Datenhaltung**: SQLite-Datenbank, die beim ersten Start automatisch angelegt, mit dem Datenbank-Snapshot aus `seed.sql` gefüllt und bei Bedarf migriert wird. Der Snapshot enthält auch lokale Pläne, Freischaltungen und Kartendaten.

Fixe Markerdefinitionen sind gemeinsam; persönliche Marker, Kategorien, Erledigt-Status und Einstellungen gehören dem jeweiligen Benutzer. Bei der Migration abweichender Definitionen desselben fixen Markers wird die Definition des Benutzers mit der niedrigsten ID verwendet; andere Versionen bleiben in `map_legacy_fixed_definitions` erhalten. Auf einem Server dürfen nur Administratoren fixe Definitionen bearbeiten.

### Technik

- Backend: Rust (Edition 2024), [axum](https://github.com/tokio-rs/axum), [sqlx](https://github.com/launchbadge/sqlx) (SQLite), tokio
- Frontend: statisches HTML/CSS/JavaScript ohne Build-Schritt (`static/`)
- Icons: `images/`

### Voraussetzungen

- [Rust](https://www.rust-lang.org/tools/install) (aktuelle stabile Version mit Edition 2024)

### Starten

```bash
cargo run --release
```

Anschließend im Browser <http://127.0.0.1:3000> öffnen. Beenden mit `Strg+C`.

### Konfiguration (Umgebungsvariablen)

| Variable        | Standard                         | Beschreibung                   |
|-----------------|----------------------------------|--------------------------------|
| `BIND`          | `127.0.0.1:3000`                 | Adresse und Port des Servers   |
| `DATABASE_PATH` | `<Projektordner>/productionplanner.db` | Pfad zur SQLite-Datenbank |
| `GITHUB_CLIENT_ID` | – | Client-ID der GitHub-OAuth-App (aktiviert den Mehrbenutzerbetrieb) |
| `GITHUB_CLIENT_SECRET` | – | Client-Secret der GitHub-OAuth-App |
| `PUBLIC_URL`    | –                                | Öffentliche Basis-URL, z. B. `https://planner.example.com` (für den OAuth-Callback) |
| `ADMIN_GITHUB_LOGINS` | –                          | Kommagetrennte GitHub-Logins mit Adminrechten |

### Mehrbenutzerbetrieb (öffentliches Hosting)

Ohne `GITHUB_CLIENT_ID` läuft die App im lokalen Einzelnutzer-Modus: kein Login, jeder Zugreifer ist Admin. Deshalb startet der Server in diesem Modus nur, wenn `BIND` eine lokale Adresse ist.

Für den öffentlichen Betrieb eine [GitHub-OAuth-App](https://github.com/settings/developers) anlegen (Callback-URL: `<PUBLIC_URL>/auth/callback`) und die Variablen `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `PUBLIC_URL` und `ADMIN_GITHUB_LOGINS` setzen. Der Server sollte hinter HTTPS laufen (z. B. Reverse Proxy); bei einer `https://`-`PUBLIC_URL` erhält das Session-Cookie das `Secure`-Flag. GitHub Pages reicht nicht aus, da der Rust-Server laufen muss.

- **Pro Benutzer getrennt:** Pläne, manuelle Pläne und der Freischalt-Status von Gebäuden und Blueprints. Fremde Daten sind weder les- noch änderbar (Zugriffe darauf liefern 404).
- **Gemeinsame Stammdaten:** Items, Gebäude und Blueprints sind für alle lesbar, aber nur für Admins änderbar. Der Status im Bearbeiten-Dialog ist der Standardwert für alle; jeder angemeldete Benutzer kann ihn für sich mit „Sperren/Freischalten“ überschreiben.
- **Ohne Anmeldung:** Planer und manueller Planer lassen sich nutzen, Speichern ist deaktiviert.
- **Sessions:** zufälliges Token im `HttpOnly`/`SameSite=Lax`-Cookie, in der Datenbank nur als SHA-256-Hash, 30 Tage gültig. Schreibende Anfragen mit fremdem `Origin` werden abgelehnt.
- **Bestandsdaten:** Pläne aus der Einzelnutzer-Zeit gehören im lokalen Modus dem Benutzer `local`, im Mehrbenutzerbetrieb dem ersten Admin, der sich anmeldet.
- Die Sprache und Karteneinstellungen werden pro Benutzer in der Datenbank gespeichert.

Hier könnt Ihr die Website testen: https://c00lzer0.github.io/StarRuptureProductionPlanner/

### Projektstruktur

```text
src/main.rs         Backend (REST-API unter /api, Schema, Migrationen)
src/auth.rs         GitHub-Login, Sessions, Zugriffsrechte
static/             Frontend (index.html, app.js, offline-api.js, locales.js, style.css)
images/             Item- und Gebäude-Icons
seed.sql            Datenbank-Snapshot für neue Datenbanken
productionplanner.db  SQLite-Datenbank
scripts/build-pages.mjs  Baut die statische Variante für GitHub Pages (dist/)
```

### GitHub Pages (ohne Backend)

Die App läuft zusätzlich als rein statische Seite: Beim Start lädt der Browser `seed.sql` in eine SQLite-Datenbank im Arbeitsspeicher ([sql.js](https://github.com/sql-js/sql.js), `static/offline-api.js` ersetzt die REST-API). Pläne, manuelle Pläne und Freischaltungen werden lokal im Browser (`localStorage`) gespeichert – Cookies wären mit ca. 4 KB zu klein. Die Daten gelten pro Browser und gehen beim Löschen der Websitedaten verloren. Stammdaten (Items, Gebäude, Blueprints) sind dort schreibgeschützt; Login und Adminfunktionen entfallen.

Bereits im Browser gespeicherte Benutzerdaten ersetzen die entsprechenden Daten aus dem Snapshot. `seed.sql` enthält lokale Benutzerdaten und wird bei GitHub Pages öffentlich bereitgestellt; vor einer Veröffentlichung den Inhalt prüfen.

Einrichtung: In den Repository-Einstellungen unter *Pages* als Quelle „GitHub Actions“ wählen. Der Workflow `.github/workflows/pages.yml` veröffentlicht bei jedem Push auf `master`/`main`. Lokal testen: `node scripts/build-pages.mjs` und `dist/` mit einem beliebigen statischen Webserver ausliefern.

---

## English

**Production Planner** is a local web tool for planning production chains in the game **StarRupture**. You maintain items, buildings and blueprints (recipes); the planner then calculates the complete production tree for a target item at a desired rate.

> 🤖 This tool was created with the help of AI (GitHub Copilot).

### Features

- **Planner**: starts empty; add any number of target items and click a node to change its amount. Choose a default blueprint for nodes without an explicit selection; the highest setting prefers V2 B, then V2 A, V2 and the default, using unlocked blueprints. Drag nodes and save their positions with the plan; nodes are 6×2 grid cells and optionally snap to the grid when dragged. Colored connections show the item and rate and by default reroute around nodes as they move, with multiple inputs offset for clarity; other connection styles are available. The graph fits the view, and both planners offer line or dot grids.
- Choose between layered and connection-aware layered graph layouts, the latter aiming to reduce crossings. The choice is saved with the plan; switching layouts resets manually moved nodes after confirmation.
- **Manual planner**: drag or click ports to connect them; choose Rail V1/V2/V3 for new connections and use +/- to upgrade or downgrade a selected rail. Choose Bézier, orthogonal, rounded or automatic obstacle-avoiding connections, and toggle snap to grid. These are current-view settings; Bézier and snapping are enabled by default. Reverse connections when port directions permit. Inputs accept any item on any port, but directly connected production buildings must have compatible recipes. Item icons and rates show whether demand can be met; red rails indicate insufficient capacity or supply. The deterministic estimate assigns demand in building order along shortest directed paths, accounting for capacity and upstream shortages; it is not a full simulation. Shift-drag selects a rectangle, Ctrl-click or Ctrl-drag adds nodes, and selected nodes can be moved together or saved as user-specific blueprint templates with recipes and internal rails for reuse.
- The collapsible sidebar contains buildings, plans, blueprint templates and settings; click the active tab again to collapse it. The grid can be hidden or shown as dots, dashed lines or lines. Choose a blueprint below the building icon from a menu with output item icons; press F to reverse a selected rail.
- **Material flow**: matrix of all blueprints (rows = produced item, columns = required inputs, sorted by production stage). Search scrolls to the first matching output row without filtering the matrix.
- **Saved plans**: name, save, load and delete plans.
- **Map**: Leaflet map with both game states, an optional 28×28 grid (A–AB / 1–28), and per-user fixed and personal markers. Edge labels remain visible while panning; zooming out groups the grid into 2, 3 or 4 cells. Click the map to add a marker; existing markers can be edited, completed and deleted. Markers can be assigned to either or both map states; older markers appear on both. The snapshot includes the local user's saved markers (about 2,500 fixed markers captured from MetaForge for both map states). The four main categories (Points of Interest, Foundables, Resources, Blueprints) fold/unfold with the arrow on the right; clicking the category name shows or hides all its subcategories. Personal markers are drawn as rectangles showing their title, with an optional icon to the left, and have their own category group: use "+" in its header to create, ✎ to edit and ✕ to delete personal subcategories (name, icon, colour; default gray). Markers use their subcategory's colour, are listed under it ("No subcategory" first) and each subcategory has a show/hide checkbox in its colour; clicking the group name toggles all of them. On GitHub Pages fixed markers are read-only (no create, edit or delete; "done" can still be toggled) while personal markers work as usual. Subcategory icons are loaded from `images/map/icons/` by name as PNG or WebP. Tiles are stored under `images/map/tiles/0/` and `images/map/tiles/1/`.
- **Backup**: Export saved plans, blueprint templates, unlocked buildings and blueprints, personal map data and marker settings as JSON from the main menu, and import them after confirmation (32 MiB maximum). Buildings and blueprints not listed in the backup are locked on import. Fixed marker definitions, language and the local manual draft are excluded; older backups preserve existing templates and do not overwrite fixed markers.
- **Blueprints, buildings, items**: manage (create, edit, delete) including icons, tier and stack size (default 100), power (negative = consumption, positive = generation), temperature, build area, category and unlock status. Transport buildings additionally have an optional throughput (items/min, e.g. 120/240/480 for the rails) and either connections per side or eight circular connections as on the Drone Roundabout, shown in the manual planner. Unlocking a building asks whether its blueprints should be unlocked as well; blueprints can also be locked/unlocked in bulk by tier or tier range.
- **Multilingual**: UI in German, English, Spanish and French (i18next); language is stored in per-user settings.
- **Local data storage**: SQLite database, created automatically on first start, filled with the database snapshot from `seed.sql` and migrated when necessary. The snapshot also contains local plans, unlocks and map data.

Fixed marker definitions are shared; personal markers, categories, completion status and settings belong to each user. When migrating conflicting definitions of the same fixed marker, the lowest user ID's definition is used; other versions remain in `map_legacy_fixed_definitions`. On a server, only administrators can edit fixed definitions.

### Tech stack

- Backend: Rust (edition 2024), [axum](https://github.com/tokio-rs/axum), [sqlx](https://github.com/launchbadge/sqlx) (SQLite), tokio
- Frontend: static HTML/CSS/JavaScript, no build step (`static/`)
- Icons: `images/`

### Requirements

- [Rust](https://www.rust-lang.org/tools/install) (a recent stable version supporting edition 2024)

### Run

```bash
cargo run --release
```

Then open <http://127.0.0.1:3000> in your browser. Stop with `Ctrl+C`.

### Configuration (environment variables)

| Variable        | Default                          | Description                    |
|-----------------|----------------------------------|--------------------------------|
| `BIND`          | `127.0.0.1:3000`                 | Server address and port        |
| `DATABASE_PATH` | `<project folder>/productionplanner.db` | Path to the SQLite database |
| `GITHUB_CLIENT_ID` | – | Client ID of the GitHub OAuth app (enables multi-user mode) |
| `GITHUB_CLIENT_SECRET` | – | Client secret of the GitHub OAuth app |
| `PUBLIC_URL`    | –                                | Public base URL, e.g. `https://planner.example.com` (for the OAuth callback) |
| `ADMIN_GITHUB_LOGINS` | –                          | Comma-separated GitHub logins with admin rights |

### Multi-user mode (public hosting)

Without `GITHUB_CLIENT_ID` the app runs in local single-user mode: no login, every visitor is an admin. Therefore the server only starts in this mode if `BIND` is a local address.

For public hosting, create a [GitHub OAuth app](https://github.com/settings/developers) (callback URL: `<PUBLIC_URL>/auth/callback`) and set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `PUBLIC_URL` and `ADMIN_GITHUB_LOGINS`. Run the server behind HTTPS (e.g. a reverse proxy); with an `https://` `PUBLIC_URL` the session cookie gets the `Secure` flag. GitHub Pages is not sufficient because the Rust server has to run.

- **Separated per user:** plans, manual plans and the unlock state of buildings and blueprints. Other users' data can neither be read nor changed (such requests return 404).
- **Shared master data:** items, buildings and blueprints are readable by everyone but only editable by admins. The status in the edit dialog is the default for everyone; every signed-in user can override it for themselves with "Lock/Unlock".
- **Signed out:** the planner and manual planner can be used, saving is disabled.
- **Sessions:** random token in an `HttpOnly`/`SameSite=Lax` cookie, stored in the database only as a SHA-256 hash, valid for 30 days. Write requests with a foreign `Origin` are rejected.
- **Existing data:** plans from the single-user era belong to the user `local` in local mode, or to the first admin who signs in in multi-user mode.
- Language and map settings are stored per user in the database.

### Project structure

```text
src/main.rs         Backend (REST API under /api, schema, migrations)
src/auth.rs         GitHub login, sessions, access rights
static/             Frontend (index.html, app.js, offline-api.js, locales.js, style.css)
images/             Item and building icons
seed.sql            Database snapshot for new databases
productionplanner.db  SQLite database
scripts/build-pages.mjs  Builds the static GitHub Pages version (dist/)
```

### GitHub Pages (no backend)

The app also runs as a purely static site: on startup the browser loads `seed.sql` into an in-memory SQLite database ([sql.js](https://github.com/sql-js/sql.js); `static/offline-api.js` replaces the REST API). Plans, manual plans and unlock states are stored locally in the browser (`localStorage`) – cookies are limited to about 4 KB, which is too small. Data is per browser and is lost when site data is cleared. Master data (items, buildings, blueprints) is read-only there; login and admin features are not available.

Previously saved browser data replaces the corresponding snapshot data. `seed.sql` contains local user data and is publicly served on GitHub Pages; review it before publishing.

Setup: in the repository settings under *Pages*, select "GitHub Actions" as the source. The workflow `.github/workflows/pages.yml` publishes on every push to `master`/`main`. To test locally, run `node scripts/build-pages.mjs` and serve `dist/` with any static web server.

You can test the site here: https://c00lzer0.github.io/StarRuptureProductionPlanner/