export type TimerHandle = unknown;

/** Time source and scheduler. Injectable so tests and exotic runtimes can control time. */
export interface Clock {
	/** Wall-clock time in ms, used for `state.until`. */
	now(): number;
	/**
	 * Time in ms that never jumps when the system clock is corrected, from any starting point. Used to
	 * measure how long a connection was open. Default: `now()`.
	 */
	monotonic?(): number;
	setTimeout(callback: () => void, ms: number): TimerHandle;
	clearTimeout(handle: TimerHandle): void;
	setInterval(callback: () => void, ms: number): TimerHandle;
	clearInterval(handle: TimerHandle): void;
}

// Globals are looked up on every call (not captured), so fake timers installed later still apply.
export const systemClock: Clock = {
	now: () => Date.now(),
	monotonic: () => (typeof performance === "undefined" ? Date : performance).now(),
	setTimeout: (callback, ms) => setTimeout(callback, ms),
	clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
	setInterval: (callback, ms) => setInterval(callback, ms),
	clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};
