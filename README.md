# Timing

Desktop time tracker: log time with minimal friction, see where it went, and use the numbers to manage yourself.

Stack: **Tauri 2** (Rust) · **React + TypeScript** (Vite) with **HeroUI v3** + Tailwind v4 · **PostgreSQL**. Analytics are SQL functions in Postgres; the Rust layer only binds arguments and passes JSON through.

## Setup (Ubuntu)

```sh
# Tauri system libraries
sudo apt install libwebkit2gtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev build-essential curl wget file libssl-dev

# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Database: the app connects to database `timing` on the local server as your OS user
createdb timing          # or set DATABASE_URL=postgres://user:pass@host/db

npm install
npm run tauri dev
```

Migrations in `src-tauri/migrations/` run automatically at startup.

**Sample data:** to see the app with data, seed a scratch copy, never your real database: `createdb timing_demo && PGDATABASE=timing_demo npm run tauri dev` (starting it once creates the schema), then `PGDATABASE=timing_demo npm run seed`.

## Using it

Type in the quick-entry bar on **Track** (press `/` to focus it):

| You type | What happens |
|---|---|
| `fix login bug @Deep work #focus` | starts a timer (stops the running one) |
| `standup @Meetings 15m` | logs 15 minutes ending now (before the running timer, if any) |
| `lunch 12:30-13:15` | logs that block today (last night if it hasn't started yet) |
| `sleep 2am-12pm`, `gym 6-7:30pm` | 12-hour times work too; a missing am/pm is inferred from the other end |
| `read @reading` | an unknown `@word` creates the category |
| `youtube @Social media 40m !` | a standalone `!` flags the entry as **negative time** |

If a block would overlap an existing entry, the preview says which one and offers to log only the free part or to shorten the other entry. `Tab` or `Enter` completes `@category`. Recent activities restart with one click. The day view shows untracked gaps, and **Fill** logs into a gap. `Ctrl+1…5` switch tabs; the sun/moon button toggles dark mode, and the **12h/24h** button switches every time in the app between AM/PM and 24-hour (it defaults to your system's setting). In 12-hour mode a bare `2-4` means the most recent 2–4, AM or PM.

Targets and limits in Categories take durations as you'd say them: `8h`, `1h 30m`, `90m`, `1:30`, or a bare number of hours. What you type is saved as is.

- **Plan**: your ideal week, how the real week compares, and suggested adjustments (see below).
- **Breakdown**: totals, change vs. the previous period, time per category, day-by-day stacked bars (with a table view), top activities, tags.
- **Insights**: plain-language observations; weekly goals with an even-pace marker, end-of-week projection and streaks; focus metrics (median session, deep-work share, fragmentation, context switches, day coverage); a weekday × hour heatmap; and per-category trends.
- **Categories**: name, color, weekly target, archive, and when the category counts as negative.

### Time windows

In Categories → *Time windows*, give an activity a window when it **should happen** (Sleep 10 PM–7 AM) or **should not happen** (entertainment 12 AM–6 AM). A window can cross midnight and belongs to the day it starts on, so the Dec 7 sleep window is 10 PM Dec 7 to 7 AM Dec 8.

For each night, `analytics.windows` works out:
- when the activity actually started and ended, compared with the window. A session counts toward the nearest window if it overlaps it or falls within a few hours of it.
- how much of it fell inside the window
- what else took up the window (the disruptions)
- how much of the window went untracked

It then marks the night *kept*, *disrupted*, *missed* or, for windows where something should not happen, *broken*. Nights with nothing logged nearby are left out.

Track shows the windows under the day's timeline, along with how last night went. Insights adds a night-by-night chart, median start and end times, what takes over the window, and patterns such as "on nights with Bigg Boss in the window, sleep started 2h later" once there are enough nights.

### Plan

**Plan** holds the week you're aiming for as blocks (Study, weekdays 9–11 AM; Sleep every day 10 PM–7 AM). **Build my plan from goals** fills it in for you:
- every *should happen* time window becomes a daily block;
- each weekly target is split into sessions of your usual length and placed in free time, at the hours you already tend to do that activity (from the last 28 days), with a short gap between blocks.

Click a block to change or delete it, or click an empty spot to add one. Blocks you add or edit yourself are kept when the plan is rebuilt.

*Plan vs reality* (`analytics.plan_vs_actual`) compares each planned block with what was logged in it. A block is *kept* (80% or more spent on the planned activity), *partly* kept, *missed* (something else took it), or *not logged*. The page shows the share of the plan you followed, planned vs done per activity, day-by-day lanes (planned outlines over what you logged), the blocks that slipped most, and what sticking to the plan would have changed ("6h more study, 3h 20m less gaming").

*Suggestions* (`src/advice.ts`) turn the last two weeks into concrete changes, biggest gain first:
- move a late bedtime back gradually, 30 minutes a night, with a dated schedule;
- wrap up whatever keeps running into a window, by 30 minutes before it opens;
- stay out of *should not happen* windows, and keep to daily limits;
- spread what's left of a weekly target over the remaining days, and suggest a reachable target when the current one would need more than 8 hours a day;
- protect planned blocks that keep getting taken over.

Each suggestion says what it's based on ("13 nights tracked") and labels how sure it is: *early guess* (under 3 nights or days), *some evidence*, or *clear pattern* (7 or more). Everything is computed locally; no data leaves your machine.

### Negative time

Some time you want less of. It counts as negative in three ways:

1. **Over a daily limit.** Give a category a limit in Categories, for example Sleep at 8h/day. Time past the limit on a day is negative. A night's sleep counts toward the day it ends, so sleeping 02:00–12:00 is 2h over.
2. **Always negative.** Every minute in the category counts, for example Social media.
3. **Flagged.** End a quick entry with `!`, or use the *Negative time* switch in the entry editor. Flagged entries don't use up a category's limit.

Track hatches negative stretches on the day strip and labels them on each entry. Breakdown shows the total. Insights → *Negative time* shows clean days and the clean streak, per-category reasons, day-by-day and hour-of-week charts, and patterns. A pattern is listed only when the data supports it:
- the limit is overrun more when the activity starts later (correlation)
- the activity that usually comes right before negative stretches
- goal time lost on negative days
- the worst weekday
- the hours when it concentrates
- the trend

## How the numbers are computed

All in `src-tauri/migrations/`, schema `analytics`:

- Entries are clipped to the requested range and split at **local** midnight/hour boundaries in your time zone (DST-safe). A running timer counts up to now.
- The database rejects overlapping entries (`EXCLUDE USING gist`) and allows only one running timer, so time is never double-counted.
- **Trends** use least-squares regression (`regr_slope`, `regr_r2`) of daily minutes over the last 28 completed days, with zero days included. A trend is shown only when r² ≥ 0.15 and the slope is ≥ 1 min/day per week; otherwise it says "steady". Consistency is the coefficient of variation.
- **Goals** compare this week's time with where an even pace would put you now, project to Sunday, and count consecutive past weeks that hit the target.

## Development

```sh
npm run typecheck     # TypeScript
npm run test:sql      # builds a throwaway DB from the migrations and asserts the analytics
cargo check --manifest-path src-tauri/Cargo.toml
```

To try changes without touching your real data, run against a copy of the database:

```sh
createdb -T timing timing_dev   # once (close the app first)
npm run tauri:dev-db            # = PGDATABASE=timing_dev npm run tauri dev
```

`npm run seed` **wipes** the database named by `$PGDATABASE` (required, no default) and fills it with 90 days of sample data. Only point it at a scratch database.

Chart colors use a fixed 8-slot palette validated for color-vision deficiency, with separate light and dark steps. New categories take the lowest free slot. With more than 8 categories, charts fold the rest into "Other".
