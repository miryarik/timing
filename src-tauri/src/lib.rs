mod commands;

use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::PgPool;
use std::str::FromStr;

/// Database handle. If the connection failed at startup the app still opens
/// and every command reports the reason, instead of the window never appearing.
pub struct Db(Result<PgPool, String>);

impl Db {
    pub fn pool(&self) -> Result<&PgPool, String> {
        self.0
            .as_ref()
            .map_err(|e| format!("Database unavailable: {e}"))
    }
}

/// `DATABASE_URL` if set, otherwise the local server over the default Unix
/// socket as the current OS user, database `PGDATABASE` or `timing`
/// (standard PG* env vars apply), e.g. `PGDATABASE=timing_dev npm run tauri dev`.
async fn connect() -> Result<PgPool, String> {
    let opts = match std::env::var("DATABASE_URL") {
        Ok(url) => PgConnectOptions::from_str(&url).map_err(|e| e.to_string())?,
        Err(_) if std::env::var("PGDATABASE").is_ok() => PgConnectOptions::new(),
        Err(_) => PgConnectOptions::new().database("timing"),
    };
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect_with(opts)
        .await
        .map_err(|e| e.to_string())?;
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .map_err(|e| format!("migration failed: {e}"))?;
    Ok(pool)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let db = tauri::async_runtime::block_on(connect());
    if let Err(e) = &db {
        eprintln!("timing: could not open database: {e}");
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(Db(db))
        .invoke_handler(tauri::generate_handler![
            commands::list_categories,
            commands::create_category,
            commands::update_category,
            commands::delete_category,
            commands::current_entry,
            commands::start_timer,
            commands::stop_timer,
            commands::list_entries,
            commands::create_entry,
            commands::update_entry,
            commands::delete_entry,
            commands::recent_activities,
            commands::report,
            commands::negative_spans,
            commands::insights,
            commands::list_windows,
            commands::create_window,
            commands::update_window,
            commands::delete_window,
            commands::windows,
            commands::list_plan,
            commands::create_plan_blocks,
            commands::update_plan_block,
            commands::delete_plan_block,
            commands::replace_suggested_plan,
            commands::plan_vs_actual,
            commands::category_profile,
            commands::sleep_regularity,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
