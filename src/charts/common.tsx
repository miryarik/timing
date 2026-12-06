import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** Width of a container, tracked with ResizeObserver. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(ref.current);
    setW(ref.current.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export interface Tip { x: number; y: number; content: ReactNode }

export function VizTooltip({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return <div className="viz-tooltip" style={{ left: tip.x, top: tip.y }}>{tip.content}</div>;
}

/** "Nice" axis maximum and ticks for a value in hours. */
export function hourTicks(maxSeconds: number, count = 4): { max: number; ticks: number[] } {
  const maxH = Math.max(maxSeconds / 3600, 0.5);
  const raw = maxH / count;
  const steps = [0.25, 0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 24, 48];
  const step = steps.find((s) => s >= raw) ?? Math.ceil(raw);
  const top = Math.ceil(maxH / step) * step;
  const ticks: number[] = [];
  for (let t = 0; t <= top + 1e-9; t += step) ticks.push(t * 3600);
  return { max: top * 3600, ticks };
}

/** Rect with only the top corners rounded (data end), anchored to the baseline. */
export function topRoundedRect(x: number, y: number, w: number, h: number, r: number) {
  if (h <= 0 || w <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}
