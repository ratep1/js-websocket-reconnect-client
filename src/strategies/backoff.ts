import { check, checkCount, checkNumber, MAX_DELAY } from "../validate.ts";

/** Decides how long to wait before reconnect attempt `attempt` (1-based); `null` means give up. Not a number >= 0 stops the client with a `fatal` error. */
export interface BackoffStrategy {
	delay(attempt: number): number | null;
}

export interface ExponentialBackoffOptions {
	/** First delay in ms. Default `1000`. */
	base?: number;
	/** Upper bound in ms before jitter, so the longest delay is `max + jitter`. Default `30000`, or `base` if that is higher. */
	max?: number;
	/** Random 0..N ms added to every delay. Default `300`. */
	jitter?: number;
	/** Attempts before giving up; `0` or `Infinity` means never. Default `10`. */
	maxAttempts?: number;
	/** Random source in [0, 1). Default `Math.random`. */
	random?: () => number;
}

const givesUp = (attempt: number, maxAttempts: number) => maxAttempts > 0 && attempt > maxAttempts;
const toDelay = (ms: number) => Math.min(Math.floor(ms), MAX_DELAY);

/** `base * 2^(attempt-1)`, capped at `max`, plus jitter: 1s, 2s, 4s, 8s… */
export function exponentialBackoff(options: ExponentialBackoffOptions = {}): BackoffStrategy {
	const { base = 1000, jitter = 300, maxAttempts = 10, random = () => Math.random() } = options;
	const { max = Math.max(30000, base) } = options;
	checkNumber("base", base, MAX_DELAY);
	checkNumber("max", max);
	checkNumber("jitter", jitter, MAX_DELAY);
	checkCount("maxAttempts", maxAttempts);
	if (options.base !== undefined) check("max", max, max >= base, `>= base (${base})`);
	return {
		delay(attempt) {
			if (givesUp(attempt, maxAttempts)) return null;
			// The exponent is limited because 0 * Infinity is NaN.
			return toDelay(Math.min(base * 2 ** Math.min(attempt - 1, 99), max) + random() * jitter);
		},
	};
}

export interface ConstantBackoffOptions {
	jitter?: number;
	maxAttempts?: number;
	random?: () => number;
}

/** The same delay for every attempt (plus optional jitter). */
export function constantBackoff(delay: number, options: ConstantBackoffOptions = {}): BackoffStrategy {
	const { jitter = 0, maxAttempts = 10, random = () => Math.random() } = options;
	checkNumber("delay", delay, MAX_DELAY);
	checkNumber("jitter", jitter, MAX_DELAY);
	checkCount("maxAttempts", maxAttempts);
	return {
		delay(attempt) {
			if (givesUp(attempt, maxAttempts)) return null;
			return toDelay(delay + random() * jitter);
		},
	};
}
