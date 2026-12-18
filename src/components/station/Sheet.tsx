'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** What the Tab key stops at inside a sheet. */
const STOPS = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * A sheet over the right of a learner station's screen, with its title
 * and a Close button. A tap beside it, Close or Escape puts it away.
 *
 * While it is open it has the keyboard: it opens with Close in focus, Tab
 * goes round what is in the sheet and does not leave it for the screen
 * behind, and when it goes the keyboard is back where it was (the button
 * that opened it), not nowhere.
 */
export function Sheet({
  title,
  testId,
  onClose,
  children,
}: {
  title: string;
  testId: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const sheet = useRef<HTMLElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  // Read before Close is given the focus, which is why Close does not take
  // it by `autoFocus`: that happens before an effect can look.
  useEffect(() => {
    const opener = document.activeElement;
    close.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab' || !sheet.current) return;
      const stops = Array.from(sheet.current.querySelectorAll<HTMLElement>(STOPS));
      if (stops.length === 0) return;
      const from = document.activeElement;
      const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
      if (from === edge || !sheet.current.contains(from)) {
        e.preventDefault();
        (e.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-poster-ink/70" onClick={onClose}>
      <section
        ref={sheet}
        className="flex h-full w-full max-w-md flex-col gap-3 overflow-y-auto bg-panel p-4 shadow-pop ring-1 ring-line"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold tracking-tight text-ink">{title}</h2>
          <button ref={close} type="button" className="btn-ghost min-h-11 px-4" onClick={onClose}>
            Close
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
