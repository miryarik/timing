import { useState } from "react";
import { api, type Category, type Slot } from "../api";
import { useApp } from "../shared";

const SLOTS: Slot[] = [1, 2, 3, 4, 5, 6, 7, 8];

export default function Categories() {
  const { categories, act } = useApp();
  const [name, setName] = useState("");
  const used = new Set(categories.filter((c) => !c.archived).map((c) => c.color_slot));
  const free = SLOTS.find((s) => !used.has(s)) ?? 1;

  const add = async () => {
    if (!name.trim()) return;
    if (await act(() => api.createCategory({ name: name.trim(), colorSlot: free, weeklyTargetMinutes: null }))) setName("");
  };

  const active = categories.filter((c) => !c.archived);
  const archived = categories.filter((c) => c.archived);

  return (
    <>
      <div className="page-head"><h1>Categories</h1></div>
      <section className="card">
        <div style={{ display: "flex", gap: 8 }}>
          <input className="input" style={{ flex: 1 }} value={name} placeholder="New category name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          <button className="btn primary" onClick={add} disabled={!name.trim()}>Add</button>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          The palette has 8 colors that stay distinguishable, including for color-blind readers. With more than 8 active categories,
          charts group the smallest under “Other”. A weekly target turns on pace tracking and streaks in Insights.
        </p>
        {active.length > 8 && <p className="small" style={{ margin: 0 }}>You have {active.length} active categories; some share a color. Consider archiving rarely used ones.</p>}
        <div>
          <div className="cat-row muted small" style={{ borderTop: 0 }}><span>Name</span><span>Color</span><span>Weekly target (hours)</span><span /></div>
          {active.map((c) => <Row key={c.id} c={c} />)}
        </div>
      </section>
      {archived.length > 0 && (
        <section className="card">
          <h2>Archived</h2>
          <p className="muted small" style={{ margin: 0 }}>Hidden from quick entry; their past time still counts in reports.</p>
          {archived.map((c) => <Row key={c.id} c={c} />)}
        </section>
      )}
    </>
  );
}

function Row({ c }: { c: Category }) {
  const { act } = useApp();
  const [name, setName] = useState(c.name);
  const [target, setTarget] = useState(c.weekly_target_minutes ? String(c.weekly_target_minutes / 60) : "");

  const save = (patch: Partial<{ name: string; colorSlot: number; weeklyTargetMinutes: number | null; archived: boolean }>) =>
    act(() => api.updateCategory({
      id: c.id, name: c.name, colorSlot: c.color_slot, weeklyTargetMinutes: c.weekly_target_minutes, archived: c.archived, ...patch,
    }));

  const saveTarget = () => {
    const h = parseFloat(target.replace(",", "."));
    const minutes = target.trim() === "" || !(h > 0) ? null : Math.round(h * 60);
    if (minutes !== c.weekly_target_minutes) save({ weeklyTargetMinutes: minutes });
  };

  return (
    <div className="cat-row">
      <input className="input" value={name} onChange={(e) => setName(e.target.value)}
        onBlur={() => name.trim() && name !== c.name && save({ name: name.trim() })} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
      <div className="slots" role="radiogroup" aria-label={`Color for ${c.name}`}>
        {SLOTS.map((s) => (
          <button key={s} role="radio" aria-checked={c.color_slot === s} aria-label={`Color ${s}`} className={c.color_slot === s ? "on" : ""}
            style={{ background: `var(--s${s})` }} onClick={() => save({ colorSlot: s })} />
        ))}
      </div>
      <input className="input" inputMode="decimal" placeholder="none" value={target} onChange={(e) => setTarget(e.target.value)}
        onBlur={saveTarget} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
      <div style={{ display: "flex", gap: 4 }}>
        <button className="btn ghost small" onClick={() => save({ archived: !c.archived })}>{c.archived ? "Restore" : "Archive"}</button>
        <button className="btn ghost small danger" onClick={() => { if (confirm(`Delete “${c.name}”? Its entries stay, uncategorized.`)) act(() => api.deleteCategory(c.id)); }}>Delete</button>
      </div>
    </div>
  );
}
