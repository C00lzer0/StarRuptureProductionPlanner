use crate::{
    ApiError, ApiResult, AppState, AuthUser, MAX_PLAN_BYTES, MAX_PLANS_PER_USER, Plan, err,
    validate_plan,
};
use axum::{Json, extract::State, http::StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::FromRow;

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

pub async fn map_get(AuthUser(user): AuthUser, State(s): State<AppState>) -> ApiResult<Value> {
    let data: Option<String> = sqlx::query_scalar("SELECT data FROM user_map WHERE user_id = ?")
        .bind(user.id)
        .fetch_optional(&s.pool)
        .await
        .map_err(err)?;
    let map = match data {
        Some(data) => serde_json::from_str(&data)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?,
        None => json!({}),
    };
    Ok(Json(map))
}

pub async fn map_put(
    AuthUser(user): AuthUser,
    State(s): State<AppState>,
    Json(map): Json<Value>,
) -> Result<StatusCode, ApiError> {
    let data = validate_map(&map)?;
    sqlx::query("INSERT INTO user_map (user_id, data) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data")
        .bind(user.id).bind(data).execute(&s.pool).await.map_err(err)?;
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
    let building_unlocks = sqlx::query_as::<_, Unlock>(
        "SELECT building_id AS id, unlocked FROM user_building_unlocks WHERE user_id = ?",
    )
    .bind(user.id)
    .fetch_all(&mut *tx)
    .await
    .map_err(err)?;
    let blueprint_unlocks = sqlx::query_as::<_, Unlock>(
        "SELECT blueprint_id AS id, unlocked FROM user_blueprint_unlocks WHERE user_id = ?",
    )
    .bind(user.id)
    .fetch_all(&mut *tx)
    .await
    .map_err(err)?;
    let data: Option<String> = sqlx::query_scalar("SELECT data FROM user_map WHERE user_id = ?")
        .bind(user.id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(err)?;
    let map = match data {
        Some(data) => serde_json::from_str(&data)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?,
        None => json!({}),
    };
    tx.commit().await.map_err(err)?;
    Ok(Json(Backup {
        version: 1,
        plans,
        manual_plans,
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
    let map = validate_map(&backup.map)?;
    let mut tx = s.pool.begin().await.map_err(err)?;
    for table in [
        "plans",
        "manual_plans",
        "user_building_unlocks",
        "user_blueprint_unlocks",
        "user_map",
    ] {
        sqlx::query(&format!("DELETE FROM {table} WHERE user_id = ?"))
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
                "INSERT INTO {table} (user_id, {column}, unlocked) VALUES (?, ?, ?)"
            ))
            .bind(user.id)
            .bind(u.id)
            .bind(u.unlocked)
            .execute(&mut *tx)
            .await
            .map_err(err)?;
        }
    }
    sqlx::query("INSERT INTO user_map (user_id, data) VALUES (?, ?)")
        .bind(user.id)
        .bind(map)
        .execute(&mut *tx)
        .await
        .map_err(err)?;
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
             CREATE TABLE buildings (id INTEGER PRIMARY KEY);
             CREATE TABLE blueprints (id INTEGER PRIMARY KEY);
             CREATE TABLE user_building_unlocks (user_id INTEGER, building_id INTEGER REFERENCES buildings(id), unlocked INTEGER, PRIMARY KEY(user_id, building_id));
             CREATE TABLE user_blueprint_unlocks (user_id INTEGER, blueprint_id INTEGER REFERENCES blueprints(id), unlocked INTEGER, PRIMARY KEY(user_id, blueprint_id));
             CREATE TABLE user_map (user_id INTEGER PRIMARY KEY, data TEXT NOT NULL);"
        ).execute(&pool).await.unwrap();
        let auth = Arc::new(AuthConfig::from_env(&pool).await);
        sqlx::raw_sql(
            "INSERT INTO plans (user_id, name, data) VALUES (1, 'mine', '{}'), (2, 'other', '{}');
                       INSERT INTO user_map VALUES (1, '{\"test\":1}'), (2, '{\"test\":2}');",
        )
        .execute(&pool)
        .await
        .unwrap();
        let state = AppState {
            pool: pool.clone(),
            auth,
        };
        let Json(mut backup) = backup_get(user(1), State(state.clone())).await.unwrap();
        assert_eq!(backup.plans.len(), 1);
        assert_eq!(backup.map["test"], 1);
        backup.building_unlocks.push(Unlock {
            id: 999,
            unlocked: true,
        });
        assert!(
            backup_put(user(1), State(state.clone()), Json(backup))
                .await
                .is_err()
        );
        let Json(unchanged) = backup_get(user(1), State(state.clone())).await.unwrap();
        assert_eq!(unchanged.plans[0].name, "mine");
        assert_eq!(unchanged.map["test"], 1);
        backup_put(user(1), State(state.clone()), Json(unchanged))
            .await
            .unwrap();
        let Json(other) = backup_get(user(2), State(state)).await.unwrap();
        assert_eq!(other.plans[0].name, "other");
        assert_eq!(other.map["test"], 2);
    }
}
