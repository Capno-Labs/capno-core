'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { useAuthStore } from '@/lib/cloud/authStore';
import { account, claim, notMine, unqueue, type OutboxOp } from '@/lib/cloud/outbox';
import { usePrograms } from '@/lib/cloud/programs';
import '@/lib/cloud/scenarioCloud'; // registers the case push handler
import { canOnlyCheck, sessionOf } from '@/lib/cloud/sessionCloud';
import type { ArchivedSession } from '@/lib/engine/types';
import { getScenario } from '@/lib/scenarios';
import { askedUpload, checkArchive } from './askedUpload';

const isHere = (op: OutboxOp) => Boolean(op.kind === 'scenario' ? getScenario(op.id) : sessionOf(op));

/** A session that can go nowhere now: all there is to learn is whether it had
 *  arrived. */
const onlyToCheck = (op: OutboxOp): ArchivedSession | undefined => {
  const session = op.kind === 'session' ? sessionOf(op) : undefined;
  return session && canOnlyCheck(session) ? session : undefined;
};

function nameOf(op: OutboxOp): string {
  if (op.kind === 'scenario') return `Case: ${getScenario(op.id)?.title ?? `${op.id}, no longer on this device`}`;
  const session = sessionOf(op);
  if (!session) return `Session ${op.id}, no longer on this device`;
  const learners = session.learnerNames?.join(', ');
  return [session.scenario.title, learners, `session ${session.sessionId}`, new Date(session.endedAtIso).toLocaleString()]
    .filter(Boolean)
    .join(' · ');
}

/** `found`: the archive was looked at, and has it under this account. */
export function Item({ op, as, found: known = false, onDone }: { op: OutboxOp; as: string | null; found?: boolean; onDone: () => void }) {
  const [found, setFound] = useState(known);
  // What the button says is what it does, whatever has come here since.
  const session = op.kind === 'session' ? sessionOf(op) : undefined;
  const here = isHere(op);
  const checks = onlyToCheck(op);
  const does = !here ? 'Remove' : checks ? 'Check the archive' : 'Upload as mine';
  const send = () => {
    claim(op);
    onDone();
  };
  const asked = (of: ArchivedSession, replace = false) => void askedUpload(of, as, () => claim(op), { replace }).then(onDone);
  return (
    <li className="flex flex-wrap items-center justify-between gap-2">
      <span>{nameOf(op)}</span>
      <span className="flex flex-wrap gap-2">
        <Button
          size="sm"
          aria-label={`${does}: ${nameOf(op)}`}
          onClick={() => {
            if (checks) void checkArchive(checks, as).then((answer) => setFound(answer === 'found'));
            else if (here && session) asked(session);
            else if (here) send();
            else {
              unqueue(op.kind, op.rowId ?? op.id);
              onDone();
            }
          }}
        >
          {does}
        </Button>
        {checks && found && (
          <Button
            size="sm"
            variant="secondary"
            aria-label={`Replace archived copy: ${nameOf(op)}`}
            onClick={() => asked(checks, true)}
          >
            Replace archived copy…
          </Button>
        )}
      </span>
    </li>
  );
}

function Items({ ops, onDone }: { ops: OutboxOp[]; onDone: () => void }) {
  // Asked for the account it was shown to, and no other.
  const as = account();
  return (
    <ul className="mt-2 space-y-2">
      {ops.map((op) => (
        <Item key={`${as} ${op.kind} ${op.rowId ?? op.id}`} op={op} as={as} onDone={onDone} />
      ))}
    </ul>
  );
}

/** What is known to wait, as it is said. */
export function WaitingUploads({ others, unowned, email, onDone }: ReturnType<typeof notMine> & { email?: string; onDone: () => void }) {
  if (others === 0 && unowned.length === 0) return null;
  const old = unowned.filter((op) => onlyToCheck(op));
  const asked = unowned.filter((op) => !old.includes(op));
  return (
    <Callout
      tone="info"
      title={asked.length > 0 ? 'Whose uploads are these?' : old.length > 0 ? 'Not confirmed: uploads from before an update' : 'Uploads of another account'}
    >
      {asked.length > 0 && (
        <>
          <p>
            They have waited since before an update, and this device does not know which account made them. Upload only
            your own: they go to your institution under {email}.
          </p>
          <Items ops={asked} onDone={onDone} />
        </>
      )}
      {old.length > 0 && (
        <div className={asked.length > 0 ? 'mt-3' : undefined}>
          <p>
            This device does not know which account ran {old.length === 1 ? 'this session' : 'these sessions'}, or for which
            program, so {old.length === 1 ? 'it' : 'they'} cannot be uploaded now. The debrief is on this device, and Export
            JSON there makes a copy. An upload may have arrived before the update. Checking the archive only looks: it changes nothing.
          </p>
          <Items ops={old} onDone={onDone} />
        </div>
      )}
      {others > 0 && (
        <p className={unowned.length > 0 ? 'mt-2' : undefined}>
          {others === 1 ? '1 change waits' : `${others} changes wait`} for the account that made{' '}
          {others === 1 ? 'it' : 'them'}. {others === 1 ? 'It uploads' : 'They upload'} when that account signs in on this
          device.
        </p>
      )}
    </Callout>
  );
}

/**
 * What waits to be uploaded and does not go under the account signed in: the
 * work of others who use this device, and what an older version queued without
 * a word on whose it is. That is asked, never taken for granted.
 */
export function UploadsWaiting() {
  const [waiting, setWaiting] = useState<ReturnType<typeof notMine> | null>(null);
  const user = useAuthStore((s) => s.user);
  const role = useAuthStore((s) => s.profile?.role);
  usePrograms(); // whether an old session can still go anywhere

  const read = useCallback(() => setWaiting(account() ? notMine() : null), []);
  useEffect(() => {
    read();
    window.addEventListener('storage', read);
    return () => window.removeEventListener('storage', read);
  }, [read, user, role]);

  return waiting && <WaitingUploads {...waiting} email={user?.email} onDone={read} />;
}
