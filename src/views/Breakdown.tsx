import { useMemo, useState, type ReactNode } from "react";
import { Card, Table, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { ArrowDownRight, ArrowUpRight, BarChart3, Minus, Table2 } from "lucide-react";
import { api, type CategoryRow, type Report } from "../api";
import { Legend, StackedDays, type Series } from "../charts/charts";
import { CategoryChip, Dot, EmptyNote, PageHeader, Panel, useApp, useLoad } from "../shared";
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

export function Segmented<K extends string>({ value, onChange, options, label, size = "sm" }: {
  value: K; onChange: (k: K) => void; options: { key: K; label: ReactNode }[]; label: string; size?: "sm" | "md";
}) {
  return (
    <ToggleButtonGroup aria-label={label} size={size} selectionMode="single" disallowEmptySelection
      selectedKeys={[value]} onSelectionChange={(keys) => { const k = [...keys][0]; if (k != null) onChange(k as K); }}>
      {options.map((o) => <ToggleButton key={o.key} id={o.key}>{o.label}</ToggleButton>)}
    </ToggleButtonGroup>
  );
}

export default function Breakdown() {
  const { version } = useApp();
  const [rangeKey, setRangeKey] = useState<RangeKey>("last7");
  const range = useMemo(() => makeRange(rangeKey), [rangeKey]);
  const { data, error } = useLoad(() => api.report(range.from, range.to), [range.from.getTime(), range.to.getTime(), version]);

  return (
    <>
      <PageHeader title="Breakdown" subtitle="Where your time went, compared with the period before">
        <Segmented label="Range" value={rangeKey} onChange={setRangeKey} options={RANGE_KEYS.map((k) => ({ key: k, label: makeRange(k).label }))} />
      </PageHeader>
      {error && <p className="text-sm text-danger">{error}</p>}
      {data && (data.summary.total_seconds === 0
        ? <Card><Card.Content><EmptyNote>Nothing tracked in this range yet.</EmptyNote></Card.Content></Card>
        : <Body data={data} from={range.from} to={range.to} label={range.label} multiDay={rangeKey !== "today"} />)}
    </>
  );
}

export function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <Card>
      <Card.Content className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted">{label}</span>
        <span className="text-3xl font-semibold tracking-tight">{value}</span>
        {sub && <span className="text-xs text-muted">{sub}</span>}
      </Card.Content>
    </Card>
  );
}

export function Delta({ seconds, pct }: { seconds?: number; pct?: number | null }) {
  const v = pct ?? seconds ?? 0;
  if (pct === null || (seconds !== undefined && Math.abs(seconds) < 60)) {
    return <span className="inline-flex items-center gap-0.5 text-muted"><Minus size={12} />{pct === null ? "new" : "same"}</span>;
  }
  const Icon = v > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center gap-0.5 text-muted">
      <Icon size={12} />{pct != null ? `${Math.abs(pct)}%` : fmtDuration(Math.abs(seconds!))}
    </span>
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
  const [mode, setMode] = useState<"chart" | "table">("chart");
  const maxCat = Math.max(...data.by_category.map((c) => c.seconds));
  const dayLabel = (d: string) => new Date(d + "T00:00").toLocaleDateString([], days.length <= 7 ? { weekday: "short" } : { month: "short", day: "numeric" });

  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Kpi label="Tracked" value={fmtDuration(s.total_seconds)} sub={<><Delta pct={s.change_pct} /> vs {fmtDuration(s.prev_total_seconds)} before</>} />
        <Kpi label="Per day" value={fmtDuration(s.avg_per_day)} sub={`${fmtDuration(s.avg_per_active_day)} on days you tracked`} />
        <Kpi label="Active days" value={<>{s.active_days}<span className="text-lg text-muted"> / {s.days_in_range}</span></>} sub={`${s.prev_active_days} in the period before`} />
        <Kpi label="Negative time" value={<span className={data.negative.total_seconds > 0 ? "text-danger" : ""}>{fmtDuration(data.negative.total_seconds)}</span>}
          sub={data.negative.total_seconds > 0
            ? <>{fmtPct(data.negative.total_seconds / Math.max(1, s.total_seconds))} of tracked · <Delta pct={data.negative.change_pct} /></>
            : "none in this range"} />
        <Kpi label="Sessions" value={data.focus.sessions} sub={data.focus.median_session_seconds != null ? `median ${fmtDuration(data.focus.median_session_seconds)}` : ""} />
      </div>

      <Panel title="Where the time went" aside={<>{label} · change vs the period before</>}>
        <div className="flex flex-col gap-3">
          {data.by_category.map((c) => (
            <div key={keyOf(c.category_id)} className="grid grid-cols-[160px_1fr_auto] items-center gap-4">
              <span className="flex min-w-0 items-center gap-2 text-sm"><Dot slot={c.category_id == null ? null : c.color_slot} /><span className="truncate">{c.name ?? "Uncategorized"}</span></span>
              <div className="h-3">
                <div className="h-full min-w-0.5 rounded-r-[4px]" style={{ width: `${(c.seconds / maxCat) * 100}%`, background: `var(--s${c.category_id == null ? 0 : c.color_slot})` }} />
              </div>
              <span className="tnum flex items-baseline justify-end gap-2 text-sm whitespace-nowrap">
                <strong className="w-16 text-right">{fmtDuration(c.seconds)}</strong>
                <span className="w-9 text-right text-xs text-muted">{fmtPct(c.share)}</span>
                <span className="w-20 text-right text-xs"><Delta seconds={c.seconds - c.prev_seconds} /></span>
              </span>
            </div>
          ))}
        </div>
      </Panel>

      {multiDay && (
        <Panel title="Day by day" aside={
          <Segmented label="View" value={mode} onChange={setMode}
            options={[{ key: "chart", label: <><BarChart3 size={14} /> Chart</> }, { key: "table", label: <><Table2 size={14} /> Table</> }]} />
        }>
          {mode === "table" ? (
            <Table variant="secondary">
              <Table.ScrollContainer>
                <Table.Content aria-label="Hours per day by category">
                  <Table.Header>
                    <Table.Column isRowHeader>Day</Table.Column>
                    {series.map((x) => <Table.Column key={x.key} className="text-right">{x.name}</Table.Column>)}
                    <Table.Column className="text-right">Total</Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {days.map((d) => {
                      const vals = series.map((x) => byDay.get(`${d}|${x.key}`) ?? 0);
                      return (
                        <Table.Row key={d}>
                          <Table.Cell>{new Date(d + "T00:00").toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}</Table.Cell>
                          {vals.map((v, i) => <Table.Cell key={i} className="tnum text-right">{v ? fmtHours(v) : "–"}</Table.Cell>)}
                          <Table.Cell className="tnum text-right font-semibold">{fmtHours(vals.reduce((a, b) => a + b, 0))}</Table.Cell>
                        </Table.Row>
                      );
                    })}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table>
          ) : (
            <>
              <Legend series={series} />
              <StackedDays days={days} series={series} value={(d, k) => byDay.get(`${d}|${k}`) ?? 0} labelFor={dayLabel} />
            </>
          )}
        </Panel>
      )}

      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <Panel title="Top activities">
          <Table variant="secondary">
            <Table.ScrollContainer>
              <Table.Content aria-label="Top activities">
                <Table.Header>
                  <Table.Column isRowHeader>Activity</Table.Column>
                  <Table.Column>Category</Table.Column>
                  <Table.Column className="text-right">Sessions</Table.Column>
                  <Table.Column className="text-right">Time</Table.Column>
                </Table.Header>
                <Table.Body>
                  {data.top_activities.map((a, i) => (
                    <Table.Row key={i}>
                      <Table.Cell>{a.description ?? <span className="text-muted">Untitled</span>}</Table.Cell>
                      <Table.Cell><CategoryChip name={a.category_name} slot={a.color_slot} /></Table.Cell>
                      <Table.Cell className="tnum text-right">{a.sessions}</Table.Cell>
                      <Table.Cell className="tnum text-right">{fmtDuration(a.seconds)}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Content>
            </Table.ScrollContainer>
          </Table>
        </Panel>
        <Panel title="Tags">
          {data.by_tag.length === 0 ? <EmptyNote>No tagged entries yet. Add #tag when logging.</EmptyNote> : (
            <Table variant="secondary">
              <Table.ScrollContainer>
                <Table.Content aria-label="Time by tag">
                  <Table.Header>
                    <Table.Column isRowHeader>Tag</Table.Column>
                    <Table.Column className="text-right">Sessions</Table.Column>
                    <Table.Column className="text-right">Time</Table.Column>
                    <Table.Column className="text-right">Share</Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {data.by_tag.map((t) => (
                      <Table.Row key={t.tag}>
                        <Table.Cell>#{t.tag}</Table.Cell>
                        <Table.Cell className="tnum text-right">{t.sessions}</Table.Cell>
                        <Table.Cell className="tnum text-right">{fmtDuration(t.seconds)}</Table.Cell>
                        <Table.Cell className="tnum text-right">{fmtPct(t.seconds / s.total_seconds)}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table>
          )}
        </Panel>
      </div>
    </>
  );
}
