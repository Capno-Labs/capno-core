import { parsePack, type Pack, type PatientKind } from '../session';
import { caseLayoutSchema, lintLayout, type CaseLayout, type RawCase } from './layout';

export interface LoadedCase {
  pack: Pack;
  layout: CaseLayout;
}

/**
 * Parse a case and check its layout against its pack. Everything a session
 * runs goes through here: a case with a problem does not load. `patients`
 * are the kinds of patient the host runs besides the scripted one, which is
 * always available.
 */
export function loadCase(
  raw: RawCase,
  patients: readonly PatientKind[] = [],
): { ok: true; loaded: LoadedCase } | { ok: false; errors: string[] } {
  const parsed = parsePack(raw.pack, patients);
  if (!parsed.ok) return { ok: false, errors: parsed.errors };
  const layout = caseLayoutSchema.safeParse(raw.layout);
  if (!layout.success) {
    return { ok: false, errors: layout.error.issues.map((i) => `layout.${i.path.join('.')}: ${i.message}`) };
  }
  const problems = lintLayout(parsed.pack, layout.data);
  if (problems.length > 0) return { ok: false, errors: problems };
  return { ok: true, loaded: { pack: parsed.pack, layout: layout.data } };
}
