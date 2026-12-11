//! Where the app's data lives, so that installing it is all a person has to do.
//!
//! 1. `DATABASE_URL` or `PGDATABASE` set: use that server (development, power users).
//! 2. Otherwise the choice saved in `<local data dir>/<app id>/database.json`:
//!    - `system`: the `timing` database on the machine's own PostgreSQL, as the OS user
//!      (how the app worked before it could run its own server)
//!    - `embedded`: the app's own PostgreSQL, unpacked from the binary into that folder,
//!      started with the app and stopped when it quits
//! 3. First run, no choice saved yet: if a local server already has a `timing` database,
//!    keep using it; otherwise set up the app's own server.
//!
//! The choice is saved, so a later run never quietly switches to an empty database just
//! because the system server happened to be down.

use postgresql_embedded::{PostgreSQL, Settings};
use serde::{Deserialize, Serialize};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{ConnectOptions, PgPool};
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::time::Duration;

const DB_NAME: &str = "timing";

#[derive(Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
enum Saved {
    System,
    Embedded { port: u16, password: String },
}

pub struct Opened {
    pub pool: PgPool,
    /// the app's own server, if it runs one; dropping it stops the server
    pub server: Option<PostgreSQL>,
}

async fn pool(opts: PgConnectOptions) -> Result<PgPool, sqlx::Error> {
    PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(opts)
        .await
}

pub async fn open(app_id: &str) -> Result<Opened, String> {
    if let Ok(url) = std::env::var("DATABASE_URL") {
        let opts = PgConnectOptions::from_str(&url).map_err(|e| e.to_string())?;
        return Ok(Opened { pool: pool(opts).await.map_err(|e| e.to_string())?, server: None });
    }
    if std::env::var("PGDATABASE").is_ok() {
        return Ok(Opened { pool: pool(PgConnectOptions::new()).await.map_err(|e| e.to_string())?, server: None });
    }

    let dir = dirs::data_local_dir()
        .ok_or("no local data folder for this user")?
        .join(app_id);
    open_in(&dir, PgConnectOptions::new().database(DB_NAME)).await
}

/// `system`: how to reach the machine's own server, for the first-run check.
async fn open_in(dir: &Path, system: PgConnectOptions) -> Result<Opened, String> {
    let dir = dir.to_path_buf();
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let file = dir.join("database.json");
    let saved: Option<Saved> = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok());
    let system = || system.clone();

    match saved {
        Some(Saved::System) => {
            let p = pool(system()).await.map_err(|e| {
                format!("{e} (this app keeps its data in the \"{DB_NAME}\" database of the local PostgreSQL server; is it running?)")
            })?;
            Ok(Opened { pool: p, server: None })
        }
        Some(Saved::Embedded { port, password }) => embedded(&dir, &file, port, password).await,
        None => match pool(system()).await {
            Ok(p) => {
                save(&file, &Saved::System)?;
                Ok(Opened { pool: p, server: None })
            }
            Err(_) => embedded(&dir, &file, 0, Settings::new().password).await,
        },
    }
}

fn save(file: &Path, s: &Saved) -> Result<(), String> {
    std::fs::write(file, serde_json::to_vec_pretty(s).unwrap()).map_err(|e| format!("{}: {e}", file.display()))
}

fn settings(dir: &Path, port: u16, password: String) -> Settings {
    let mut s = Settings::new();
    // Settings::new() makes two throwaway temp folders for its defaults; we use our own
    let made: Vec<PathBuf> = [Some(s.data_dir.clone()), s.password_file.parent().map(Path::to_path_buf)]
        .into_iter()
        .flatten()
        .filter(|p| p.starts_with(std::env::temp_dir()))
        .collect();
    for p in made {
        let _ = std::fs::remove_dir(p);
    }
    s.installation_dir = dir.join("postgresql");
    s.data_dir = dir.join("data");
    s.password_file = dir.join("pgpass");
    s.host = "127.0.0.1".into();
    s.port = if port == 0 { free_port() } else { port };
    s.password = password;
    s.temporary = false;
    s.timeout = Some(Duration::from_secs(60));
    s.configuration.insert("listen_addresses".into(), "127.0.0.1".into());
    s
}

fn opts(s: &Settings, db: &str) -> PgConnectOptions {
    PgConnectOptions::new()
        .host(&s.host)
        .port(s.port)
        .username(&s.username)
        .password(&s.password)
        .database(db)
}

/// Windows: the bundled PostgreSQL programs need the Visual C++ runtime (vcruntime140.dll,
/// vcruntime140_1.dll, msvcp140.dll), which many PCs don't have. The installer ships them in
/// `vcruntime/` next to the app (scripts/windows-vcruntime.ps1); adding that folder to PATH
/// lets initdb, pg_ctl and postgres find them. An installed runtime still wins: Windows
/// searches its system folders before PATH. Elsewhere the folder doesn't exist and this
/// does nothing.
fn vc_runtime_on_path() {
    let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("vcruntime"))) else { return };
    if !dir.exists() {
        return;
    }
    let mut paths: Vec<PathBuf> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    if !paths.contains(&dir) {
        paths.push(dir);
        if let Ok(joined) = std::env::join_paths(paths) {
            std::env::set_var("PATH", joined);
        }
    }
}

/// The end of the server's own log. On Windows the library can't capture pg_ctl's output
/// (it would hang), so this is the only place the reason a start failed is written.
fn log_tail(dir: &Path) -> String {
    let Ok(log) = std::fs::read_to_string(dir.join("data").join("start.log")) else { return String::new() };
    let lines: Vec<&str> = log.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let tail = lines[lines.len().saturating_sub(8)..].join(" | ");
    if tail.is_empty() { String::new() } else { format!(" — server log: {tail}") }
}

/// A free port on 127.0.0.1. Left at 0, the library finds one by briefly listening on
/// every network interface, which can make Windows Firewall ask the user about network
/// access; the server itself only ever listens on 127.0.0.1.
fn free_port() -> u16 {
    std::net::TcpListener::bind(("127.0.0.1", 0)).and_then(|l| l.local_addr()).map(|a| a.port()).unwrap_or(0)
}

/// Plain words for the Windows exit code of a program that couldn't load a DLL.
fn explain(e: impl std::fmt::Display) -> String {
    let e = e.to_string();
    let l = e.to_lowercase();
    if l.contains("3221225781") || l.contains("-1073741515") || l.contains("c0000135") {
        format!("{e} (a Windows library the database needs is missing: reinstall the app, or install the Microsoft Visual C++ Redistributable)")
    } else {
        e
    }
}

async fn embedded(dir: &Path, file: &Path, port: u16, password: String) -> Result<Opened, String> {
    vc_runtime_on_path();
    let mut server = PostgreSQL::new(settings(dir, port, password.clone()));
    // unpack the bundled binaries and create the data folder, the first time only
    server.setup().await.map_err(|e| format!("setting up the app's database: {}", explain(e)))?;

    // A server left running by a session that didn't quit cleanly is simply reused.
    let reused = port != 0 && opts(server.settings(), "postgres").connect().await.is_ok();
    if !reused {
        if let Err(first) = server.start().await {
            // the saved port may have been taken by another program: try any free one
            server = PostgreSQL::new(settings(dir, 0, password.clone()));
            server.setup().await.map_err(explain)?;
            server.start().await.map_err(|e| {
                format!("starting the app's database: {}; {}{}", explain(first), explain(e), log_tail(dir))
            })?;
        }
    }
    let s = server.settings();
    save(file, &Saved::Embedded { port: s.port, password })?;

    let mut admin = opts(s, "postgres").connect().await.map_err(|e| e.to_string())?;
    let exists: bool = sqlx::query_scalar("select exists (select 1 from pg_database where datname = $1)")
        .bind(DB_NAME)
        .fetch_one(&mut admin)
        .await
        .map_err(|e| e.to_string())?;
    if !exists {
        sqlx::query(&format!("create database {DB_NAME}"))
            .execute(&mut admin)
            .await
            .map_err(|e| e.to_string())?;
    }
    let p = pool(opts(s, DB_NAME)).await.map_err(|e| e.to_string())?;
    Ok(Opened { pool: p, server: Some(server) })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Unpacks and runs a real server, so it takes a while: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn embedded_server_lifecycle() {
        tauri::async_runtime::block_on(async {
            let dir = std::env::temp_dir().join(format!("timing-db-test-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            // no system server: the first run must set up the app's own
            let nowhere = || PgConnectOptions::new().host("/nonexistent").database(DB_NAME);

            let o = open_in(&dir, nowhere()).await.unwrap();
            assert!(o.server.is_some());
            sqlx::migrate!("./migrations").run(&o.pool).await.unwrap();
            sqlx::query("insert into category (name, color_slot) values ('test', 1)").execute(&o.pool).await.unwrap();
            let saved = std::fs::read_to_string(dir.join("database.json")).unwrap();
            assert!(saved.contains("embedded"), "{saved}");

            // the app crashes: its server keeps running and the next run reuses it
            o.pool.close().await;
            std::mem::forget(o.server);
            let o = open_in(&dir, nowhere()).await.unwrap();
            let n: i64 = sqlx::query_scalar("select count(*) from category").fetch_one(&o.pool).await.unwrap();
            assert_eq!(n, 1);

            // a clean quit stops it; the next run starts it again with the data intact
            o.pool.close().await;
            drop(o.server);
            assert!(!dir.join("data/postmaster.pid").exists(), "server still running");
            let o = open_in(&dir, nowhere()).await.unwrap();
            let n: i64 = sqlx::query_scalar("select count(*) from category").fetch_one(&o.pool).await.unwrap();
            assert_eq!(n, 1);
            sqlx::migrate!("./migrations").run(&o.pool).await.unwrap();

            o.pool.close().await;
            drop(o.server);
            std::fs::remove_dir_all(&dir).unwrap();
        });
    }

    /// A server that won't start must say why (from its log), not just "command error".
    #[test]
    #[ignore]
    fn start_failure_explains_itself() {
        tauri::async_runtime::block_on(async {
            let dir = std::env::temp_dir().join(format!("timing-db-fail-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            let nowhere = || PgConnectOptions::new().host("/nonexistent").database(DB_NAME);
            let o = open_in(&dir, nowhere()).await.unwrap();
            o.pool.close().await;
            drop(o.server);

            let conf = dir.join("data/postgresql.conf");
            let mut text = std::fs::read_to_string(&conf).unwrap();
            text.push_str("\nshared_buffers = 'not a size'\n");
            std::fs::write(&conf, text).unwrap();
            let err = open_in(&dir, nowhere()).await.err().expect("start should fail");
            assert!(err.contains("server log") && err.contains("shared_buffers"), "{err}");

            std::fs::remove_dir_all(&dir).unwrap();
        });
    }
}
