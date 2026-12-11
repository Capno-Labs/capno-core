'use client';

import { assessmentSchema } from '../engine/schema';
import type { Assessment } from '../engine/types';
import { uniquifyId } from '../scenarios/collections';
import { asInstrument } from './edit';

/**
 * Rating scales saved on this device to start other cases from ("My
 * scales"). A saved scale is copied into a case, never linked to it: the
 * case stays whole by itself, and changing the saved scale later changes no
 * case. Like the event library, this module is the only localStorage
 * toucher for it; a hosted layer can keep an institution's scales by
 * swapping this edge.
 */

const KEY = 'capno:instruments:v1';
const MAX_INSTRUMENTS = 100;

export interface SavedInstrument {
  id: string;
  name: string;
  savedAtIso: string;
  assessment: Assessment;
}

function readAll(): SavedInstrument[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as SavedInstrument[]) : [];
    // What is stored is read back as untrusted: a scale that no longer
    // parses is left out rather than handed to the editor.
    return list.filter((entry) => assessmentSchema.safeParse(entry?.assessment).success);
  } catch {
    return [];
  }
}

function writeAll(entries: SavedInstrument[]): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

export function listInstruments(): SavedInstrument[] {
  return readAll();
}

export type SaveInstrumentResult = { ok: true; replaced: boolean } | { ok: false; error: string };

/** Save a case's scale under `name`. A scale already saved under that name
 *  is replaced. What ties rows to the case is left out (asInstrument). */
export function saveInstrument(name: string, assessment: Assessment): SaveInstrumentResult {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: 'Give the scale a name to save it under.' };
  const entries = readAll();
  const existing = entries.findIndex((e) => e.name.toLowerCase() === trimmed.toLowerCase());
  if (existing === -1 && entries.length >= MAX_INSTRUMENTS) {
    return { ok: false, error: `My scales holds ${MAX_INSTRUMENTS} at most. Remove one first.` };
  }
  const entry: SavedInstrument = {
    id: existing === -1 ? uniquifyId('scale', new Set(entries.map((e) => e.id))) : entries[existing].id,
    name: trimmed,
    savedAtIso: new Date().toISOString(),
    assessment: asInstrument(assessment),
  };
  const next = existing === -1 ? [...entries, entry] : entries.map((e, i) => (i === existing ? entry : e));
  if (!writeAll(next)) return { ok: false, error: 'Device storage is full: the scale was not saved.' };
  return { ok: true, replaced: existing !== -1 };
}

export function removeInstrument(id: string): void {
  writeAll(readAll().filter((e) => e.id !== id));
}
