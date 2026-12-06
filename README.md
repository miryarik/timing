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

**Sample data:** after the app has started once (so the schema exists), run `npm run seed`. This **wipes** all entries and categories and loads 60 days of example data.

## Using it

Type in the quick-entry bar on **Track** (press `/` to focus it):

| You type | What happens |
|---|---|
| `fix login bug @Deep work #focus` | starts a timer (stops the running one) |
| `standup @Meetings 15m` | logs 15 minutes ending now (before the running timer, if any) |
| `lunch 12:30-13:15` | logs that block today (last night if it hasn't started yet) |
| `read @reading` | an unknown `@word` creates the category |

`Tab` or `Enter` completes `@category`. Recent activities restart with one click. The day view shows untracked gaps, and **Fill** logs into a gap. `Ctrl+1…4` switch tabs; the sun/moon button toggles dark mode.

- **Breakdown**: totals, change vs. the previous period, time per category, day-by-day stacked bars (with a table view), top activities, tags.
- **Insights**: plain-language observations; weekly goals with an even-pace marker, end-of-week projection and streaks; focus metrics (median session, deep-work share, fragmentation, context switches, day coverage); a weekday × hour heatmap; and per-category trends.
- **Categories**: name, color, weekly target, archive.

## How the numbers are computed

All in `src-tauri/migrations/0001_init.sql`, schema `analytics`:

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

Chart colors use a fixed 8-slot palette validated for color-vision deficiency, with separate light and dark steps. New categories take the lowest free slot. With more than 8 categories, charts fold the rest into "Other".
