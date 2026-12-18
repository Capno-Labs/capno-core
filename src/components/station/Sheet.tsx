'use client';

import { useEffect, type ReactNode } from 'react';

/**
 * A sheet over the right of a learner station's screen, with its title
 * and a Close button. A tap beside it, Close or Escape puts it away.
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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-poster-ink/70" onClick={onClose}>
      <section
        className="flex h-full w-full max-w-md flex-col gap-3 overflow-y-auto bg-panel p-4 shadow-pop ring-1 ring-line"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold tracking-tight text-ink">{title}</h2>
          <button type="button" className="btn-ghost min-h-11 px-4" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
