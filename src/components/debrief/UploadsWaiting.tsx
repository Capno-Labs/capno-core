'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { useAuthStore } from '@/lib/cloud/authStore';
import { account, claim, notMine, unqueue, type OutboxOp } from '@/lib/cloud/outbox';
import '@/lib/cloud/scenarioCloud'; // registers the case push handler
import { sessionOf } from '@/lib/cloud/sessionCloud';
import { getScenario } from '@/lib/scenarios';

const isHere = (op: OutboxOp) => Boolean(op.kind === 'scenario' ? getScenario(op.id) : sessionOf(op));

function nameOf(op: OutboxOp): string {
  if (op.kind === 'scenario') return `Case: ${getScenario(op.id)?.title ?? `${op.id}, no longer on this device`}`;
  const session = sessionOf(op);
  if (!session) return `Session ${op.id}, no longer on this device`;
  const learners = session.learnerNames?.join(', ');
  return [session.scenario.title, learners, `session ${session.sessionId}`, new Date(session.endedAtIso).toLocaleString()]
    .filter(Boolean)
    .join(' · ');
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

  const read = useCallback(() => setWaiting(account() ? notMine() : null), []);
  useEffect(() => {
    read();
    window.addEventListener('storage', read);
    return () => window.removeEventListener('storage', read);
  }, [read, user, role]);

  if (!waiting || (waiting.others === 0 && waiting.unowned.length === 0)) return null;
  const { others, unowned } = waiting;
  return (
    <Callout tone="info" title={unowned.length > 0 ? 'Whose uploads are these?' : 'Uploads of another account'}>
      {unowned.length > 0 && (
        <>
          <p>
            They have waited since before an update, and this device does not know which account made them. Upload only
            your own: they go to your institution under {user?.email}.
          </p>
          <ul className="mt-2 space-y-2">
            {unowned.map((op) => {
              // What the button says is what it does, whatever has come here since.
              const here = isHere(op);
              return (
              <li key={`${op.kind} ${op.rowId ?? op.id}`} className="flex flex-wrap items-center justify-between gap-2">
                <span>{nameOf(op)}</span>
                <Button
                  size="sm"
                  aria-label={`${here ? 'Upload as mine' : 'Remove'}: ${nameOf(op)}`}
                  onClick={() => {
                    if (here) claim(op);
                    else unqueue(op.kind, op.rowId ?? op.id);
                    read();
                  }}
                >
                  {here ? 'Upload as mine' : 'Remove'}
                </Button>
              </li>
              );
            })}
          </ul>
        </>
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
