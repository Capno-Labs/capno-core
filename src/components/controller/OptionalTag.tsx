/** On an event that is fired only when the instructor chooses it. */
export function OptionalTag() {
  return (
    <span
      data-optional
      className="shrink-0 rounded-ctl px-1 py-0.5 text-[10px] font-semibold text-muted ring-1 ring-line"
      title="Fire and N pass this one over: it fires only when you choose it"
    >
      Optional
    </span>
  );
}
