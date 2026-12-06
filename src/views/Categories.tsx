import { useEffect, useState } from "react";
import { Alert, Button, Card, Input, InputGroup, NumberField, TextField, toast } from "@heroui/react";
import { Archive, ArchiveRestore, Check, Plus, Trash2 } from "lucide-react";
import { api, type Category, type Slot } from "../api";
import { EmptyNote, PageHeader, Panel, slotColor, useApp } from "../shared";
import { nextSlot } from "./Track";

const SLOTS: Slot[] = [1, 2, 3, 4, 5, 6, 7, 8];

export default function Categories() {
  const { categories, act } = useApp();
  const [name, setName] = useState("");

  const add = async () => {
    const n = name.trim();
    if (!n) return;
    if (await act(() => api.createCategory({ name: n, colorSlot: nextSlot(categories), weeklyTargetMinutes: null }))) {
      setName("");
      toast.success(`Added “${n}”`);
    }
  };

  const active = categories.filter((c) => !c.archived);
  const archived = categories.filter((c) => c.archived);

  return (
    <>
      <PageHeader title="Categories" subtitle="Colors, weekly targets and archiving" />
      <Card>
        <Card.Content>
          <TextField aria-label="New category" value={name} onChange={setName} fullWidth>
            <InputGroup fullWidth>
              <InputGroup.Prefix className="pl-1 text-muted"><Plus size={16} /></InputGroup.Prefix>
              <InputGroup.Input placeholder="New category name" onKeyDown={(e) => e.key === "Enter" && add()} />
              <InputGroup.Suffix className="pr-1"><Button size="sm" isDisabled={!name.trim()} onPress={add}>Add</Button></InputGroup.Suffix>
            </InputGroup>
          </TextField>
        </Card.Content>
      </Card>

      {active.length > 8 && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{active.length} active categories share 8 colors</Alert.Title>
            <Alert.Description>Charts group the smallest under “Other”. Archive the ones you rarely use to keep every color distinct.</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      <Panel title="Active" aside="8 colors, chosen to stay distinguishable for color-blind readers. A weekly target turns on pace tracking and streaks.">
        {active.length === 0 ? <EmptyNote>No categories yet. Add one above, or type @name when logging.</EmptyNote> : (
          <div className="flex flex-col divide-y divide-separator">
            <div className="grid grid-cols-[1fr_232px_160px_96px] gap-4 pb-2 text-xs font-medium text-muted">
              <span>Name</span><span>Color</span><span>Weekly target (h)</span><span />
            </div>
            {active.map((c) => <Row key={c.id} c={c} />)}
          </div>
        )}
      </Panel>

      {archived.length > 0 && (
        <Panel title="Archived" aside="Hidden from quick entry; past time still counts in reports">
          <div className="flex flex-col divide-y divide-separator">{archived.map((c) => <Row key={c.id} c={c} />)}</div>
        </Panel>
      )}
    </>
  );
}

function Row({ c }: { c: Category }) {
  const { act } = useApp();
  const [name, setName] = useState(c.name);
  const [target, setTarget] = useState<number>(c.weekly_target_minutes ? c.weekly_target_minutes / 60 : NaN);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => { setName(c.name); }, [c.name]);
  useEffect(() => { if (!confirming) return; const t = setTimeout(() => setConfirming(false), 3000); return () => clearTimeout(t); }, [confirming]);

  const save = (patch: Partial<{ name: string; colorSlot: number; weeklyTargetMinutes: number | null; archived: boolean }>) =>
    act(() => api.updateCategory({
      id: c.id, name: c.name, colorSlot: c.color_slot, weeklyTargetMinutes: c.weekly_target_minutes, archived: c.archived, ...patch,
    }));

  const saveTarget = () => {
    const minutes = Number.isNaN(target) || target <= 0 ? null : Math.round(target * 60);
    if (minutes !== c.weekly_target_minutes) save({ weeklyTargetMinutes: minutes });
  };

  return (
    <div className={`grid grid-cols-[1fr_232px_160px_96px] items-center gap-4 py-3 ${c.archived ? "opacity-70" : ""}`}>
      <TextField aria-label="Name" value={name} onChange={setName}>
        <Input onBlur={() => name.trim() && name.trim() !== c.name && save({ name: name.trim() })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
      </TextField>

      <div role="radiogroup" aria-label={`Color for ${c.name}`} className="flex gap-1.5">
        {SLOTS.map((s) => {
          const on = c.color_slot === s;
          return (
            <button key={s} role="radio" aria-checked={on} aria-label={`Color ${s}`} onClick={() => !on && save({ colorSlot: s })}
              className={`grid size-6 place-items-center rounded-md text-white transition-transform hover:scale-110 ${on ? "ring-2 ring-foreground ring-offset-2 ring-offset-surface" : ""}`}
              style={{ background: slotColor(s) }}>
              {on && <Check size={13} strokeWidth={3} />}
            </button>
          );
        })}
      </div>

      <NumberField aria-label="Weekly target in hours" value={target} onChange={(v) => setTarget(v ?? NaN)} onBlur={saveTarget}
        minValue={0} step={0.5} formatOptions={{ maximumFractionDigits: 1 }}>
        <NumberField.Group>
          <NumberField.DecrementButton />
          <NumberField.Input placeholder="none" />
          <NumberField.IncrementButton />
        </NumberField.Group>
      </NumberField>

      <div className="flex justify-end gap-1">
        <Button isIconOnly size="sm" variant="ghost" aria-label={c.archived ? "Restore" : "Archive"} onPress={() => save({ archived: !c.archived })}>
          {c.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
        </Button>
        {confirming ? (
          <Button size="sm" variant="danger" onPress={async () => { if (await act(async () => { await api.deleteCategory(c.id); return true; })) toast(`Deleted “${c.name}”. Its entries are now uncategorized.`); }}>Delete?</Button>
        ) : (
          <Button isIconOnly size="sm" variant="ghost" aria-label="Delete" className="text-danger" onPress={() => setConfirming(true)}><Trash2 size={15} /></Button>
        )}
      </div>
    </div>
  );
}
