'use client';

import { useState } from 'react';
import {
  fieldsWith,
  broughtIn,
  libraryMedication,
  medicationFrom,
  missingOf,
  MOST_SOURCE,
  namedInRules,
  newMedicationId,
  newShelfId,
  ownMedications,
  roomForShelf,
  shelvesFor,
  unitsFor,
  withMedication,
  withoutMedication,
  withSource,
  type CaseFile,
  type Draft,
  type MedicationFields,
  type MedicationKind,
  type OwnMedication,
  TRAY_LIMITS,
} from '@/lib/rules/case';
import { SectionCard } from './sections/SectionHead';

/** The longest a drug's name can be (the format's `words`). */
const MOST_WORDS = 400;

const KIND_WORDS: Record<MedicationKind, string> = {
  syringe: 'Drawn up in a syringe',
  bag: 'Hung in a bag',
  counted: 'Counted one at a time',
};

/** The shelf select's value for a shelf not made yet: no shelf's id is empty or has a space. */
const NEW_SHELF = ' new';

const BLANK: MedicationFields = { label: '', kind: 'syringe', unit: '', perMl: '', step: '', color: '#ffffff', source: '' };

/**
 * The learner-station form's card for a drug or fluid of the author's own:
 * the ones this case writes itself, each with where its amounts come from,
 * and a form to add one.
 *
 * The form ships empty: no name, strength, amount or source is written
 * here, in a placeholder or anywhere else. A source is asked for and not
 * insisted on: a drug with none is kept, and says so here and on the
 * checklist until one is written. Every edit is one of the functions in
 * `src/lib/rules/case/medications.ts`, made to `draft` and handed to
 * `onChange`. `file` is the case whole when it can be read: a new drug is
 * named against it, and its shelves are where one can be put.
 */
export function OwnDrugsCard({
  draft,
  file,
  library,
  onChange,
}: {
  draft: Draft;
  file: CaseFile | undefined;
  /** The host's whole library: a new drug takes no name anything in it has. */
  library: Record<string, unknown>;
  onChange: (draft: Draft) => void;
}) {
  const mine = ownMedications(draft);
  const [fields, setFields] = useState<MedicationFields>(BLANK);
  const [shelf, setShelf] = useState('');
  // A change of unit or of kind empties the numbers typed for the old one (`fieldsWith`).
  /** Numbers the last change emptied: said until one is typed again. */
  const [cleared, setCleared] = useState(false);
  const set = (change: Partial<MedicationFields>) => {
    const next = fieldsWith(fields, change);
    const emptied = (fields.perMl !== '' && next.perMl === '') || (fields.step !== '' && next.step === '');
    if (emptied && change.perMl === undefined && change.step === undefined) setCleared(true);
    else if (change.perMl !== undefined || change.step !== undefined) setCleared(false);
    setFields(next);
  };
  const missing = missingOf(fields);
  const units = unitsFor(fields.kind);
  // Only the case's own shelves: one the library brings is not written out again here (`shelvesFor`).
  const shelves = shelvesFor(draft, library);
  const canMake = roomForShelf(file);
  const [shelfName, setShelfName] = useState('');
  // A shelf picked and since gone from the case is not one to put a drug on.
  const onShelf = shelf === NEW_SHELF ? (canMake ? NEW_SHELF : '') : shelves.some((s) => s.id === shelf && !s.full) ? shelf : '';
  const shelfNamed = onShelf !== NEW_SHELF || shelfName.trim() !== '';

  const add = () => {
    if (!file) return;
    const id = newMedicationId(fields.label, draft, file, library);
    const medication = id === null ? null : medicationFrom(id, fields);
    if (id === null || medication === null) return;
    const made = onShelf === NEW_SHELF ? newShelfId(shelfName, draft, file, library) : null;
    const on = onShelf === '' ? undefined : onShelf === NEW_SHELF ? (made === null ? undefined : { id: made, label: shelfName }) : { id: onShelf };
    const next = withMedication(draft, file, id, medication, on);
    // Refused (the shelf took as much as it holds meanwhile): nothing is written and what was typed stays.
    if (next === draft) return;
    onChange(next);
    setFields(BLANK);
    setCleared(false);
    setShelf('');
    setShelfName('');
  };

  return (
    <SectionCard
      title="A drug or fluid of your own"
      hint="For something the library does not have. Write where its amounts come from, so that whoever runs or reviews the case can check them. You can save without a source; the case says so until one is written. Learners set its amount with − and +."
    >
      {mine.length === 0 ? (
        <p className="text-sm text-ink-2" data-testid="no-own-drugs">
          This case has no drug or fluid of its own.
        </p>
      ) : (
        <ul className="space-y-2" data-testid="own-drugs">
          {mine.map((m) => (
            <OwnDrug
              key={m.id}
              drug={m}
              named={namedInRules(draft, m.id, file)}
              returns={broughtIn(draft, m.id, library)}
              onSource={(to) => onChange(withSource(draft, m.id, to))}
              inPlaceOf={libraryMedication(m.id, library)}
              onRemove={() => onChange(withoutMedication(draft, file, m.id, library))}
            />
          ))}
        </ul>
      )}

      <form
        className="space-y-2 rounded-ctl bg-panel-2 p-3"
        data-testid="add-own-drug"
        onSubmit={(e) => {
          e.preventDefault();
          if (missing.length === 0 && shelfNamed) add();
        }}
      >
        <p className="label">Add one</p>
        <label className="block text-xs text-ink-2">
          Its name, as the tile and the log read
          <input className="input mt-1" data-field="label" value={fields.label} maxLength={MOST_WORDS} onChange={(e) => set({ label: e.target.value })} />
        </label>
        <div className="flex flex-wrap gap-2">
          <label className="block text-xs text-ink-2">
            How it is held
            <select
              className="input mt-1 w-auto"
              data-field="kind"
              value={fields.kind}
              onChange={(e) => set({ kind: e.target.value as MedicationKind })}
            >
              {(Object.keys(KIND_WORDS) as MedicationKind[]).map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_WORDS[kind]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-ink-2">
            Given in
            <select className="input mt-1 w-auto" data-field="unit" value={fields.unit} onChange={(e) => set({ unit: e.target.value })}>
              <option value="">Unit…</option>
              {units.map((unit) => (
                <option key={unit} value={unit}>
                  {unit}
                </option>
              ))}
            </select>
          </label>
          {fields.kind === 'syringe' && (
            <label className="block text-xs text-ink-2">
              One mL holds
              <input className="input mt-1 w-28" data-field="perMl" inputMode="decimal" value={fields.perMl} onChange={(e) => set({ perMl: e.target.value })} />
            </label>
          )}
          <label className="block text-xs text-ink-2">
            {fields.kind === 'counted' ? 'One holds' : 'One press of − or + changes it by'}
            <input className="input mt-1 w-28" data-field="step" inputMode="decimal" value={fields.step} onChange={(e) => set({ step: e.target.value })} />
          </label>
          {fields.kind === 'syringe' && (
            <label className="block text-xs text-ink-2">
              Label colour
              <input type="color" className="mt-1 block h-9 w-14" data-field="color" value={fields.color} onChange={(e) => set({ color: e.target.value })} />
            </label>
          )}
          {(shelves.length > 0 || canMake) && (
            <label className="block text-xs text-ink-2">
              Shelf
              <select className="input mt-1 w-auto" data-field="shelf" value={onShelf} onChange={(e) => setShelf(e.target.value)}>
                <option value="">No shelf</option>
                {shelves.map((s) => (
                  <option key={s.id} value={s.id} disabled={s.full}>
                    {s.full ? `${s.label} (full)` : s.label}
                  </option>
                ))}
                {canMake && <option value={NEW_SHELF}>A new shelf…</option>}
              </select>
            </label>
          )}
          {onShelf === NEW_SHELF && (
            <label className="block text-xs text-ink-2">
              The new shelf’s name
              <input className="input mt-1 w-44" data-field="shelf-name" value={shelfName} maxLength={TRAY_LIMITS.label} onChange={(e) => setShelfName(e.target.value)} />
            </label>
          )}
        </div>
        <label className="block text-xs text-ink-2">
          Source: where its strength and amounts come from
          <textarea
            className="input mt-1 min-h-[3.5rem]"
            data-field="source"
            value={fields.source}
            maxLength={MOST_SOURCE}
            onChange={(e) => set({ source: e.target.value })}
          />
        </label>
        {fields.label.trim() !== '' && fields.source.trim() === '' && (
          <p className="text-xs text-warn" data-testid="add-own-drug-unsourced">
            No source yet. You can add it and save without one; the case says so until a source is written.
          </p>
        )}
        {(file?.shelves.length ?? 0) > 0 && onShelf === '' && (
          <p className="text-xs text-ink-2" data-testid="add-own-drug-no-shelf">
            With no shelf it is on the tray’s last tab, “Other”. A shelf of this case’s own can be picked or made here; to add
            to a shelf the library brings, write that shelf in the case file.
          </p>
        )}
        <button type="submit" className="btn-secondary btn-sm" disabled={!file || missing.length > 0 || !shelfNamed}>
          Add to this case
        </button>
        {cleared && (
          <p className="text-xs text-ink-2" role="status" data-testid="add-own-drug-cleared">
            The numbers were emptied because the unit or how it is held changed. Type them again for the new one.
          </p>
        )}
        {file && missing.length > 0 && fields.label.trim() !== '' && (
          <p className="text-xs text-ink-2" data-testid="add-own-drug-missing">
            Still needed: {missing.join(', ')}.
          </p>
        )}
        {!file && (
          <p className="text-xs text-warn" role="status" data-testid="add-own-drug-waits">
            This case cannot be read whole yet, so a new drug cannot be added. Put right what “Do they run” says; what you have
            typed here is kept.
          </p>
        )}
      </form>
    </SectionCard>
  );
}

/** One of the case's own drugs: its name, its source, and a way out. */
function OwnDrug({
  drug,
  named,
  returns,
  inPlaceOf,
  onSource,
  onRemove,
}: {
  drug: OwnMedication;
  named: boolean;
  /** Whether a library drug of the same id stands in its place once it is removed. */
  returns: boolean;
  /** The library's name for the medication this one is written in place of, if it is. */
  inPlaceOf: string | undefined;
  onSource: (to: string) => void;
  onRemove: () => void;
}) {
  const name = drug.label.trim() === '' ? drug.id : drug.label;
  return (
    <li className="space-y-2 rounded-ctl bg-panel-2 p-3" data-own-drug={drug.id} data-sourced={drug.sourced}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">{name}</p>
          <p className="text-xs text-ink-2">
            {drug.kind ? KIND_WORDS[drug.kind] : 'Written in the case file'}
            {drug.unit !== '' && `, given in ${drug.unit}`}
          </p>
        </div>
        <button type="button" className="btn-ghost btn-sm" onClick={onRemove} aria-label={`Remove from this case: ${name}`}>
          Remove
        </button>
      </div>
      <label className="block text-xs text-ink-2">
        Source: where its strength and amounts come from
        <textarea
          className="input mt-1 min-h-[3.5rem]"
          data-field="source"
          value={drug.source}
          maxLength={MOST_SOURCE}
          onChange={(e) => onSource(e.target.value)}
        />
      </label>
      {!drug.sourced && (
        <p className="text-xs text-warn" role="status" data-unsourced>
          No source yet. You can save without one; write where these amounts come from before learners use it.
        </p>
      )}
      {inPlaceOf !== undefined && (
        <p className="text-xs text-warn" data-in-place-of>
          This is written in place of the library’s “{inPlaceOf}”. Where the case uses that library item, removing this one
          brings the library’s back, on the shelf it was on.
        </p>
      )}
      {named && (
        <p className="text-xs text-ink-2" data-named-in-rules={returns ? 'returns' : 'stops'}>
          {returns
            ? 'Something in this case waits for this to be given. Removing it puts the library’s in its place: look at the rules that wait for it afterwards, because the library’s may not be what they were written for.'
            : 'Something in this case waits for this to be given. Removing it stops the rules running until that is changed.'}
        </p>
      )}
    </li>
  );
}
