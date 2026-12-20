use crate::{
    ApiError, ApiResult, AppState, AuthUser, MAX_PLAN_BYTES, MAX_PLANS_PER_USER, Plan, err,
    validate_plan,
};
use axum::{Json, extract::State, http::StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{FromRow, Sqlite, Transaction};

#[derive(Serialize, Deserialize, FromRow)]
struct Unlock {
    id: i64,
    unlocked: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Backup {
    version: u8,
    plans: Vec<Plan>,
    manual_plans: Vec<Plan>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    manual_templates: Option<Value>,
    building_unlocks: Vec<Unlock>,
    blueprint_unlocks: Vec<Unlock>,
    map: Value,
}

fn validate_map(map: &Value) -> Result<String, ApiError> {
    if !map.is_object() {
        return Err((StatusCode::BAD_REQUEST, "Invalid map data".into()));
    }
    let data = serde_json::to_string(map).map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    if data.len() > 5 * MAX_PLAN_BYTES {
        return Err((
            StatusCode::PAYLOAD_TOO_LARGE,
            "Map data is too large".into(),
        ));
    }
    Ok(data)
}

async fn read_map(
    tx: &mut Transaction<'_, Sqlite>,
    user_id: i64,
    fixed: bool,
) -> Result<Value, ApiError> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT substr(key, 5), value FROM settings WHERE user_id = ? AND key LIKE 'map.%'",
    )
    .bind(user_id)
    .fetch_all(&mut **tx)
    .await
    .map_err(err)?;
    let mut map = serde_json::Map::new();
    for (key, value) in rows {
        map.insert(key, serde_json::from_str(&value).map_err(json_error)?);
    }
    let categories: Vec<String> = sqlx::query_scalar(
        "SELECT data FROM map_personal_categories WHERE user_id = ? ORDER BY id",
    )
    .bind(user_id)
    .fetch_all(&mut **tx)
    .await
    .map_err(err)?;
    let mut markers: Vec<String> =
        sqlx::query_scalar("SELECT data FROM map_personal_markers WHERE user_id = ? ORDER BY id")
            .bind(user_id)
            .fetch_all(&mut **tx)
            .await
            .map_err(err)?;
    let fixed_rows: Vec<String> = if fixed {
        sqlx::query_scalar("SELECT json_set(f.data, '$.done', json(CASE WHEN COALESCE(s.done, 0) != 0 THEN 'true' ELSE 'false' END)) FROM map_fixed_markers f LEFT JOIN map_fixed_status s ON s.marker_id = f.id AND s.user_id = ? ORDER BY f.id")
            .bind(user_id).fetch_all(&mut **tx).await.map_err(err)?
    } else {
        sqlx::query_scalar("SELECT json_object('id', marker_id, 'kind', 'fixed', 'done', json(CASE WHEN done != 0 THEN 'true' ELSE 'false' END)) FROM map_fixed_status WHERE user_id = ? AND done != 0 ORDER BY marker_id")
            .bind(user_id).fetch_all(&mut **tx).await.map_err(err)?
    };
    markers.extend(fixed_rows);
    let parse = |values: Vec<String>| -> Result<Vec<Value>, ApiError> {
        values
            .into_iter()
            .map(|s| serde_json::from_str(&s).map_err(json_error))
            .collect()
    };
    map.insert("markers".into(), json!(parse(markers)?));
    map.insert("personalCategories".into(), json!(parse(categories)?));
    Ok(Value::Object(map))
}

async fn write_map(
    tx: &mut Transaction<'_, Sqlite>,
    user_id: i64,
    map: &Value,
    write_fixed: bool,
) -> Result<(), ApiError> {
    validate_map(map)?;
    for table in [
        "map_personal_markers",
        "map_personal_categories",
        "map_fixed_status",
    ] {
        sqlx::query(&format!("DELETE FROM {table} WHERE user_id = ?"))
            .bind(user_id)
            .execute(&mut **tx)
            .await
            .map_err(err)?;
    }
    sqlx::query("DELETE FROM settings WHERE user_id = ? AND key LIKE 'map.%'")
        .bind(user_id)
        .execute(&mut **tx)
        .await
        .map_err(err)?;
    let obj = map
        .as_object()
        .ok_or((StatusCode::BAD_REQUEST, "Invalid map".into()))?;
    for (key, value) in obj {
        if key == "markers" || key == "personalCategories" {
            continue;
        }
        sqlx::query("INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)")
            .bind(user_id)
            .bind(format!("map.{key}"))
            .bind(value.to_string())
            .execute(&mut **tx)
            .await
            .map_err(err)?;
    }
    for (key, table) in [
        ("markers", "map_personal_markers"),
        ("personalCategories", "map_personal_categories"),
    ] {
        let Some(values) = obj.get(key) else { continue };
        let values = values
            .as_array()
            .ok_or((StatusCode::BAD_REQUEST, "Invalid map list".into()))?;
        for value in values {
            let id = value
                .get("id")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .ok_or((StatusCode::BAD_REQUEST, "Invalid map id".into()))?;
            if key == "markers" && value.get("kind").and_then(Value::as_str) == Some("fixed") {
                let done = value
                    .get("done")
                    .and_then(Value::as_bool)
                    .ok_or((StatusCode::BAD_REQUEST, "Invalid marker status".into()))?;
                sqlx::query(
                    "INSERT INTO map_fixed_status (user_id, marker_id, done) VALUES (?, ?, ?)",
                )
                .bind(user_id)
                .bind(id)
                .bind(done)
                .execute(&mut **tx)
                .await
                .map_err(err)?;
                if write_fixed {
                    let mut definition = value.clone();
                    definition.as_object_mut().unwrap().remove("done");
                    sqlx::query("INSERT INTO map_fixed_markers (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data")
                        .bind(id).bind(definition.to_string()).execute(&mut **tx).await.map_err(err)?;
                }
            } else {
                if key == "markers" && value.get("kind").and_then(Value::as_str) != Some("personal")
                {
                    return Err((StatusCode::BAD_REQUEST, "Invalid marker kind".into()));
                }
                sqlx::query(&format!(
                    "INSERT INTO {table} (user_id, id, data) VALUES (?, ?, ?)"
                ))
                .bind(user_id)
                .bind(id)
                .bind(value.to_string())
                .execute(&mut **tx)
                .await
                .map_err(err)?;
            }
        }
    }
    if write_fixed {
        sqlx::query("DELETE FROM map_fixed_markers WHERE id NOT IN (SELECT marker_id FROM map_fixed_status WHERE user_id = ?)")
            .bind(user_id).execute(&mut **tx).await.map_err(err)?;
    }
    Ok(())
}

pub async fn map_get(AuthUser(user): AuthUser, State(s): State<AppState>) -> ApiResult<Value> {
    let mut tx = s.pool.begin().await.map_err(err)?;
    let map = read_map(&mut tx, user.id, true).await?;
    tx.commit().await.map_err(err)?;
    Ok(Json(map))
}

pub async fn map_put(
    AuthUser(user): AuthUser,
    State(s): State<AppState>,
    Json(map): Json<Value>,
) -> Result<StatusCode, ApiError> {
    let mut tx = s.pool.begin().await.map_err(err)?;
    write_map(&mut tx, user.id, &map, user.is_admin).await?;
    tx.commit().await.map_err(err)?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn settings_get(AuthUser(user): AuthUser, State(s): State<AppState>) -> ApiResult<Value> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT key, value FROM settings WHERE user_id = ? AND key NOT LIKE 'map.%'",
    )
    .bind(user.id)
    .fetch_all(&s.pool)
    .await
    .map_err(err)?;
    let mut result = serde_json::Map::new();
    for (key, value) in rows {
        result.insert(key, serde_json::from_str(&value).map_err(json_error)?);
    }
    Ok(Json(Value::Object(result)))
}

fn json_error(e: serde_json::Error) -> ApiError {
    (StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
}

pub async fn settings_put(
    AuthUser(user): AuthUser,
    State(s): State<AppState>,
    Json(settings): Json<Value>,
) -> Result<StatusCode, ApiError> {
    let obj = settings
        .as_object()
        .ok_or((StatusCode::BAD_REQUEST, "Invalid settings".into()))?;
    if obj.keys().any(|key| key.starts_with("map.")) || settings.to_string().len() > MAX_PLAN_BYTES
    {
        return Err((StatusCode::BAD_REQUEST, "Invalid settings".into()));
    }
    let mut tx = s.pool.begin().await.map_err(err)?;
    for (key, value) in obj {
        sqlx::query("INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value")
            .bind(user.id).bind(key).bind(value.to_string()).execute(&mut *tx).await.map_err(err)?;
    }
    tx.commit().await.map_err(err)?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn backup_get(AuthUser(user): AuthUser, State(s): State<AppState>) -> ApiResult<Backup> {
    let mut tx = s.pool.begin().await.map_err(err)?;
    let plans = sqlx::query_as::<_, Plan>("SELECT id, name, data FROM plans WHERE user_id = ?")
        .bind(user.id)
        .fetch_all(&mut *tx)
        .await
        .map_err(err)?;
    let manual_plans =
        sqlx::query_as::<_, Plan>("SELECT id, name, data FROM manual_plans WHERE user_id = ?")
            .bind(user.id)
            .fetch_all(&mut *tx)
            .await
            .map_err(err)?;
    let templates: Option<String> = sqlx::query_scalar(
        "SELECT value FROM settings WHERE user_id = ? AND key = 'manualTemplates'",
    )
    .bind(user.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(err)?;
    let manual_templates = Some(match templates {
        Some(value) => serde_json::from_str(&value).map_err(json_error)?,
        None => json!([]),
    });
    let building_unlocks = sqlx::query_as::<_, Unlock>(
        "SELECT b.id, 1 AS unlocked FROM buildings b LEFT JOIN user_building_unlocks u ON u.building_id = b.id AND u.user_id = ? WHERE COALESCE(u.unlocked, b.unlocked) != 0",
    )
    .bind(user.id)
    .fetch_all(&mut *tx)
    .await
    .map_err(err)?;
    let blueprint_unlocks = sqlx::query_as::<_, Unlock>(
        "SELECT bp.id, 1 AS unlocked FROM blueprints bp LEFT JOIN user_blueprint_unlocks u ON u.blueprint_id = bp.id AND u.user_id = ? LEFT JOIN buildings b ON b.id = bp.building_id LEFT JOIN user_building_unlocks ub ON ub.building_id = b.id AND ub.user_id = ?1 WHERE COALESCE(u.unlocked, bp.unlocked) != 0 AND COALESCE(ub.unlocked, b.unlocked, 1) != 0",
    )
    .bind(user.id)
    .fetch_all(&mut *tx)
    .await
    .map_err(err)?;
    let map = read_map(&mut tx, user.id, false).await?;
    tx.commit().await.map_err(err)?;
    Ok(Json(Backup {
        version: 1,
        plans,
        manual_plans,
        manual_templates,
        building_unlocks,
        blueprint_unlocks,
        map,
    }))
}

pub async fn backup_put(
    AuthUser(user): AuthUser,
    State(s): State<AppState>,
    Json(backup): Json<Backup>,
) -> Result<StatusCode, ApiError> {
    if backup.version != 1
        || backup.plans.len() > MAX_PLANS_PER_USER as usize
        || backup.manual_plans.len() > MAX_PLANS_PER_USER as usize
    {
        return Err((
            StatusCode::BAD_REQUEST,
            "Invalid backup version or plan count".into(),
        ));
    }
    for p in backup.plans.iter().chain(&backup.manual_plans) {
        validate_plan(p)?;
        serde_json::from_str::<Value>(&p.data)
            .map_err(|_| (StatusCode::BAD_REQUEST, "Invalid plan data".into()))?;
    }
    validate_map(&backup.map)?;
    if let Some(templates) = &backup.manual_templates {
        if !templates.is_array() || templates.to_string().len() > MAX_PLAN_BYTES {
            return Err((StatusCode::BAD_REQUEST, "Invalid manual templates".into()));
        }
    }
    let mut tx = s.pool.begin().await.map_err(err)?;
    for table in [
        "plans",
        "manual_plans",
        "user_building_unlocks",
        "user_blueprint_unlocks",
    ] {
        sqlx::query(&format!("DELETE FROM {table} WHERE user_id = ?"))
            .bind(user.id)
            .execute(&mut *tx)
            .await
            .map_err(err)?;
    }
    for (table, column, source) in [
        ("user_building_unlocks", "building_id", "buildings"),
        ("user_blueprint_unlocks", "blueprint_id", "blueprints"),
    ] {
        sqlx::query(&format!(
            "INSERT INTO {table} (user_id, {column}, unlocked) SELECT ?, id, 0 FROM {source}"
        ))
        .bind(user.id)
        .execute(&mut *tx)
        .await
        .map_err(err)?;
    }
    for (table, plans) in [
        ("plans", &backup.plans),
        ("manual_plans", &backup.manual_plans),
    ] {
        for p in plans {
            sqlx::query(&format!(
                "INSERT INTO {table} (user_id, name, data) VALUES (?, ?, ?)"
            ))
            .bind(user.id)
            .bind(&p.name)
            .bind(&p.data)
            .execute(&mut *tx)
            .await
            .map_err(err)?;
        }
    }
    if let Some(templates) = &backup.manual_templates {
        sqlx::query("INSERT INTO settings (user_id, key, value) VALUES (?, 'manualTemplates', ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value")
            .bind(user.id).bind(templates.to_string()).execute(&mut *tx).await.map_err(err)?;
    }
    for (table, column, unlocks) in [
        (
            "user_building_unlocks",
            "building_id",
            &backup.building_unlocks,
        ),
        (
            "user_blueprint_unlocks",
            "blueprint_id",
            &backup.blueprint_unlocks,
        ),
    ] {
        for u in unlocks {
            sqlx::query(&format!(
                "INSERT INTO {table} (user_id, {column}, unlocked) VALUES (?, ?, ?) ON CONFLICT(user_id, {column}) DO UPDATE SET unlocked = excluded.unlocked"
            ))
            .bind(user.id)
            .bind(u.id)
            .bind(u.unlocked)
            .execute(&mut *tx)
            .await
            .map_err(err)?;
        }
    }
    write_map(&mut tx, user.id, &backup.map, false).await?;
    tx.commit().await.map_err(err)?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::{AuthConfig, User};
    use sqlx::sqlite::SqlitePoolOptions;
    use std::sync::Arc;

    fn user(id: i64) -> AuthUser {
        AuthUser(User {
            id,
            login: format!("user{id}"),
            is_admin: false,
        })
    }

    #[tokio::test]
    async fn backup_is_atomic_and_user_scoped() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::raw_sql(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE users (id INTEGER PRIMARY KEY, github_id INTEGER UNIQUE NOT NULL, login TEXT NOT NULL);
             CREATE TABLE plans (id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT NOT NULL, data TEXT NOT NULL);
             CREATE TABLE manual_plans (id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT NOT NULL, data TEXT NOT NULL);
             CREATE TABLE buildings (id INTEGER PRIMARY KEY, unlocked INTEGER NOT NULL DEFAULT 1);
             CREATE TABLE blueprints (id INTEGER PRIMARY KEY, unlocked INTEGER NOT NULL DEFAULT 1, building_id INTEGER);
             CREATE TABLE user_building_unlocks (user_id INTEGER, building_id INTEGER REFERENCES buildings(id), unlocked INTEGER, PRIMARY KEY(user_id, building_id));
             CREATE TABLE user_blueprint_unlocks (user_id INTEGER, blueprint_id INTEGER REFERENCES blueprints(id), unlocked INTEGER, PRIMARY KEY(user_id, blueprint_id));
             CREATE TABLE user_map (user_id INTEGER PRIMARY KEY, data TEXT NOT NULL);
             CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);"
        ).execute(&pool).await.unwrap();
        let auth = Arc::new(AuthConfig::from_env(&pool).await);
        sqlx::raw_sql(
            "INSERT INTO users (id, github_id, login) VALUES (2, 2, 'other');
                       INSERT INTO buildings VALUES (1, 1), (2, 1);
                       INSERT INTO blueprints VALUES (1, 1, 1), (2, 1, 1);
                       INSERT INTO user_building_unlocks VALUES (1, 2, 0);
                       INSERT INTO user_blueprint_unlocks VALUES (1, 2, 0);
                       INSERT INTO plans (user_id, name, data) VALUES (1, 'mine', '{}'), (2, 'other', '{}');
                       INSERT INTO user_map VALUES
                       (1, '{\"test\":1,\"markers\":[{\"id\":\"fixed\",\"kind\":\"fixed\",\"title\":\"Shared\",\"done\":true},{\"id\":\"personal\",\"kind\":\"personal\",\"title\":\"Private\",\"done\":false}],\"personalCategories\":[{\"id\":\"cat\",\"name\":\"Private\"}]}'),
                       (2, '{\"test\":2,\"markers\":[{\"id\":\"fixed\",\"kind\":\"fixed\",\"title\":\"Alternative\",\"done\":false}]}');",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::raw_sql(include_str!("../static/map-migration.sql"))
            .execute(&pool)
            .await
            .unwrap();
        let legacy: String = sqlx::query_scalar("SELECT data FROM map_legacy_fixed_definitions WHERE user_id = 2 AND marker_id = 'fixed'")
            .fetch_one(&pool).await.unwrap();
        assert_eq!(serde_json::from_str::<Value>(&legacy).unwrap()["title"], "Alternative");
        let state = AppState {
            pool: pool.clone(),
            auth,
        };
        settings_put(
            user(1),
            State(state.clone()),
            Json(json!({"language": "de", "manualTemplates": [{"name": "mine"}]})),
        )
        .await
        .unwrap();
        let Json(settings) = settings_get(user(1), State(state.clone())).await.unwrap();
        assert_eq!(settings["language"], "de");
        let Json(other_settings) = settings_get(user(2), State(state.clone())).await.unwrap();
        assert!(other_settings.get("language").is_none());
        let Json(mut backup) = backup_get(user(1), State(state.clone())).await.unwrap();
        assert_eq!(backup.plans.len(), 1);
        assert_eq!(backup.manual_templates.as_ref().unwrap()[0]["name"], "mine");
        assert_eq!(backup.map["test"], 1);
        assert_eq!(backup.building_unlocks.len(), 1);
        assert_eq!(backup.blueprint_unlocks.len(), 1);
        assert_eq!(
            backup.map["markers"][1],
            json!({"id":"fixed","kind":"fixed","done":true})
        );
        backup.building_unlocks.push(Unlock {
            id: 999,
            unlocked: true,
        });
        assert!(
            backup_put(user(1), State(state.clone()), Json(backup))
                .await
                .is_err()
        );
        let Json(mut unchanged) = backup_get(user(1), State(state.clone())).await.unwrap();
        assert_eq!(unchanged.plans[0].name, "mine");
        assert_eq!(unchanged.map["test"], 1);
        unchanged.manual_templates = Some(json!([{"name": "restored"}]));
        backup_put(user(1), State(state.clone()), Json(unchanged))
            .await
            .unwrap();
        let Json(mut old_backup) = backup_get(user(1), State(state.clone())).await.unwrap();
        assert_eq!(
            old_backup.manual_templates.as_ref().unwrap()[0]["name"],
            "restored"
        );
        old_backup.manual_templates = None;
        backup_put(user(1), State(state.clone()), Json(old_backup))
            .await
            .unwrap();
        let Json(settings) = settings_get(user(1), State(state.clone())).await.unwrap();
        assert_eq!(settings["manualTemplates"][0]["name"], "restored");
        let locked: i64 = sqlx::query_scalar(
            "SELECT unlocked FROM user_building_unlocks WHERE user_id = 1 AND building_id = 2",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(locked, 0);
        let fixed: String =
            sqlx::query_scalar("SELECT data FROM map_fixed_markers WHERE id = 'fixed'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&fixed).unwrap()["title"],
            "Shared"
        );
        let Json(other) = backup_get(user(2), State(state)).await.unwrap();
        assert_eq!(other.plans[0].name, "other");
        assert_eq!(other.map["test"], 2);
        assert_eq!(other.manual_templates.unwrap(), json!([]));
    }
}
