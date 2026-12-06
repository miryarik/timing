import { useMemo, useState } from "react";
import { api, type CategoryRow, type Report } from "../api";
import { Legend, StackedDays, type Series } from "../charts/charts";
import { CategoryChip, Dot, useApp, useLoad } from "../shared";
import { RANGE_KEYS, daysIn, fmtDuration, fmtHours, fmtPct, makeRange, type RangeKey } from "../time";

const OTHER = "other";
const keyOf = (id: number | null) => (id == null ? "none" : String(id));

/** At most 8 identities on screen: top 7 by time + "Other" when there are more. */
export function seriesFor(rows: CategoryRow[]): { series: Series[]; map: (id: number | null) => string } {
  const sorted = [...rows].sort((a, b) => b.seconds - a.seconds);
  const fold = sorted.length > 8;
  const kept = fold ? sorted.slice(0, 7) : sorted;
  const keptKeys = new Set(kept.map((r) => keyOf(r.category_id)));
  // Stack and legend follow palette slot order, so neighbouring colors are the
  // pairs the palette was validated for (CVD-safe), not whatever ranks next.
  const series: Series[] = kept
    .map((r) => ({ key: keyOf(r.category_id), name: r.name ?? "Uncategorized", slot: r.category_id == null ? null : r.color_slot }))
    .sort((a, b) => (a.slot ?? 99) - (b.slot ?? 99));
  if (fold) series.push({ key: OTHER, name: `Other (${sorted.length - 7})`, slot: null });
  return { series, map: (id) => (keptKeys.has(keyOf(id)) ? keyOf(id) : OTHER) };
}

export default function Breakdown() {
  const { version } = useApp();
  const [rangeKey, setRangeKey] = useState<RangeKey>("last7");
  const range = useMemo(() => makeRange(rangeKey), [rangeKey]);
  const { data, error } = useLoad(() => api.report(range.from, range.to), [range.from.getTime(), range.to.getTime(), version]);

  return (
    <>
      <div className="page-head">
        <h1>Breakdown</h1>
        <div className="segmented" role="tablist">
          {RANGE_KEYS.map((k) => (
            <button key={k} className={k === rangeKey ? "on" : ""} onClick={() => setRangeKey(k)}>{makeRange(k).label}</button>
          ))}
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      {data && (data.summary.total_seconds === 0
        ? <div className="card empty">Nothing tracked in this range yet.</div>
        : <Body data={data} from={range.from} to={range.to} label={range.label} multiDay={rangeKey !== "today"} />)}
    </>
  );
}

function Body({ data, from, to, label, multiDay }: { data: Report; from: Date; to: Date; label: string; multiDay: boolean }) {
  const s = data.summary;
  const { series, map } = useMemo(() => seriesFor(data.by_category), [data.by_category]);
  const days = useMemo(() => daysIn(from, to), [from, to]);
  const byDay = useMemo(() => {
    const m = new Map<string, number>();
    data.daily.forEach((r) => { const k = `${r.day}|${map(r.category_id)}`; m.set(k, (m.get(k) ?? 0) + r.seconds); });
    return m;
  }, [data.daily, map]);
  const [showTable, setShowTable] = useState(false);
  const maxCat = Math.max(...data.by_category.map((c) => c.seconds));
  const dayLabel = (d: string) => new Date(d + "T00:00").toLocaleDateString([], days.length <= 7 ? { weekday: "short" } : { month: "short", day: "numeric" });

  return (
    <>
      <div className="kpis">
        <Kpi label="Tracked" value={fmtDuration(s.total_seconds)} sub={<Change pct={s.change_pct} prev={s.prev_total_seconds} />} />
        <Kpi label="Per day" value={fmtDuration(s.avg_per_day)} sub={`${fmtDuration(s.avg_per_active_day)} on days you tracked`} />
        <Kpi label="Active days" value={`${s.active_days} / ${s.days_in_range}`} sub={`${s.prev_active_days} in the period before`} />
        <Kpi label="Sessions" value={String(data.focus.sessions)} sub={data.focus.median_session_seconds != null ? `median ${fmtDuration(data.focus.median_session_seconds)}` : ""} />
      </div>

      <section className="card">
        <div className="card-head"><h2>Where the time went</h2><span className="muted small">{label} · change vs the period before</span></div>
        <div className="barlist">
          {data.by_category.map((c) => {
            const d = c.seconds - c.prev_seconds;
            return (
              <div key={keyOf(c.category_id)} className="barlist-row">
                <span className="name"><Dot slot={c.category_id == null ? null : c.color_slot} /><span>{c.name ?? "Uncategorized"}</span></span>
                <div className="barlist-track"><div className="barlist-fill" style={{ width: `${(c.seconds / maxCat) * 100}%`, background: `var(--s${c.category_id == null ? 0 : c.color_slot})` }} /></div>
                <span className="val">
                  <strong>{fmtDuration(c.seconds)}</strong> <span className="muted">{fmtPct(c.share)}</span>
                  <br /><span className="muted small">{Math.abs(d) < 60 ? "no change" : `${d > 0 ? "▲" : "▼"} ${fmtDuration(Math.abs(d))}`}</span>
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {multiDay && (
        <section className="card">
          <div className="card-head">
            <h2>Day by day</h2>
            <button className="btn ghost small" onClick={() => setShowTable(!showTable)}>{showTable ? "Chart" : "Table"}</button>
          </div>
          {showTable ? (
            <div style={{ overflowX: "auto" }}>
              <table className="data">
                <thead><tr><th>Day</th>{series.map((x) => <th key={x.key} className="num">{x.name}</th>)}<th className="num">Total</th></tr></thead>
                <tbody>
                  {days.map((d) => {
                    const vals = series.map((x) => byDay.get(`${d}|${x.key}`) ?? 0);
                    return <tr key={d}><td>{new Date(d + "T00:00").toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}</td>
                      {vals.map((v, i) => <td key={i} className="num">{v ? fmtHours(v) : "–"}</td>)}
                      <td className="num"><strong>{fmtHours(vals.reduce((a, b) => a + b, 0))}</strong></td></tr>;
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              <Legend series={series} />
              <StackedDays days={days} series={series} value={(d, k) => byDay.get(`${d}|${k}`) ?? 0} labelFor={dayLabel} />
            </>
          )}
        </section>
      )}

      <div className="grid-2">
        <section className="card">
          <h2>Top activities</h2>
          <table className="data">
            <thead><tr><th>Activity</th><th>Category</th><th className="num">Sessions</th><th className="num">Time</th></tr></thead>
            <tbody>
              {data.top_activities.map((a, i) => (
                <tr key={i}>
                  <td>{a.description ?? <span className="muted">Untitled</span>}</td>
                  <td><CategoryChip name={a.category_name} slot={a.color_slot} /></td>
                  <td className="num">{a.sessions}</td>
                  <td className="num">{fmtDuration(a.seconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h2>Tags</h2>
          {data.by_tag.length === 0 ? <div className="empty">No tagged entries. Add <code>#tag</code> when logging.</div> : (
            <table className="data">
              <thead><tr><th>Tag</th><th className="num">Sessions</th><th className="num">Time</th><th className="num">Share</th></tr></thead>
              <tbody>
                {data.by_tag.map((t) => (
                  <tr key={t.tag}><td>#{t.tag}</td><td className="num">{t.sessions}</td><td className="num">{fmtDuration(t.seconds)}</td><td className="num">{fmtPct(t.seconds / s.total_seconds)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}

export function Kpi({ label, value, sub }: { label: string; value: string; sub?: React.ReactNode }) {
  return (
    <div className="kpi">
      <h3>{label}</h3>
      <span className="v">{value}</span>
      {sub && <span className="sub">{sub}</span>}
    </div>
  );
}

function Change({ pct, prev }: { pct: number | null; prev: number }) {
  if (pct == null) return <>nothing in the period before</>;
  return <>{pct >= 0 ? "▲" : "▼"} {Math.abs(pct)}% vs {fmtDuration(prev)} before</>;
}
