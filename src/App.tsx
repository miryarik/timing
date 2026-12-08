import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Tabs, Toast, Tooltip, toast, useTheme } from "@heroui/react";
import { Moon, Square, Sun, Timer } from "lucide-react";
import { api, errorText, type Category, type Entry } from "./api";
import { AppCtx, Dot, useNow, type AppState } from "./shared";
import { fmtClock, getHour12, setHour12 } from "./time";
import Track from "./views/Track";
import Plan from "./views/Plan";
import Breakdown from "./views/Breakdown";
import Insights from "./views/Insights";
import Categories from "./views/Categories";

const VIEWS = [
  { key: "track", label: "Track", el: Track },
  { key: "plan", label: "Plan", el: Plan },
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
  const [fatal, setFatal] = useState<string | null>(null);
  const [hour12, setHour12State] = useState(getHour12);
  const toggleClock = () => { setHour12(!hour12); setHour12State(!hour12); };

  const refresh = useCallback(async () => {
    try {
      const [cats, cur] = await Promise.all([api.listCategories(), api.currentEntry()]);
      setCategories(cats);
      setCurrent(cur);
      setVersion((v) => v + 1);
      setFatal(null);
    } catch (e) {
      setFatal(errorText(e));
    }
  }, []);

  const act = useCallback<AppState["act"]>(async (fn) => {
    try {
      return await fn();
    } catch (e) {
      toast.danger(errorText(e));
      return undefined;
    } finally {
      await refresh();
    }
  }, [refresh]);

  useEffect(() => { refresh(); }, [refresh]);

  // Ctrl/Cmd+1..5 switches tabs; refresh when the window regains focus.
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
    <AppCtx.Provider value={{ categories, current, version, act, refresh, hour12 }}>
      <Toast.Provider placement="bottom end" />
      <div className="flex h-full flex-col">
        <header className="sticky top-0 z-30 border-b border-separator bg-background/80 backdrop-blur-md">
          <div className="mx-auto grid h-14 max-w-6xl grid-cols-[1fr_auto_1fr] items-center gap-4 px-6">
            <div className="flex items-center gap-2 font-semibold tracking-tight">
              <span className="grid size-7 place-items-center rounded-lg bg-accent text-accent-foreground"><Timer size={16} strokeWidth={2.5} /></span>
              Timing
            </div>
            <Tabs selectedKey={view} onSelectionChange={(k) => setView(k as ViewKey)}>
              <Tabs.ListContainer>
                <Tabs.List aria-label="Views">
                  {VIEWS.map((v, i) => (
                    <Tabs.Tab key={v.key} id={v.key} className="px-4">
                      {v.label}
                      <span className="sr-only"> (Ctrl {i + 1})</span>
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  ))}
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>
            <div className="flex items-center justify-end gap-2">
              {current && <TimerPill entry={current} onStop={() => act(api.stopTimer)} onOpen={() => setView("track")} />}
              <ClockToggle hour12={hour12} onToggle={toggleClock} />
              <ThemeToggle />
            </div>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-6xl flex-col gap-5 px-6 pt-6 pb-16">
            {fatal && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>Can't reach the database</Alert.Title>
                  <Alert.Description>{fatal}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}
            <View />
          </div>
        </main>
      </div>
    </AppCtx.Provider>
  );
}

function TimerPill({ entry, onStop, onOpen }: { entry: Entry; onStop: () => void; onOpen: () => void }) {
  const now = useNow();
  const secs = (now.getTime() - new Date(entry.started_at).getTime()) / 1000;
  return (
    <div className="flex items-center gap-1 rounded-full border border-border bg-surface py-1 pr-1 pl-3 shadow-sm">
      <button className="flex min-w-0 items-center gap-2 text-sm" onClick={onOpen} title="Go to timer">
        <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full opacity-60" style={{ background: "var(--s1)" }} /><Dot slot={entry.color_slot} size={8} /></span>
        <span className="max-w-36 truncate text-muted">{entry.description || entry.category_name || "Untitled"}</span>
        <span className="tnum font-semibold">{fmtClock(secs)}</span>
      </button>
      <Tooltip delay={400}>
        <Tooltip.Trigger>
          <Button isIconOnly size="sm" variant="ghost" aria-label="Stop timer" onPress={onStop} className="rounded-full">
            <Square size={12} fill="currentColor" />
          </Button>
        </Tooltip.Trigger>
        <Tooltip.Content>Stop</Tooltip.Content>
      </Tooltip>
    </div>
  );
}

function ClockToggle({ hour12, onToggle }: { hour12: boolean; onToggle: () => void }) {
  return (
    <Tooltip delay={400}>
      <Tooltip.Trigger>
        <Button size="sm" variant="ghost" aria-label={hour12 ? "Switch to 24-hour clock" : "Switch to 12-hour clock"} onPress={onToggle} className="tnum px-2 text-xs font-semibold">
          {hour12 ? "12h" : "24h"}
        </Button>
      </Tooltip.Trigger>
      <Tooltip.Content>{hour12 ? "Showing 12-hour times (AM/PM). Switch to 24-hour" : "Showing 24-hour times. Switch to 12-hour (AM/PM)"}</Tooltip.Content>
    </Tooltip>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme("system");
  const dark = resolvedTheme === "dark";
  return (
    <Tooltip delay={400}>
      <Tooltip.Trigger>
        <Button isIconOnly size="sm" variant="ghost" aria-label="Toggle dark mode" onPress={() => setTheme(dark ? "light" : "dark")}>
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </Button>
      </Tooltip.Trigger>
      <Tooltip.Content>{dark ? "Light mode" : "Dark mode"}</Tooltip.Content>
    </Tooltip>
  );
}
