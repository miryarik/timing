import { createContext, useContext, useEffect, useState } from "react";
import type { Category, Entry, Slot } from "./api";

export const slotColor = (slot: Slot | null | undefined) => `var(--s${slot ?? 0})`;

export function Dot({ slot }: { slot: Slot | null | undefined }) {
  return <span className="dot" style={{ background: slotColor(slot) }} aria-hidden />;
}

export function CategoryChip({ name, slot }: { name: string | null; slot: Slot | null }) {
  return (
    <span className="chip">
      <Dot slot={slot} />
      {name ?? "Uncategorized"}
    </span>
  );
}

/** Re-render every `ms` while mounted (for running clocks). */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export interface AppState {
  categories: Category[];
  current: Entry | null;
  /** bumps after any write, so views refetch */
  version: number;
  /** run a write, surface its error, then refresh shared state */
  act: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  refresh: () => Promise<void>;
}

export const AppCtx = createContext<AppState>(null as never);
export const useApp = () => useContext(AppCtx);

/** Fetch on mount and whenever deps change; keeps the previous data while loading. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: string | null } {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fn().then(
      (d) => { if (live) { setData(d); setError(null); } },
      (e) => { if (live) setError(typeof e === "string" ? e : String(e)); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error };
}
