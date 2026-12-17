CREATE TABLE settings_new (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
INSERT INTO settings_new SELECT users.id, settings.key, json_quote(settings.value) FROM users CROSS JOIN settings;
INSERT OR REPLACE INTO settings_new
SELECT user_map.user_id, 'map.' || j.key, user_map.data -> j.fullkey
FROM user_map, json_each(user_map.data) j
WHERE j.key NOT IN ('markers', 'personalCategories');
DROP TABLE settings;
ALTER TABLE settings_new RENAME TO settings;

CREATE TABLE map_fixed_markers (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE map_legacy_fixed_definitions (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  marker_id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (user_id, marker_id)
);
CREATE TABLE map_personal_markers (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (user_id, id)
);
CREATE TABLE map_personal_categories (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (user_id, id)
);
CREATE TABLE map_fixed_status (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  marker_id TEXT NOT NULL,
  done INTEGER NOT NULL,
  PRIMARY KEY (user_id, marker_id)
);
INSERT OR IGNORE INTO map_fixed_markers
SELECT json_extract(m.value, '$.id'), json_remove(m.value, '$.done')
FROM user_map, json_each(user_map.data, '$.markers') m
WHERE json_extract(m.value, '$.kind') = 'fixed' ORDER BY user_map.user_id;
INSERT OR REPLACE INTO map_legacy_fixed_definitions
SELECT user_map.user_id, json_extract(m.value, '$.id'), json_remove(m.value, '$.done')
FROM user_map, json_each(user_map.data, '$.markers') m
JOIN map_fixed_markers f ON f.id = json_extract(m.value, '$.id')
WHERE json_extract(m.value, '$.kind') = 'fixed' AND json_remove(m.value, '$.done') != f.data;
INSERT OR REPLACE INTO map_fixed_status
SELECT user_map.user_id, json_extract(m.value, '$.id'), COALESCE(json_extract(m.value, '$.done'), 0)
FROM user_map, json_each(user_map.data, '$.markers') m
WHERE json_extract(m.value, '$.kind') = 'fixed';
INSERT OR REPLACE INTO map_personal_markers
SELECT user_map.user_id, json_extract(m.value, '$.id'), m.value
FROM user_map, json_each(user_map.data, '$.markers') m
WHERE json_extract(m.value, '$.kind') = 'personal';
INSERT OR REPLACE INTO map_personal_categories
SELECT user_map.user_id, json_extract(c.value, '$.id'), c.value
FROM user_map, json_each(user_map.data, '$.personalCategories') c;
DROP TABLE user_map;
