const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** Signals for the person's Ctrl+C: the first stops, a second one hurries the stopping. */
export interface Stops {
  stop: AbortSignal;
  hurry: AbortSignal;
  /** What Ctrl+C does, for an input that catches it before the process does. */
  interrupt: () => void;
  /** Stops listening. */
  dispose: () => void;
}

export function listenForStops(): Stops {
  const stop = new AbortController();
  const hurry = new AbortController();
  const interrupt = () => {
    if (stop.signal.aborted) hurry.abort();
    else stop.abort(new Error("Stopped."));
  };
  for (const signal of STOP_SIGNALS) process.on(signal, interrupt);
  return {
    stop: stop.signal,
    hurry: hurry.signal,
    interrupt,
    dispose: () => {
      for (const signal of STOP_SIGNALS) process.off(signal, interrupt);
    },
  };
}
