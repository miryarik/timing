# Timing

Desktop time tracker: log time with minimal friction, see where it went, and use the numbers to manage yourself.

Stack: **Tauri 2** (Rust) · **React + TypeScript** (Vite) with **HeroUI v3** + Tailwind v4 · **PostgreSQL**. Analytics are SQL functions in Postgres; the Rust layer only binds arguments and passes JSON through.

## Installing

Install the package for your system (`.deb`, `.rpm`, AppImage, or the Windows `.exe`/`.msi`) and open it. Windows needs version 10 or 11 (64-bit). Nothing else is needed: the app ships its own PostgreSQL 18 and sets it up on first run.

Where the data lives is decided once, on first run, and saved in `database.json` in the app's data folder: `~/.local/share/app.timing.desktop/` on Linux, `%LOCALAPPDATA%\app.timing.desktop\` on Windows.
- If the machine's own PostgreSQL already has a database called `timing` that your user can open, the app keeps using it.
- Otherwise the app runs its own private server from that folder (data in `data/`, listening only on 127.0.0.1 with a generated password). It starts with the app and stops when you quit.

To move to the app's own server later, delete `database.json` (and the system `timing` database, or rename it). `DATABASE_URL` or `PGDATABASE`, when set, override all of this.

## Building from source (Ubuntu)

```sh
# Tauri system libraries
sudo apt install libwebkit2gtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev build-essential curl wget file libssl-dev

# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

npm install
npm run tauri dev
```

Migrations in `src-tauri/migrations/` run automatically at startup. The first build downloads the PostgreSQL binaries to bundle (about 40 MB, from theseus-rs/postgresql-binaries on GitHub); the version is pinned in `src-tauri/.cargo/config.toml`. `npx tauri build` makes the installers. Windows installers are built by GitHub Actions (`.github/workflows/windows.yml`):
- push a tag matching the version in `src-tauri/tauri.conf.json` (e.g. `git tag v0.2.0 && git push origin v0.2.0`) for a draft release with the `.exe` and `.msi` attached
- or run the **Windows** workflow by hand from the Actions tab to get them as a download

The bundled PostgreSQL needs the Visual C++ runtime, which many Windows PCs lack, so the installer ships those three DLLs in `vcruntime/` next to the app. To build on Windows yourself, run `scripts/windows-vcruntime.ps1` before `npx tauri build`.

**Sample data:** to see the app with data, seed a scratch copy, never your real database: `createdb timing_demo && PGDATABASE=timing_demo npm run tauri dev` (starting it once creates the schema), then `PGDATABASE=timing_demo npm run seed`.

## Using it

The first time you open the app, a **guided setup** asks what you spend time on (pick from a list or type your own), what you're aiming for (at least so much a week, at most so much a day, cut it out, or just track), and when you want to sleep. It then builds a weekly plan. You can run it again from **Settings**; it only adds activities and updates goals, and never touches logged time.

The app uses plain words: *activities* are what you log time to (the database calls them categories), *goals* are weekly "at least" targets and daily "at most" limits, *set times* are time windows, and *time you want back* is negative time.

**Today** is the home screen:
- what's running, or what your plan says to do now or next, with a button to start it;
- one tile per activity: tap to start it, tap the running one to stop;
- the quick-entry bar, for typing instead (press `/` to focus it);
- each set time touching the day as a ribbon: the set time is the framed track, what you did fills it in color, unlogged time is hatched, and chips say how late or early it started and ended;
- the day's timeline and entries, with **Log time I forgot** and **Fill** for untracked gaps.

| You type | What happens |
|---|---|
| `fix login bug @Deep work #focus` | starts a timer (stops the running one) |
| `standup @Meetings 15m` | logs 15 minutes ending now (before the running timer, if any) |
| `lunch 12:30-13:15` | logs that block today (last night if it hasn't started yet) |
| `sleep 2am-12pm`, `gym 6-7:30pm` | 12-hour times work too; a missing am/pm is inferred from the other end |
| `read @reading` | an unknown `@word` creates the activity |
| `youtube @Social media 40m !` | a standalone `!` marks the entry as **time you want back** |

If a block would overlap an existing entry, the preview says which one and offers to log only the free part or to shorten the other entry. `Tab` or `Enter` completes `@activity`. Recent activities restart with one click. `Ctrl+1…4` switch tabs; the sun/moon button toggles dark mode, and the **12h/24h** button switches every time in the app between AM/PM and 24-hour (it defaults to your system's setting). In 12-hour mode a bare `2-4` means the most recent 2–4, AM or PM.

Goals take durations as you'd say them: `8h`, `1h 30m`, `90m`, `1:30`, or a bare number of hours. What you type is saved as is.

- **Plan**: your ideal week, how the real week compares, and suggested adjustments (see below).
- **Insights**: *Where time went* shows totals for any period, change vs. the previous period, time per activity, day-by-day stacked bars (with a table view), top activities and tags. *Patterns* covers the last 28 days: a 24-hour clock of your typical day (each hour filled with what you usually do then, set times around the outside); findings as tiles, one number each (click for the full sentence); weekly goals with an even-pace marker, the likely range by Sunday and the chance of reaching the goal, and streaks; sleep regularity and how much later sleep runs on weekends; focus (session length, deep-work share, switches); a weekday × hour heatmap; trends per activity; time you want back; and set times.
- **Settings**: the guided setup; activities with color, weekly goal, archive, and when time on them is time you want back; and set times.

### Set times (time windows)

In Settings → *Set times*, give an activity a window when it **should happen** (Sleep 10 PM–7 AM) or **should not happen** (entertainment 12 AM–6 AM). A window can cross midnight and belongs to the day it starts on, so the Dec 7 sleep window is 10 PM Dec 7 to 7 AM Dec 8.

For each night, `analytics.windows` works out:
- when the activity actually started and ended, compared with the window. A session counts toward the nearest window if it overlaps it or falls within a few hours of it.
- how much of it fell inside the window
- what else took up the window (the disruptions)
- how much of the window went untracked

It then marks the night *kept*, *disrupted*, *missed* or, for windows where something should not happen, *broken*. Nights with nothing logged nearby are left out.

Today shows set times under the day's timeline, along with how last night went. Insights → Patterns adds a night-by-night chart, median start and end times, what takes over the window, and patterns such as "on nights with Bigg Boss in the window, sleep started 2h later" once there are enough nights.

### Plan

**Plan** holds the week you're aiming for as blocks (Study, weekdays 9–11 AM; Sleep every day 10 PM–7 AM). **Build my plan from goals** fills it in for you:
- every *should happen* time window becomes a daily block;
- each weekly target is split into sessions of your usual length and placed in free time, at the hours you already tend to do that activity (from the last 28 days), with a short gap between blocks.

Click a block to change or delete it, or click an empty spot to add one. Blocks you add or edit yourself are kept when the plan is rebuilt.

*Plan vs reality* (`analytics.plan_vs_actual`) compares each planned block, from the moment the block was made (an edited block starts over), with what was logged in it. A block is *kept* (80% or more spent on the planned activity), *partly* kept, *missed* (something else took it), or *not logged*. The page shows the share of the plan you followed, planned vs done per activity, day-by-day lanes (planned outlines over what you logged), the blocks that slipped most, and what sticking to the plan would have changed ("6h more study, 3h 20m less gaming").

*Suggestions* (`src/advice.ts`, drawn by `src/views/AdviceCard.tsx`) turn the last two weeks into concrete changes, biggest gain first. Each card leads with a picture of the change (now vs goal on a time-of-day track, a night-by-night bedtime staircase, a bar against its daily max) and the gain as one number; the reasoning is under **Why?**.
- move a late bedtime back gradually, 30 minutes a night, with a dated schedule;
- wrap up whatever keeps running into a window, by 30 minutes before it opens;
- stay out of *should not happen* windows, and keep to daily limits;
- spread what's left of a weekly target over the remaining days, and suggest a reachable target when the current one would need more than 8 hours a day;
- protect planned blocks that keep getting taken over.

Each suggestion says what it's based on ("13 nights tracked") and shows how sure it is on a three-dot meter: *early guess* (under 3 nights or days), *some evidence*, or *clear pattern* (7 or more). Everything is computed locally; no data leaves your machine.

### Time you want back (negative time)

Some time you want less of. It counts as negative in three ways:

1. **Over a daily limit.** Give an activity a daily max in Settings, for example Sleep at 8h/day. Time past the limit on a day is negative. A night's sleep counts toward the day it ends, so sleeping 02:00–12:00 is 2h over.
2. **Always negative.** Every minute in the category counts, for example Social media.
3. **Flagged.** End a quick entry with `!`, or use the *Negative time* switch in the entry editor. Flagged entries don't use up a category's limit.

Today hatches these stretches on the day strip and labels them on each entry. Insights → *Where time went* shows the total. Insights → *Patterns* → *Time you want back* shows days without it and the streak, per-category reasons, day-by-day and hour-of-week charts, and patterns. A pattern is listed only when the data supports it:
- the limit is overrun more when the activity starts later (correlation)
- the activity that usually comes right before negative stretches
- goal time lost on negative days
- the worst weekday
- the hours when it concentrates
- a real change in how much of it there is (see change detection below)

The GitHub button in the header opens the author's page in your browser (through Tauri's opener plugin, allowed only for that address).

## How the numbers are computed

All in `src-tauri/migrations/`, schema `analytics`:

- Entries are clipped to the requested range and split at **local** midnight/hour boundaries in your time zone (DST-safe). A running timer counts up to now.
- The database rejects overlapping entries (`EXCLUDE USING gist`) and allows only one running timer, so time is never double-counted.
- **Trends** use least-squares regression (`regr_slope`, `regr_r2`) of daily minutes over the last 28 completed days, with zero days included. Consistency is the coefficient of variation.
- **Goals** compare this week's time with where an even pace would put you now, and count consecutive past weeks that hit the target.
- **Sleep regularity** (`analytics.sleep_regularity`, for activities with a "should happen" set time) is the Sleep Regularity Index (Phillips et al., 2017): the day is sampled every 15 minutes, and SRI = 200 × P(same state as 24 hours later) − 100, so 100 means the same hours every day. Only pairs of days that both have entries count. **Social jetlag** is the median midpoint of Friday and Saturday nights minus that of work nights. A night is grouped by the date 12 hours before it starts.

In the app (`src/stats.ts`, `src/habits.ts`), on the daily series from the first day you tracked:

- **Change detection** finds when a habit changed level ("study went from 1h 10m to 3h 51m a day since Nov 26"). It uses binary segmentation with segments of at least 7 days, so weekday rhythms can't fake a change. A split is kept only if a permutation test (499 shuffles) gives p < 0.05, Bonferroni-corrected for each further split, and only if the level moves by at least 15 min and 25%. Otherwise the trend reads "steady". It needs 14 days of data.
- **Forecasts** resample your own recent days (a bootstrap, 2000 runs) to fill the rest of the week. The recent days are those since the last change if that was at least a week ago, otherwise the last 14. The 10th–90th percentile range is shown as the shaded band on goal bars, and the share of runs that reach the goal is the "chance". The random numbers are seeded, so the same data always gives the same numbers.

## Development

```sh
npm run typecheck     # TypeScript
npm run test:sql      # builds a throwaway DB from the migrations and asserts the analytics
npm run test:stats    # change detection and forecasts on synthetic series
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored   # runs the app's own server: first run, crash, restart
```

To try changes without touching your real data, run against a copy of the database:

```sh
createdb -T timing timing_dev   # once (close the app first)
npm run tauri:dev-db            # = PGDATABASE=timing_dev npm run tauri dev
```

`npm run seed` **wipes** the database named by `$PGDATABASE` (required, no default) and fills it with 90 days of sample data. Only point it at a scratch database.

Chart colors use a fixed 8-slot palette validated for color-vision deficiency, with separate light and dark steps. New categories take the lowest free slot. With more than 8 categories, charts fold the rest into "Other".
