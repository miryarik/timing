// Guided setup: a few plain questions that set up activities, goals, a bedtime and a
// weekly plan. Shown automatically to a new user and re-runnable from Settings. It only
// adds activities and updates goals; it never deletes anything or touches logged time.

import { useEffect, useMemo, useState } from "react";
import { Button, InputGroup, Modal, Switch, Label, TextField, TimeField } from "@heroui/react";
import { Time } from "@internationalized/date";
import { Check, Plus } from "lucide-react";
import { api, type Category, type Slot, type TimeWindow } from "../api";
import { suggestPlan } from "../plan";
import { Dot, DurationInput, useApp } from "../shared";
import { fmtClockMinutes, fmtDuration, toMinutes } from "../time";
import { Segmented } from "./Breakdown";
import { nextSlot } from "./Today";

type Mode = "more" | "less" | "cut" | "track";
interface Pick { name: string; id?: number; slot?: Slot; on: boolean; mode: Mode; minutes: number | null }

const PRESETS: [string, Mode, number | null][] = [
  ["Sleep", "track", null], ["Work", "more", 40 * 60], ["Study", "more", 10 * 60], ["Exercise", "more", 3 * 60],
  ["Reading", "more", 3 * 60], ["Meals", "track", null], ["Chores", "track", null], ["Commute", "track", null],
  ["Friends & family", "track", null], ["Social media", "less", 60], ["Gaming", "less", 60], ["TV & videos", "less", 60],
];
const MODES: { key: Mode; label: string }[] = [
  { key: "more", label: "At least" }, { key: "less", label: "At most" }, { key: "cut", label: "Cut it out" }, { key: "track", label: "Just track" },
];
const isSleep = (name: string) => /sleep/i.test(name);

function fromCategory(c: Category): Pick {
  const mode: Mode = c.weekly_target_minutes ? "more" : c.daily_limit_minutes === 0 ? "cut" : c.daily_limit_minutes ? "less" : "track";
  return { name: c.name, id: c.id, slot: c.color_slot, on: !c.archived, mode, minutes: mode === "more" ? c.weekly_target_minutes : mode === "less" ? c.daily_limit_minutes : null };
}

const toTime = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return new Time(h, m); };
const fromTime = (t: Time) => `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;

export default function Setup({ onClose }: { onClose: () => void }) {
  const { categories, act, go, hour12 } = useApp();
  const [step, setStep] = useState(0);
  const [picks, setPicks] = useState<Pick[]>(() => {
    const have = categories.map(fromCategory);
    const names = new Set(have.map((p) => p.name.toLowerCase()));
    return [...have, ...PRESETS.filter(([n]) => !names.has(n.toLowerCase())).map(([name, mode, minutes]) => ({ name, on: false, mode, minutes }))];
  });
  const [custom, setCustom] = useState("");
  const [windows, setWindows] = useState<TimeWindow[]>([]);
  const [bed, setBed] = useState({ on: true, start: "23:00", end: "07:00" });
  const [plan, setPlan] = useState(true);
  const [busy, setBusy] = useState(false);

  const chosen = picks.filter((p) => p.on);
  const sleep = chosen.find((p) => isSleep(p.name));
  const sleepWindow = useMemo(() => windows.find((w) => w.kind === "within" && w.category_id === sleep?.id), [windows, sleep?.id]);
  useEffect(() => { api.listWindows().then(setWindows, () => {}); }, []);
  useEffect(() => { if (sleepWindow) setBed({ on: true, start: sleepWindow.start_time, end: sleepWindow.end_time }); }, [sleepWindow]);

  const set = (name: string, patch: Partial<Pick>) => setPicks((ps) => ps.map((p) => (p.name === name ? { ...p, ...patch } : p)));
  const addCustom = () => {
    const n = custom.trim();
    if (!n) return;
    setPicks((ps) => ps.some((p) => p.name.toLowerCase() === n.toLowerCase())
      ? ps.map((p) => (p.name.toLowerCase() === n.toLowerCase() ? { ...p, on: true } : p))
      : [...ps, { name: n, on: true, mode: "track", minutes: null }]);
    setCustom("");
  };

  const finish = async () => {
    setBusy(true);
    const ok = await act(async () => {
      const all = [...categories];
      let sleepId = sleep?.id;
      for (const p of chosen) {
        const weekly = p.mode === "more" ? p.minutes : null;
        const daily = p.mode === "less" ? p.minutes : p.mode === "cut" ? 0 : null;
        if (p.id == null) {
          const c = await api.createCategory({ name: p.name, colorSlot: nextSlot(all), weeklyTargetMinutes: weekly, dailyLimitMinutes: daily });
          all.push(c);
          if (isSleep(p.name)) sleepId = c.id;
        } else {
          const c = categories.find((x) => x.id === p.id)!;
          await api.updateCategory({ id: c.id, name: c.name, colorSlot: c.color_slot, weeklyTargetMinutes: weekly, dailyLimitMinutes: daily, archived: false });
        }
      }
      if (sleepId != null && bed.on && bed.start !== bed.end) {
        const body = { categoryId: sleepId, kind: "within" as const, startTime: bed.start, endTime: bed.end };
        if (sleepWindow) await api.updateWindow({ id: sleepWindow.id, ...body });
        else await api.createWindow(body);
      }
      if (plan) {
        const [cats, wins, profiles, existing] = await Promise.all([api.listCategories(), api.listWindows(), api.categoryProfile(28), api.listPlan()]);
        await api.replaceSuggestedPlan(suggestPlan({ categories: cats, windows: wins, profiles, existing }).blocks);
      }
      return true;
    });
    setBusy(false);
    if (ok) { onClose(); go(plan ? "plan" : "today"); }
  };

  const steps = [
    {
      title: "What do you spend your time on?",
      sub: "Pick everything you'd like to keep track of. You can change this later.",
      body: (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {picks.map((p) => (
              <button key={p.name} type="button" aria-pressed={p.on} onClick={() => set(p.name, { on: !p.on })}
                className={`flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm ${p.on ? "border-accent bg-accent/10 font-medium" : "border-border hover:bg-default/50"}`}>
                {p.on ? <Check size={14} className="text-accent" /> : p.slot ? <Dot slot={p.slot} /> : <Plus size={14} className="text-muted" />}
                {p.name}
              </button>
            ))}
          </div>
          <TextField aria-label="Something else" value={custom} onChange={setCustom}>
            <InputGroup>
              <InputGroup.Input placeholder="Something else? Type it here" onKeyDown={(e) => e.key === "Enter" && addCustom()} />
              <InputGroup.Suffix className="pr-1"><Button size="sm" variant="secondary" isDisabled={!custom.trim()} onPress={addCustom}>Add</Button></InputGroup.Suffix>
            </InputGroup>
          </TextField>
        </div>
      ),
      ok: chosen.length > 0,
    },
    {
      title: "What are you aiming for?",
      sub: "More of something (e.g. at least 10 hours of study a week), or less (at most 1 hour of social media a day). Time past an \"at most\" is shown as time you want back.",
      body: (
        <div className="flex flex-col divide-y divide-separator">
          {chosen.map((p) => (
            <div key={p.name} className="grid grid-cols-[110px_1fr] items-center gap-x-4 gap-y-2 py-2.5">
              <span className="truncate font-medium">{p.name}</span>
              <Segmented label={`Goal for ${p.name}`} value={p.mode}
                onChange={(m) => set(p.name, { mode: m, minutes: m === "more" ? (p.mode === "more" ? p.minutes : 5 * 60) : m === "less" ? (p.mode === "less" ? p.minutes : 60) : null })}
                options={MODES} />
              <div className="col-start-2 empty:hidden">
                {(p.mode === "more" || p.mode === "less") && (
                  <DurationInput label={`${p.name} goal`} unit={p.mode === "more" ? "a week" : "a day"} minutes={p.minutes} allowEmpty={false}
                    onCommit={(m) => m && set(p.name, { minutes: m })} className="w-40" />
                )}
                {p.mode === "cut" && <span className="text-sm text-muted">Any time on it counts as time you want back</span>}
              </div>
            </div>
          ))}
        </div>
      ),
      ok: true,
    },
    {
      title: "When do you want to sleep?",
      sub: sleep ? "A set bedtime lets the app tell you how your nights really go, and what keeps you up." : "You didn't pick Sleep, so there's no bedtime to set. Go back to add it, or continue.",
      body: sleep ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1.5 text-sm"><span className="font-medium">Go to bed at</span>
              <TimeField aria-label="Bedtime" value={toTime(bed.start)} onChange={(v) => v && setBed({ ...bed, start: fromTime(v as Time) })} hourCycle={hour12 ? 12 : 24} isDisabled={!bed.on}>
                <TimeField.Group><TimeField.Input>{(seg) => <TimeField.Segment segment={seg} />}</TimeField.Input></TimeField.Group>
              </TimeField>
            </label>
            <label className="flex flex-col gap-1.5 text-sm"><span className="font-medium">Wake up at</span>
              <TimeField aria-label="Wake up" value={toTime(bed.end)} onChange={(v) => v && setBed({ ...bed, end: fromTime(v as Time) })} hourCycle={hour12 ? 12 : 24} isDisabled={!bed.on}>
                <TimeField.Group><TimeField.Input>{(seg) => <TimeField.Segment segment={seg} />}</TimeField.Input></TimeField.Group>
              </TimeField>
            </label>
          </div>
          <Switch isSelected={!bed.on} onChange={(v) => setBed({ ...bed, on: !v })} size="sm">
            <Switch.Content><Switch.Control><Switch.Thumb /></Switch.Control><Label className="text-sm">Skip, I don't want a set bedtime</Label></Switch.Content>
          </Switch>
        </div>
      ) : null,
      ok: true,
    },
    {
      title: "Ready",
      sub: "Here's what will be set up. Nothing you've already logged changes.",
      body: (
        <div className="flex flex-col gap-4">
          <ul className="flex flex-col gap-1.5 text-sm">
            {chosen.map((p) => (
              <li key={p.name} className="flex items-center gap-2">
                <Dot slot={p.slot ?? null} />
                <strong>{p.name}</strong>
                <span className="text-muted">
                  {p.mode === "more" && `at least ${fmtDuration((p.minutes ?? 0) * 60)} a week`}
                  {p.mode === "less" && `at most ${fmtDuration((p.minutes ?? 0) * 60)} a day`}
                  {p.mode === "cut" && "cut it out"}
                  {p.mode === "track" && (sleep === p && bed.on ? "" : "just track")}
                  {sleep === p && bed.on && `bedtime ${fmtClockMinutes(toMinutes(bed.start))}–${fmtClockMinutes(toMinutes(bed.end))}`}
                  {p.id == null && " · new"}
                </span>
              </li>
            ))}
          </ul>
          <Switch isSelected={plan} onChange={setPlan} size="sm">
            <Switch.Content><Switch.Control><Switch.Thumb /></Switch.Control>
              <Label className="text-sm">Make a weekly plan from these goals (you can edit it after)</Label>
            </Switch.Content>
          </Switch>
        </div>
      ),
      ok: true,
    },
  ];
  const s = steps[step];

  return (
    <Modal.Backdrop isOpen onOpenChange={(o) => !o && onClose()}>
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog>
          <Modal.Header className="flex flex-col items-start gap-1">
            <span className="text-xs font-medium text-muted">Step {step + 1} of {steps.length}</span>
            <Modal.Heading className="text-xl">{s.title}</Modal.Heading>
            <p className="text-sm text-muted">{s.sub}</p>
          </Modal.Header>
          <Modal.Body>{s.body}</Modal.Body>
          <Modal.Footer className="flex justify-between">
            <Button variant="ghost" onPress={step ? () => setStep(step - 1) : onClose}>{step ? "Back" : "Skip for now"}</Button>
            {step < steps.length - 1
              ? <Button isDisabled={!s.ok} onPress={() => setStep(step + 1)}>Continue</Button>
              : <Button isPending={busy} onPress={finish}>Finish</Button>}
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

