import { useEffect, useState } from "react";
import { Alert, Button, Card, Input, InputGroup, ListBox, Popover, Select, TextField, toast } from "@heroui/react";
import { Archive, ArchiveRestore, Check, Flag, Plus, Trash2, Wand2 } from "lucide-react";
import { api, type Category, type Slot } from "../api";
import { DurationInput, EmptyNote, PageHeader, Panel, slotColor, useApp } from "../shared";
import { nextSlot } from "./Today";
import { WindowsPanel } from "./Windows";

const SLOTS: Slot[] = [1, 2, 3, 4, 5, 6, 7, 8];
type LimitMode = "never" | "limit" | "always";

export default function Settings() {
  const { categories, act, openSetup } = useApp();
  const [name, setName] = useState("");

  const add = async () => {
    const n = name.trim();
    if (!n) return;
    if (await act(() => api.createCategory({ name: n, colorSlot: nextSlot(categories), weeklyTargetMinutes: null, dailyLimitMinutes: null }))) {
      setName("");
      toast.success(`Added “${n}”`);
    }
  };

  const active = categories.filter((c) => !c.archived);
  const archived = categories.filter((c) => c.archived);

  return (
    <>
      <PageHeader title="Settings" subtitle="Your activities, goals and set times" />
      <Panel title={<span className="inline-flex items-center gap-2"><Wand2 size={16} className="text-accent" />Guided setup</span>}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">Answer a few questions to set your activities, goals and bedtime, and build a weekly plan. Nothing you've logged is changed.</p>
          <Button variant="secondary" onPress={openSetup}>Run setup</Button>
        </div>
      </Panel>
      <Card>
        <Card.Content>
          <TextField aria-label="New activity" value={name} onChange={setName} fullWidth>
            <InputGroup fullWidth>
              <InputGroup.Prefix className="pl-1 text-muted"><Plus size={16} /></InputGroup.Prefix>
              <InputGroup.Input placeholder="Add an activity, e.g. Reading" onKeyDown={(e) => e.key === "Enter" && add()} />
              <InputGroup.Suffix className="pr-1"><Button size="sm" isDisabled={!name.trim()} onPress={add}>Add</Button></InputGroup.Suffix>
            </InputGroup>
          </TextField>
        </Card.Content>
      </Card>

      {active.length > 8 && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{active.length} activities share 8 colors</Alert.Title>
            <Alert.Description>Charts group the smallest under “Other”. Archive the ones you rarely use to keep every color distinct.</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      <Panel title="Activities & goals" aside="Aim for at least some time a week (e.g. Study 20h), or mark time you want back: past a daily max (e.g. Gaming 1h), or always.">
        {active.length === 0 ? <EmptyNote>No activities yet. Add one above, or run the guided setup.</EmptyNote> : (
          <div className="flex flex-col divide-y divide-separator">
            <div className="grid grid-cols-[1fr_120px_150px_330px_80px] gap-4 pb-2 text-xs font-medium text-muted">
              <span>Activity</span><span>Color</span><span>Goal: at least</span><span className="inline-flex items-center gap-1"><Flag size={11} />Time you want back</span><span />
            </div>
            {active.map((c) => <Row key={c.id} c={c} />)}
          </div>
        )}
      </Panel>

      <WindowsPanel />

      {archived.length > 0 && (
        <Panel title="Archived" aside="Hidden when logging; past time still counts in Insights">
          <div className="flex flex-col divide-y divide-separator">{archived.map((c) => <Row key={c.id} c={c} />)}</div>
        </Panel>
      )}
    </>
  );
}

function Row({ c }: { c: Category }) {
  const { act } = useApp();
  const [name, setName] = useState(c.name);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => { setName(c.name); }, [c.name]);
  useEffect(() => { if (!confirming) return; const t = setTimeout(() => setConfirming(false), 3000); return () => clearTimeout(t); }, [confirming]);

  const mode: LimitMode = c.daily_limit_minutes == null ? "never" : c.daily_limit_minutes === 0 ? "always" : "limit";

  const save = (patch: Partial<{ name: string; colorSlot: number; weeklyTargetMinutes: number | null; dailyLimitMinutes: number | null; archived: boolean }>) =>
    act(() => api.updateCategory({
      id: c.id, name: c.name, colorSlot: c.color_slot, weeklyTargetMinutes: c.weekly_target_minutes,
      dailyLimitMinutes: c.daily_limit_minutes, archived: c.archived, ...patch,
    }));

  const setMode = (m: LimitMode) => {
    if (m === mode) return;
    save({ dailyLimitMinutes: m === "never" ? null : m === "always" ? 0 : 8 * 60 });
  };

  return (
    <div className={`grid grid-cols-[1fr_120px_150px_330px_80px] items-center gap-4 py-3 ${c.archived ? "opacity-70" : ""}`}>
      <TextField aria-label="Name" value={name} onChange={setName}>
        <Input onBlur={() => name.trim() && name.trim() !== c.name && save({ name: name.trim() })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
      </TextField>

      <Popover>
        <Popover.Trigger>
          <button type="button" aria-label={`Color for ${c.name}`} className="flex w-fit items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-default/50">
            <span className="size-5 rounded-md" style={{ background: slotColor(c.color_slot) }} />
            <span className="text-muted">Change</span>
          </button>
        </Popover.Trigger>
        <Popover.Content>
          <Popover.Dialog>
            <div role="radiogroup" aria-label={`Color for ${c.name}`} className="grid grid-cols-4 gap-2 p-1">
              {SLOTS.map((s) => {
                const on = c.color_slot === s;
                return (
                  <button key={s} role="radio" aria-checked={on} aria-label={`Color ${s}`} onClick={() => !on && save({ colorSlot: s })}
                    className={`grid size-8 place-items-center rounded-lg text-white ${on ? "ring-2 ring-foreground ring-offset-2 ring-offset-overlay" : ""}`}
                    style={{ background: slotColor(s) }}>
                    {on && <Check size={15} strokeWidth={3} />}
                  </button>
                );
              })}
            </div>
          </Popover.Dialog>
        </Popover.Content>
      </Popover>

      <DurationInput label={`Weekly goal for ${c.name}`} unit="/ week" minutes={c.weekly_target_minutes}
        onCommit={(m) => save({ weeklyTargetMinutes: m })} />

      <div className="flex items-center gap-2">
        <Select aria-label="When is this time you want back?" value={mode} onChange={(k) => k && setMode(k as LimitMode)} className="w-44">
          <Select.Trigger><Select.Value /><Select.Indicator /></Select.Trigger>
          <Select.Popover>
            <ListBox>
              <ListBox.Item id="never" textValue="Never">Never<ListBox.ItemIndicator /></ListBox.Item>
              <ListBox.Item id="limit" textValue="Past a daily max">Past a daily max<ListBox.ItemIndicator /></ListBox.Item>
              <ListBox.Item id="always" textValue="Always">Always<ListBox.ItemIndicator /></ListBox.Item>
            </ListBox>
          </Select.Popover>
        </Select>
        {mode === "limit" && (
          <DurationInput label={`Daily max for ${c.name}`} unit="/ day" minutes={c.daily_limit_minutes} allowEmpty={false}
            onCommit={(m) => m && save({ dailyLimitMinutes: m })} className="w-36" />
        )}
      </div>

      <div className="flex justify-end gap-1">
        <Button isIconOnly size="sm" variant="ghost" aria-label={c.archived ? "Restore" : "Archive"} onPress={() => save({ archived: !c.archived })}>
          {c.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
        </Button>
        {confirming ? (
          <Button size="sm" variant="danger" onPress={async () => { if (await act(async () => { await api.deleteCategory(c.id); return true; })) toast(`Deleted “${c.name}”. Its entries now have no activity.`); }}>Delete?</Button>
        ) : (
          <Button isIconOnly size="sm" variant="ghost" aria-label="Delete" className="text-danger" onPress={() => setConfirming(true)}><Trash2 size={15} /></Button>
        )}
      </div>
    </div>
  );
}
