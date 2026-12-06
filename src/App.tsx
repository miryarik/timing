import { useCallback, useEffect, useState } from "react";
import { api, errorText, type Category, type Entry } from "./api";
import { AppCtx, Dot, useNow, type AppState } from "./shared";
import { fmtClock } from "./time";
import Track from "./views/Track";
import Breakdown from "./views/Breakdown";
import Insights from "./views/Insights";
import Categories from "./views/Categories";

const VIEWS = [
  { key: "track", label: "Track", el: Track },
  { key: "breakdown", label: "Breakdown", el: Breakdown },
  { key: "insights", label: "Insights", el: Insights },
  { key: "categories", label: "Categories", el: Categories },
] as const;
type ViewKey = (typeof VIEWS)[number]["key"];

export default function App() {
  const [view, setView] = useState<ViewKey>("track");
  const [categories, setCategories] = useState<Category[]>([]);
  const [current, setCurrent] = useState<Entry | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [cats, cur] = await Promise.all([api.listCategories(), api.currentEntry()]);
      setCategories(cats);
      setCurrent(cur);
      setVersion((v) => v + 1);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  const act = useCallback<AppState["act"]>(async (fn) => {
    try {
      const r = await fn();
      setError(null);
      await refresh();
      return r;
    } catch (e) {
      setError(errorText(e));
      return undefined;
    }
  }, [refresh]);

  useEffect(() => { refresh(); }, [refresh]);

  // Ctrl/Cmd+1..4 switches views; refresh when the window regains focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key >= "1" && e.key <= String(VIEWS.length)) {
        e.preventDefault();
        setView(VIEWS[Number(e.key) - 1].key);
      }
    };
    const onFocus = () => refresh();
    window.addEventListener("keydown", onKey);
    window.addEventListener("focus", onFocus);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("focus", onFocus); };
  }, [refresh]);

  const View = VIEWS.find((v) => v.key === view)!.el;

  return (
    <AppCtx.Provider value={{ categories, current, version, act, refresh }}>
      <div className="app">
        <nav className="sidebar">
          <div className="brand">Timing</div>
          {VIEWS.map((v, i) => (
            <button key={v.key} className={`nav-item ${view === v.key ? "active" : ""}`} onClick={() => setView(v.key)}>
              {v.label} <kbd>Ctrl {i + 1}</kbd>
            </button>
          ))}
          {current && view !== "track" && <MiniTimer entry={current} onStop={() => act(api.stopTimer)} />}
        </nav>
        <main className="main">
          <div className="page">
            {error && (
              <div className="error" role="alert">
                <span>{error}</span>
                <button className="btn ghost" onClick={() => setError(null)}>Dismiss</button>
              </div>
            )}
            <View />
          </div>
        </main>
      </div>
    </AppCtx.Provider>
  );
}

function MiniTimer({ entry, onStop }: { entry: Entry; onStop: () => void }) {
  const now = useNow();
  const secs = (now.getTime() - new Date(entry.started_at).getTime()) / 1000;
  return (
    <div className="sidebar-timer">
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <Dot slot={entry.color_slot} />
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {entry.description || entry.category_name || "Untitled"}
        </span>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
        <strong className="tnum">{fmtClock(secs)}</strong>
        <button className="btn" onClick={onStop}>Stop</button>
      </div>
    </div>
  );
}
