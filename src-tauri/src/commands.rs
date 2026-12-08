//! Tauri commands. Postgres builds every JSON shape (json_agg / to_json) and
//! the analytics live in SQL functions (see migrations/), so this layer only
//! binds arguments, runs transactions and turns errors into readable text.

use crate::Db;
use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::PgConnection;
use tauri::State;

type Res<T> = Result<T, String>;

fn db_err(e: sqlx::Error) -> String {
    if let sqlx::Error::Database(d) = &e {
        match d.constraint() {
            Some("entry_no_overlap") => return "That time overlaps another entry.".into(),
            Some("entry_one_running") => return "A timer is already running.".into(),
            Some("category_name_key") => return "A category with that name already exists.".into(),
            Some("entry_check") => return "An entry must end after it starts.".into(),
            Some("time_window_not_empty") => return "A window needs different start and end times.".into(),
            Some("plan_block_not_empty") => return "A block needs different start and end times.".into(),
            _ => {}
        }
    }
    e.to_string()
}

/// Lower-cased, trimmed, de-duplicated, without leading '#'.
fn clean_tags(tags: &[String]) -> Vec<String> {
    let mut out: Vec<String> = tags
        .iter()
        .map(|t| t.trim().trim_start_matches('#').to_lowercase())
        .filter(|t| !t.is_empty())
        .collect();
    out.sort();
    out.dedup();
    out
}

async fn set_tags(conn: &mut PgConnection, entry_id: i64, tags: &[String]) -> Result<(), sqlx::Error> {
    let tags = clean_tags(tags);
    sqlx::query("delete from entry_tag where entry_id = $1")
        .bind(entry_id)
        .execute(&mut *conn)
        .await?;
    if tags.is_empty() {
        return Ok(());
    }
    sqlx::query("insert into tag (name) select unnest($1::text[]) on conflict (name) do nothing")
        .bind(&tags)
        .execute(&mut *conn)
        .await?;
    sqlx::query("insert into entry_tag (entry_id, tag_id) select $1, id from tag where name = any($2)")
        .bind(entry_id)
        .bind(&tags)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

async fn entry_json(conn: &mut PgConnection, id: i64) -> Result<Value, sqlx::Error> {
    sqlx::query_scalar("select to_json(v) from entry_view v where v.id = $1")
        .bind(id)
        .fetch_one(&mut *conn)
        .await
}

// --- categories ---------------------------------------------------------------

#[tauri::command]
pub async fn list_categories(db: State<'_, Db>) -> Res<Value> {
    sqlx::query_scalar(
        "select coalesce(json_agg(c order by c.archived, lower(c.name)), '[]') from category c",
    )
    .fetch_one(db.pool()?)
    .await
    .map_err(db_err)
}

#[tauri::command]
pub async fn create_category(
    db: State<'_, Db>,
    name: String,
    color_slot: i16,
    weekly_target_minutes: Option<i32>,
    daily_limit_minutes: Option<i32>,
) -> Res<Value> {
    sqlx::query_scalar(
        "insert into category (name, color_slot, weekly_target_minutes, daily_limit_minutes)
         values (trim($1), $2, $3, $4) returning to_json(category.*)",
    )
    .bind(name)
    .bind(color_slot)
    .bind(weekly_target_minutes)
    .bind(daily_limit_minutes)
    .fetch_one(db.pool()?)
    .await
    .map_err(db_err)
}

#[tauri::command]
pub async fn update_category(
    db: State<'_, Db>,
    id: i64,
    name: String,
    color_slot: i16,
    weekly_target_minutes: Option<i32>,
    daily_limit_minutes: Option<i32>,
    archived: bool,
) -> Res<Value> {
    sqlx::query_scalar(
        "update category set name = trim($2), color_slot = $3, weekly_target_minutes = $4,
                daily_limit_minutes = $5, archived = $6
         where id = $1 returning to_json(category.*)",
    )
    .bind(id)
    .bind(name)
    .bind(color_slot)
    .bind(weekly_target_minutes)
    .bind(daily_limit_minutes)
    .bind(archived)
    .fetch_one(db.pool()?)
    .await
    .map_err(db_err)
}

/// Entries keep their time; they just become uncategorized.
#[tauri::command]
pub async fn delete_category(db: State<'_, Db>, id: i64) -> Res<()> {
    sqlx::query("delete from category where id = $1")
        .bind(id)
        .execute(db.pool()?)
        .await
        .map_err(db_err)?;
    Ok(())
}

// --- timer --------------------------------------------------------------------

#[tauri::command]
pub async fn current_entry(db: State<'_, Db>) -> Res<Option<Value>> {
    sqlx::query_scalar("select to_json(v) from entry_view v where v.ended_at is null")
        .fetch_optional(db.pool()?)
        .await
        .map_err(db_err)
}

/// Stops whatever is running (at the same instant) and starts a new entry.
#[tauri::command]
pub async fn start_timer(
    db: State<'_, Db>,
    description: String,
    category_id: Option<i64>,
    tags: Vec<String>,
    flagged: bool,
) -> Res<Value> {
    let mut tx = db.pool()?.begin().await.map_err(db_err)?;
    sqlx::query("update entry set ended_at = now() where ended_at is null")
        .execute(&mut *tx)
        .await
        .map_err(db_err)?;
    let id: i64 = sqlx::query_scalar(
        "insert into entry (description, category_id, started_at, flagged)
         values (trim($1), $2, now(), $3) returning id",
    )
    .bind(description)
    .bind(category_id)
    .bind(flagged)
    .fetch_one(&mut *tx)
    .await
    .map_err(db_err)?;
    set_tags(&mut tx, id, &tags).await.map_err(db_err)?;
    let entry = entry_json(&mut tx, id).await.map_err(db_err)?;
    tx.commit().await.map_err(db_err)?;
    Ok(entry)
}

#[tauri::command]
pub async fn stop_timer(db: State<'_, Db>) -> Res<Option<Value>> {
    let mut tx = db.pool()?.begin().await.map_err(db_err)?;
    let id: Option<i64> =
        sqlx::query_scalar("update entry set ended_at = now() where ended_at is null returning id")
            .fetch_optional(&mut *tx)
            .await
            .map_err(db_err)?;
    let entry = match id {
        Some(id) => Some(entry_json(&mut tx, id).await.map_err(db_err)?),
        None => None,
    };
    tx.commit().await.map_err(db_err)?;
    Ok(entry)
}

// --- entries ------------------------------------------------------------------

/// Entries overlapping [from, to), newest first.
#[tauri::command]
pub async fn list_entries(db: State<'_, Db>, from: DateTime<Utc>, to: DateTime<Utc>) -> Res<Value> {
    sqlx::query_scalar(
        "select coalesce(json_agg(v order by v.started_at desc), '[]') from entry_view v
         where v.started_at < $2 and coalesce(v.ended_at, now()) > $1",
    )
    .bind(from)
    .bind(to)
    .fetch_one(db.pool()?)
    .await
    .map_err(db_err)
}

#[tauri::command]
pub async fn create_entry(
    db: State<'_, Db>,
    description: String,
    category_id: Option<i64>,
    tags: Vec<String>,
    started_at: DateTime<Utc>,
    ended_at: DateTime<Utc>,
    flagged: bool,
) -> Res<Value> {
    let mut tx = db.pool()?.begin().await.map_err(db_err)?;
    let id: i64 = sqlx::query_scalar(
        "insert into entry (description, category_id, started_at, ended_at, flagged)
         values (trim($1), $2, $3, $4, $5) returning id",
    )
    .bind(description)
    .bind(category_id)
    .bind(started_at)
    .bind(ended_at)
    .bind(flagged)
    .fetch_one(&mut *tx)
    .await
    .map_err(db_err)?;
    set_tags(&mut tx, id, &tags).await.map_err(db_err)?;
    let entry = entry_json(&mut tx, id).await.map_err(db_err)?;
    tx.commit().await.map_err(db_err)?;
    Ok(entry)
}

/// `ended_at: None` keeps (or makes) the entry running.
#[tauri::command]
pub async fn update_entry(
    db: State<'_, Db>,
    id: i64,
    description: String,
    category_id: Option<i64>,
    tags: Vec<String>,
    started_at: DateTime<Utc>,
    ended_at: Option<DateTime<Utc>>,
    flagged: bool,
) -> Res<Value> {
    let mut tx = db.pool()?.begin().await.map_err(db_err)?;
    sqlx::query(
        "update entry set description = trim($2), category_id = $3, started_at = $4, ended_at = $5,
                flagged = $6
         where id = $1",
    )
    .bind(id)
    .bind(description)
    .bind(category_id)
    .bind(started_at)
    .bind(ended_at)
    .bind(flagged)
    .execute(&mut *tx)
    .await
    .map_err(db_err)?;
    set_tags(&mut tx, id, &tags).await.map_err(db_err)?;
    let entry = entry_json(&mut tx, id).await.map_err(db_err)?;
    tx.commit().await.map_err(db_err)?;
    Ok(entry)
}

#[tauri::command]
pub async fn delete_entry(db: State<'_, Db>, id: i64) -> Res<()> {
    sqlx::query("delete from entry where id = $1")
        .bind(id)
        .execute(db.pool()?)
        .await
        .map_err(db_err)?;
    Ok(())
}

/// Distinct recent (description, category, tags) combos, for one-click resume.
#[tauri::command]
pub async fn recent_activities(db: State<'_, Db>, limit: i64) -> Res<Value> {
    sqlx::query_scalar(
        "select coalesce(json_agg(r order by r.last_used desc), '[]') from (
             select * from (
                 select distinct on (v.description, v.category_id)
                        v.description, v.category_id, v.category_name, v.color_slot, v.tags,
                        v.flagged, v.started_at as last_used
                 from entry_view v
                 where v.description <> '' or v.category_id is not null
                 order by v.description, v.category_id, v.started_at desc
             ) d
             where d.last_used > now() - interval '30 days'
             order by d.last_used desc
             limit $1
         ) r",
    )
    .bind(limit)
    .fetch_one(db.pool()?)
    .await
    .map_err(db_err)
}

// --- analytics ----------------------------------------------------------------

/// Everything the Breakdown view needs for one range, in one round trip.
#[tauri::command]
pub async fn report(db: State<'_, Db>, from: DateTime<Utc>, to: DateTime<Utc>, tz: String) -> Res<Value> {
    sqlx::query_scalar(
        "with z as (select analytics.resolve_tz($3) as tz)
         select json_build_object(
             'summary',        analytics.summary($1, $2, z.tz),
             'by_category',    analytics.by_category($1, $2, z.tz),
             'daily',          analytics.daily($1, $2, z.tz),
             'top_activities', analytics.top_activities($1, $2, z.tz, 15),
             'by_tag',         analytics.by_tag($1, $2, z.tz),
             'heatmap',        analytics.heatmap($1, $2, z.tz),
             'focus',          analytics.focus($1, $2, z.tz),
             'negative',       analytics.negative($1, $2, z.tz))
         from z",
    )
    .bind(from)
    .bind(to)
    .bind(tz)
    .fetch_one(db.pool()?)
    .await
    .map_err(db_err)
}

/// Negative stretches overlapping [from, to), for drawing on the day timeline.
#[tauri::command]
pub async fn negative_spans(db: State<'_, Db>, from: DateTime<Utc>, to: DateTime<Utc>, tz: String) -> Res<Value> {
    sqlx::query_scalar(
        "select coalesce(json_agg(json_build_object(
                    'entry_id', n.entry_id, 'reason', n.reason,
                    'start', n.span_start, 'end', n.span_end) order by n.span_start), '[]')
         from analytics.negative_spans($1, $2, analytics.resolve_tz($3)) n",
    )
    .bind(from)
    .bind(to)
    .bind(tz)
    .fetch_one(db.pool()?)
    .await
    .map_err(db_err)
}

/// Goals for the current week and trends over the last `days` completed days.
#[tauri::command]
pub async fn insights(db: State<'_, Db>, tz: String, days: i32) -> Res<Value> {
    sqlx::query_scalar(
        "select json_build_object('goals', analytics.goals(z.tz), 'trends', analytics.trends(z.tz, $2))
         from (select analytics.resolve_tz($1) as tz) z",
    )
    .bind(tz)
    .bind(days)
    .fetch_one(db.pool()?)
    .await
    .map_err(db_err)
}

// --- time windows ------------------------------------------------------------------

/// Window definitions; times as "HH:MM".
#[tauri::command]
pub async fn list_windows(db: State<'_, Db>) -> Res<Value> {
    sqlx::query_scalar(
        "select coalesce(json_agg(json_build_object(
                    'id', w.id, 'category_id', w.category_id, 'kind', w.kind,
                    'start_time', to_char(w.start_time, 'HH24:MI'), 'end_time', to_char(w.end_time, 'HH24:MI'))
                order by w.start_time), '[]')
         from time_window w",
    )
    .fetch_one(db.pool()?)
    .await
    .map_err(db_err)
}

#[tauri::command]
pub async fn create_window(db: State<'_, Db>, category_id: i64, kind: String, start_time: String, end_time: String) -> Res<i64> {
    sqlx::query_scalar(
        "insert into time_window (category_id, kind, start_time, end_time)
         values ($1, $2, $3::time, $4::time) returning id",
    )
    .bind(category_id)
    .bind(kind)
    .bind(start_time)
    .bind(end_time)
    .fetch_one(db.pool()?)
    .await
    .map_err(db_err)
}

#[tauri::command]
pub async fn update_window(db: State<'_, Db>, id: i64, category_id: i64, kind: String, start_time: String, end_time: String) -> Res<()> {
    sqlx::query(
        "update time_window set category_id = $2, kind = $3, start_time = $4::time, end_time = $5::time
         where id = $1",
    )
    .bind(id)
    .bind(category_id)
    .bind(kind)
    .bind(start_time)
    .bind(end_time)
    .execute(db.pool()?)
    .await
    .map_err(db_err)?;
    Ok(())
}

#[tauri::command]
pub async fn delete_window(db: State<'_, Db>, id: i64) -> Res<()> {
    sqlx::query("delete from time_window where id = $1")
        .bind(id)
        .execute(db.pool()?)
        .await
        .map_err(db_err)?;
    Ok(())
}

/// Per-occurrence window analysis for occurrences overlapping [from, to).
#[tauri::command]
pub async fn windows(db: State<'_, Db>, from: DateTime<Utc>, to: DateTime<Utc>, tz: String) -> Res<Value> {
    sqlx::query_scalar("select analytics.windows($1, $2, analytics.resolve_tz($3))")
        .bind(from)
        .bind(to)
        .bind(tz)
        .fetch_one(db.pool()?)
        .await
        .map_err(db_err)
}

// --- weekly plan ----------------------------------------------------------------------

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockIn {
    category_id: i64,
    dow: i16,
    start_time: String,
    end_time: String,
}

#[tauri::command]
pub async fn list_plan(db: State<'_, Db>) -> Res<Value> {
    sqlx::query_scalar(
        "select coalesce(json_agg(json_build_object(
                    'id', b.id, 'category_id', b.category_id, 'dow', b.dow, 'source', b.source,
                    'start_time', to_char(b.start_time, 'HH24:MI'), 'end_time', to_char(b.end_time, 'HH24:MI'))
                order by b.dow, b.start_time), '[]')
         from plan_block b",
    )
    .fetch_one(db.pool()?)
    .await
    .map_err(db_err)
}

/// Adds the block on each of `days` (ISO weekdays). Blocks the user adds are 'manual'.
#[tauri::command]
pub async fn create_plan_blocks(db: State<'_, Db>, category_id: i64, days: Vec<i16>, start_time: String, end_time: String) -> Res<()> {
    sqlx::query(
        "insert into plan_block (category_id, dow, start_time, end_time)
         select $1, d, $3::time, $4::time from unnest($2::smallint[]) d",
    )
    .bind(category_id)
    .bind(days)
    .bind(start_time)
    .bind(end_time)
    .execute(db.pool()?)
    .await
    .map_err(db_err)?;
    Ok(())
}

/// Editing a block makes it the user's own ('manual'), so rebuilding the plan keeps it.
/// It also counts from now on: the edited block is a new plan.
#[tauri::command]
pub async fn update_plan_block(db: State<'_, Db>, id: i64, category_id: i64, dow: i16, start_time: String, end_time: String) -> Res<()> {
    sqlx::query(
        "update plan_block set category_id = $2, dow = $3, start_time = $4::time, end_time = $5::time, source = 'manual',
                               created_at = now()
         where id = $1",
    )
    .bind(id)
    .bind(category_id)
    .bind(dow)
    .bind(start_time)
    .bind(end_time)
    .execute(db.pool()?)
    .await
    .map_err(db_err)?;
    Ok(())
}

#[tauri::command]
pub async fn delete_plan_block(db: State<'_, Db>, id: i64) -> Res<()> {
    sqlx::query("delete from plan_block where id = $1")
        .bind(id)
        .execute(db.pool()?)
        .await
        .map_err(db_err)?;
    Ok(())
}

/// Replaces the previously suggested blocks with a new suggestion; the user's own blocks stay.
#[tauri::command]
pub async fn replace_suggested_plan(db: State<'_, Db>, blocks: Vec<BlockIn>) -> Res<()> {
    let mut tx = db.pool()?.begin().await.map_err(db_err)?;
    sqlx::query("delete from plan_block where source = 'suggested'")
        .execute(&mut *tx)
        .await
        .map_err(db_err)?;
    for b in blocks {
        sqlx::query(
            "insert into plan_block (category_id, dow, start_time, end_time, source)
             values ($1, $2, $3::time, $4::time, 'suggested')",
        )
        .bind(b.category_id)
        .bind(b.dow)
        .bind(b.start_time)
        .bind(b.end_time)
        .execute(&mut *tx)
        .await
        .map_err(db_err)?;
    }
    tx.commit().await.map_err(db_err)
}

#[tauri::command]
pub async fn plan_vs_actual(db: State<'_, Db>, from: DateTime<Utc>, to: DateTime<Utc>, tz: String) -> Res<Value> {
    sqlx::query_scalar("select analytics.plan_vs_actual($1, $2, analytics.resolve_tz($3))")
        .bind(from)
        .bind(to)
        .bind(tz)
        .fetch_one(db.pool()?)
        .await
        .map_err(db_err)
}

#[tauri::command]
pub async fn category_profile(db: State<'_, Db>, tz: String, days: i32) -> Res<Value> {
    sqlx::query_scalar("select analytics.category_profile(analytics.resolve_tz($1), $2)")
        .bind(tz)
        .bind(days)
        .fetch_one(db.pool()?)
        .await
        .map_err(db_err)
}

/// Sleep Regularity Index and social jetlag for activities with a "should happen" set time.
#[tauri::command]
pub async fn sleep_regularity(db: State<'_, Db>, tz: String, days: i32) -> Res<Value> {
    sqlx::query_scalar("select analytics.sleep_regularity(analytics.resolve_tz($1), $2)")
        .bind(tz)
        .bind(days)
        .fetch_one(db.pool()?)
        .await
        .map_err(db_err)
}
