mod commands;
mod db;

use sqlx::PgPool;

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

/// Open the database (see db.rs for where it lives) and bring its schema up to date.
async fn connect(app_id: &str) -> Result<db::Opened, String> {
    let opened = db::open(app_id).await?;
    sqlx::migrate!("./migrations")
        .run(&opened.pool)
        .await
        .map_err(|e| format!("migration failed: {e}"))?;
    Ok(opened)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    let opened = tauri::async_runtime::block_on(connect(&context.config().identifier));
    if let Err(e) = &opened {
        eprintln!("timing: could not open database: {e}");
    }
    let (db, mut server) = match opened {
        Ok(o) => (Ok(o.pool), o.server),
        Err(e) => (Err(e), None),
    };
    let pool = db.as_ref().ok().cloned();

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
        .build(context)
        .expect("error while running tauri application")
        .run(move |_, event| {
            // Quitting: close our connections, then stop the app's own server (if it runs
            // one) so it isn't left running in the background.
            if let tauri::RunEvent::Exit = event {
                if let Some(p) = &pool {
                    tauri::async_runtime::block_on(p.close());
                }
                drop(server.take());
            }
        });
}
