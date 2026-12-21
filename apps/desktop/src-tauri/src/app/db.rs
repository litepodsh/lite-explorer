use std::fs;

use sqlx::{
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    SqlitePool,
};
use tauri::Manager;

use crate::explorer::paths::{system_locations, Location};

pub struct Database(pub(crate) SqlitePool);

/// Set once the detected system locations have been written at launch. That sync runs
/// off the startup path; the first `locations` call waits for it so the sidebar never
/// shows a list from before it.
#[derive(Default)]
pub struct SystemLocationsSynced(tokio::sync::OnceCell<()>);

impl SystemLocationsSynced {
    /// Runs the launch sync, or waits for the one already running. A failure is logged
    /// and not retried: the sidebar falls back to the saved rows.
    pub async fn ensure(&self, pool: &SqlitePool) {
        self.0
            .get_or_init(|| async {
                let system = tauri::async_runtime::spawn_blocking(system_locations).await;
                let result = match system {
                    Ok(system) => sync_system_locations(pool, &system)
                        .await
                        .map_err(|error| error.to_string()),
                    Err(error) => Err(error.to_string()),
                };
                if let Err(error) = result {
                    eprintln!("[lite_store] syncing system locations failed: {error}");
                }
            })
            .await;
    }
}

/// Opens the store and applies migrations. The system locations sync is left to
/// [`SystemLocationsSynced::ensure`] so it doesn't hold up the first window.
pub async fn open_database(
    app: &tauri::AppHandle,
) -> Result<SqlitePool, Box<dyn std::error::Error>> {
    let data_dir = app.path().app_data_dir()?;
    fs::create_dir_all(&data_dir)?;
    let options = SqliteConnectOptions::new()
        .filename(data_dir.join(".lite_store.sqlite"))
        .create_if_missing(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await?;
    apply_migrations(&pool).await?;
    // Installed File Provider accounts may disappear; don't leave dead cloud shortcuts behind.
    sqlx::query("DELETE FROM locations WHERE kind = 'cloud'")
        .execute(&pool)
        .await?;
    Ok(pool)
}

/// Upserts the detected system locations and drops volume rows whose drive is gone, so
/// removed drives don't linger in the sidebar.
pub async fn sync_system_locations(
    pool: &SqlitePool,
    system: &[Location],
) -> Result<(), sqlx::Error> {
    // One transaction, so the upserts and the stale-volume delete commit in a single write.
    let mut transaction = pool.begin().await?;
    for (position, location) in system.iter().enumerate() {
        sqlx::query("INSERT INTO locations (path, name, kind, position) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET name = excluded.name, kind = excluded.kind, position = excluded.position")
            .bind(&location.path).bind(&location.name).bind(&location.kind).bind(position as i64)
            .execute(&mut *transaction).await?;
    }
    let volume_paths: Vec<&str> = system
        .iter()
        .filter(|location| is_volume(location))
        .map(|location| location.path.as_str())
        .collect();
    if !volume_paths.is_empty() {
        let mut query = sqlx::QueryBuilder::new(
            "DELETE FROM locations WHERE kind IN ('volume', 'hfs-volume', 'wsl-volume') AND path NOT IN (",
        );
        let mut paths = query.separated(", ");
        for path in volume_paths {
            paths.push_bind(path);
        }
        query.push(")").build().execute(&mut *transaction).await?;
    }
    transaction.commit().await
}

pub fn is_volume(location: &Location) -> bool {
    matches!(
        location.kind.as_str(),
        "volume" | "hfs-volume" | "wsl-volume"
    )
}

pub async fn apply_migrations(pool: &SqlitePool) -> Result<(), sqlx::migrate::MigrateError> {
    let applied =
        sqlx::query_scalar::<_, i64>("SELECT version FROM _sqlx_migrations WHERE success = 1")
            .fetch_all(pool)
            .await
            .unwrap_or_default();
    let mut migrator = sqlx::migrate!("./migrations");
    // A downgraded build must still open a database a newer build already migrated.
    migrator.set_ignore_missing(true);
    for migration in migrator
        .iter()
        .filter(|migration| !applied.contains(&migration.version))
    {
        println!(
            "[lite_store] applying migration {}: {}",
            migration.version, migration.description
        );
    }
    migrator.run(pool).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn sync_keeps_mounted_volumes_and_removes_disconnected_ones() {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        apply_migrations(&pool).await.unwrap();
        let volumes = ["old", "user's disk", "a, b"].map(|path| Location {
            name: path.into(),
            path: path.into(),
            kind: "volume".into(),
        });
        sync_system_locations(&pool, &volumes).await.unwrap();
        sync_system_locations(&pool, &volumes[1..]).await.unwrap();
        let paths: Vec<String> = sqlx::query_scalar("SELECT path FROM locations ORDER BY position")
            .fetch_all(&pool)
            .await
            .unwrap();
        assert_eq!(paths, ["user's disk", "a, b"]);
    }

    #[test]
    fn migration_handles_an_existing_locations_table() {
        tauri::async_runtime::block_on(async {
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect("sqlite::memory:")
                .await
                .unwrap();
            sqlx::query("CREATE TABLE locations (path TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, position INTEGER NOT NULL)")
                .execute(&pool).await.unwrap();
            apply_migrations(&pool).await.unwrap();
            assert_eq!(
                sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM _sqlx_migrations")
                    .fetch_one(&pool)
                    .await
                    .unwrap(),
                sqlx::migrate!("./migrations").iter().count() as i64
            );
        });
    }
}
