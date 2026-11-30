import type { RecordCommand, Reply } from "./record-command.js";

/** A command waiting for the recorder, and the way to answer whoever sent it. */
interface Letter {
  command: RecordCommand;
  answer(reply: Reply): void;
}

/** Hands commands from the person or agent to the recorder one at a time, and each answer back to its sender. */
export interface CommandChannel {
  /**
   * Sends a command and resolves with its answer; once the channel is closed, with the reason it closed. Aborting
   * `signal` before the recorder takes the command withdraws it, so a cancelled request is never done later.
   */
  send(command: RecordCommand, signal?: AbortSignal): Promise<Reply>;
  /** The next command; rejects when `signal` aborts first. */
  receive(signal: AbortSignal): Promise<Letter>;
  /** Answers every waiting and later command with `reason`. Only the first close counts. */
  close(reason: string): void;
}

const CANCELLED = "Cancelled.";

export function commandChannel(): CommandChannel {
  const waiting: Letter[] = [];
  let receiver: ((letter: Letter) => void) | undefined;
  let closedReason: string | undefined;
  return {
    send(command, signal) {
      if (closedReason !== undefined) return Promise.resolve({ ok: false, error: closedReason });
      if (signal?.aborted) return Promise.resolve({ ok: false, error: CANCELLED });
      return new Promise((answer) => {
        const letter = { command, answer };
        if (receiver !== undefined) {
          receiver(letter);
          receiver = undefined;
          return;
        }
        waiting.push(letter);
        signal?.addEventListener(
          "abort",
          () => {
            const index = waiting.indexOf(letter);
            if (index !== -1) waiting.splice(index, 1)[0]?.answer({ ok: false, error: CANCELLED });
          },
          { once: true },
        );
      });
    },
    receive(signal) {
      const next = waiting.shift();
      if (next !== undefined) return Promise.resolve(next);
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          receiver = undefined;
          reject(signal.reason);
        };
        if (signal.aborted) return onAbort();
        signal.addEventListener("abort", onAbort, { once: true });
        receiver = (letter) => {
          signal.removeEventListener("abort", onAbort);
          resolve(letter);
        };
      });
    },
    close(reason) {
      if (closedReason !== undefined) return;
      closedReason = reason;
      receiver = undefined;
      for (const letter of waiting.splice(0)) letter.answer({ ok: false, error: reason });
    },
  };
}
