/**
 * A signal that aborts after `ms`. AbortSignal.any holds its sources weakly, so an AbortSignal.timeout that only it
 * refers to can be collected and never fire; this one's timer holds it. The timer doesn't keep the process alive.
 */
export function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new DOMException("The time is up.", "TimeoutError")), ms).unref();
  return controller.signal;
}
