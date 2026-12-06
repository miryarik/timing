import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Card, Chip } from "@heroui/react";
import type { Category, Entry, Slot } from "./api";

export const slotColor = (slot: Slot | null | undefined) => `var(--s${slot ?? 0})`;

export function Dot({ slot, size = 10 }: { slot: Slot | null | undefined; size?: number }) {
  return <span aria-hidden className="inline-block shrink-0 rounded-[3px]" style={{ width: size, height: size, background: slotColor(slot) }} />;
}

export function CategoryChip({ name, slot }: { name: string | null; slot: Slot | null }) {
  return (
    <Chip size="sm" variant="secondary" className="gap-1.5">
      <Dot slot={slot} size={8} />
      <Chip.Label>{name ?? "Uncategorized"}</Chip.Label>
    </Chip>
  );
}

export function TagList({ tags }: { tags: string[] }) {
  if (!tags.length) return null;
  return <span className="text-xs text-muted">{tags.map((t) => `#${t}`).join(" ")}</span>;
}

/** Card with a title row; the HeroUI card supplies surface, radius and padding. */
export function Panel({ title, aside, children, className = "" }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={`min-w-0 ${className}`}>
      {(title || aside) && (
        <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-2">
          {title && <Card.Title className="text-base font-semibold">{title}</Card.Title>}
          {aside && <div className="flex items-center gap-2 text-xs text-muted">{aside}</div>}
        </Card.Header>
      )}
      <Card.Content className="flex flex-col gap-4">{children}</Card.Content>
    </Card>
  );
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <div className="py-10 text-center text-sm text-muted">{children}</div>;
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
  /** run a write; on failure show a toast and return undefined; always refresh shared state */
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
