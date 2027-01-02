'use client';

import { useEffect, useRef, useState } from 'react';
import type { Device, DeviceStatus } from '@/lib/station/tablet';

/**
 * What can be put on the patient and taken off again (a face mask, an oral
 * airway, a tracheal tube), drawn beside the flows.
 *
 * Each reads the state the controller last said it is in, and that only: a
 * press asks for a change, and until the controller answers, the device
 * says what was asked for beside what it still is. Putting one on is one
 * tap. Taking one off asks once more; "Keep" leaves it where it is. While a
 * request is out the device takes no other.
 *
 * A device is one row of a fixed height: its name on the first line, and
 * under it how it stands and the one thing that can be done with it. The
 * question takes the row's own place and no more, so nothing around it
 * moves: the name's line asks it in the device's own words ("Remove
 * tracheal tube?"), "Keep" stands exactly where the button that opened it
 * stood, and the answer that takes the device off is "Yes", to its left,
 * where the state was (read out as the device's own words for it). A second tap on the same spot can therefore
 * only keep the device, and for a moment after the question opens
 * (`SETTLE_MS`) neither answer takes a tap at all: a double tap leaves the
 * question open, to be answered on purpose.
 *
 * The question is about the device as it stood when it was asked (its
 * revision). Once the device has changed at all, by anyone, the question
 * is gone and does not come back, even if the device is on again: the one
 * there now is not the one that was asked about. The answer carries that
 * revision, and the model checks it again as it is given.
 *
 * For a keyboard or a screen reader: the question opens with the focus on
 * "Keep", the answer that changes nothing; Escape is "Keep"; and when the
 * question goes, however it goes, the focus is back on the device's own
 * button and not lost. Each device's state is read out when it changes.
 */
/** How long after a removal question opens its answers take no tap, ms:
 *  longer than the gap between the two taps of a double tap. */
const SETTLE_MS = 400;
/** What a device's button reads while a request of this station's is out:
 *  the button takes no press then, and says why. What was asked for is the
 *  newest line of the record, at the foot. */
const pending = (state: 'held' | 'waiting'): string => (state === 'held' ? 'Undo takes it back' : 'Sending…');
/** A device's one button: a finger tall, over half the row wide, its words
 *  on two lines at most. */
const ACT = 'h-11 w-[58%] max-w-[11rem] shrink-0 !rounded-ctl !px-1.5 !py-0.5 text-center !text-[13px] !leading-[1.15]';
const WORDS = 'line-clamp-2 [overflow-wrap:anywhere]';

export function Devices({
  devices,
  status,
  doubt,
  disabled,
  onAsk,
}: {
  devices: readonly Device[];
  status: (id: string) => DeviceStatus;
  /** Whether this station's last request for the device is one a reload
   *  could not confirm. The state shown stays the controller's: the row
   *  says only that the request is not known to have arrived. */
  doubt?: (id: string) => boolean;
  /** The case is not running, or the controller is out of reach. */
  disabled: boolean;
  onAsk: (device: Device, to: 'on' | 'off', shownRev?: number) => void;
}) {
  // The one device whose removal is being asked about, if any, and the
  // revision it stood at when the question was asked.
  const [removing, setRemoving] = useState<{ id: string; rev: number } | null>(null);
  // A question left open when the case holds does not come back by itself.
  useEffect(() => {
    if (disabled) setRemoving(null);
  }, [disabled]);
  // The device a question was last open on: when no question is shown any
  // more, its own button has the focus again, if the question had it.
  const group = useRef<HTMLDivElement | null>(null);
  const lastAsked = useRef<string | null>(null);
  const shown = removing !== null && devices.some((d) => d.id === removing.id && status(d.id).rev === removing.rev && status(d.id).on === true && !status(d.id).asked);
  useEffect(() => {
    if (shown) {
      lastAsked.current = removing?.id ?? null;
      return;
    }
    const id = lastAsked.current;
    lastAsked.current = null;
    const box = group.current;
    if (!id || !box) return;
    // Only when the focus went with the question: never taken from elsewhere.
    if (document.activeElement && document.activeElement !== document.body && !box.contains(document.activeElement)) return;
    box.querySelector<HTMLButtonElement>(`[data-device="${CSS.escape(id)}"] button:not(:disabled)`)?.focus();
  }, [shown, removing]);

  // When the question on show was opened: its answers wait out a double tap.
  const openedAt = useRef(0);
  const settled = () => performance.now() - openedAt.current >= SETTLE_MS;

  return (
    <div ref={group} className="flex flex-col gap-1.5" role="group" aria-label="Airway" data-testid="station-devices">
      <h3 className="label !mb-0">Airway</h3>
      {devices.map((device) => {
        const { on, rev, asked } = status(device.id);
        const known = on !== null;
        // A revision never comes round again: a question asked of an older
        // one can never be shown, or answered, once the device has changed.
        const asking = removing !== null && removing.id === device.id && removing.rev === rev && on === true && !asked;
        return (
          <div
            key={device.id}
            className={`flex h-16 shrink-0 flex-col justify-center rounded-ctl px-2 ring-1 ${on ? 'bg-brand-soft ring-brand-strong' : 'bg-panel-2 ring-line'}`}
            data-device={device.id}
            data-on={on === null ? 'unknown' : on ? 'on' : 'off'}
            data-asked={asked ? `${asked.to}:${asked.state}` : undefined}
            data-asking={asking ? '' : undefined}
          >
            <div className="truncate text-sm font-semibold leading-4 text-ink" data-device-name>
              {asking ? `${device.takeOff}?` : device.label}
            </div>
            {asking ? (
              <div
                className="flex h-11 items-stretch justify-between gap-2"
                role="group"
                aria-label={`${device.takeOff}?`}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return;
                  e.stopPropagation();
                  setRemoving(null);
                }}
              >
                <button
                  type="button"
                  className="btn h-11 min-w-0 flex-1 !rounded-ctl bg-red-soft !px-1.5 !py-0.5 !text-[13px] !leading-[1.15] text-red ring-1 ring-red hover:brightness-110"
                  disabled={disabled}
                  aria-label={device.takeOff}
                  data-device-confirm
                  onClick={() => {
                    if (!settled()) return;
                    const shown = removing.rev;
                    setRemoving(null);
                    onAsk(device, 'off', shown);
                  }}
                >
                  Yes
                </button>
                <button type="button" className={`btn-secondary ${ACT}`} autoFocus data-device-keep onClick={() => settled() && setRemoving(null)}>
                  Keep
                </button>
              </div>
            ) : (
              <div className="flex h-11 items-center justify-between gap-2">
                <div className={`min-w-0 text-xs leading-tight ${on ? 'font-semibold text-ink' : 'text-muted'}`} aria-live="polite" data-device-state>
                  <span aria-hidden className={`mr-1 inline-block h-2 w-2 rounded-full align-baseline ${on ? 'bg-brand-strong' : 'ring-1 ring-inset ring-muted'}`} />
                  {!known ? 'Waiting for the controller' : on ? device.on : device.off}
                  {doubt?.(device.id) && (
                    <span className="ml-1 font-semibold text-ink" title="Your last request was not confirmed: ask your instructor" data-device-doubt>
                      <span aria-hidden>?</span>
                      <span className="sr-only">. Your last request was not confirmed: ask your instructor</span>
                    </span>
                  )}
                </div>
                {on ? (
                  <button
                    type="button"
                    className={`btn-secondary ${ACT}`}
                    disabled={disabled || asked !== null || rev === null}
                    data-device-off
                    onClick={() => {
                      if (rev === null) return;
                      openedAt.current = performance.now();
                      setRemoving({ id: device.id, rev });
                    }}
                  >
                    <span className={WORDS} data-device-pending={asked ? '' : undefined}>
                      {asked ? pending(asked.state) : `${device.takeOff}…`}
                    </span>
                  </button>
                ) : (
                  <button type="button" className={`btn-secondary ${ACT}`} disabled={disabled || !known || asked !== null} data-device-on onClick={() => onAsk(device, 'on')}>
                    <span className={WORDS} data-device-pending={asked ? '' : undefined}>
                      {asked ? pending(asked.state) : device.putOn}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
