import type { Helper } from "@codual/runner";

/** The launched app's screen, to read and drive: the UI-test helper, or a fake of it in tests. */
export type AppScreen = Pick<Helper, "describeScreen" | "tap" | "swipe" | "typeText">;

/** What a drive gets while the app runs and its lines are captured. */
export interface DrivenApp {
  screen: AppScreen;
  /** Writes a PNG of the screen to `file`, once it has settled. */
  screenshot(file: string): Promise<void>;
  /** Takes no screenshot of the run, once those being taken are done, until the returned `resume` is called. */
  pauseScreenshots(): Promise<() => void>;
  /** Adds a note to the run being captured. */
  note(text: string): void;
}

/** Drives the app until it is done or `signal` aborts (the app exited, or the user stopped), then says how it went. */
export type Drive<T> = (app: DrivenApp, signal: AbortSignal) => Promise<T>;
