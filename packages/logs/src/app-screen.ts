import type { Helper } from "@codual/runner";

/** The launched app's screen, to read and drive: the UI-test helper, or a fake of it in tests. */
export type AppScreen = Pick<Helper, "describeScreen" | "tap" | "swipe" | "typeText">;

/** What a drive gets while the app runs and its lines are captured. */
interface DrivenApp {
  screen: AppScreen;
}

/** Drives the app until it is done or `signal` aborts (the app exited, or the user stopped), then says how it went. */
export type Drive<T> = (app: DrivenApp, signal: AbortSignal) => Promise<T>;
