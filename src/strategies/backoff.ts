/** Decides how long to wait before reconnect attempt `attempt` (1-based); `null` means give up. */
export interface BackoffStrategy {
	delay(attempt: number): number | null;
}

export interface ExponentialBackoffOptions {
	/** First delay in ms. Default `1000`. */
	base?: number;
	/** Upper bound in ms before jitter. Default `30000`. */
	max?: number;
	/** Random 0..N ms added to every delay. Default `300`. */
	jitter?: number;
	/** Attempts before giving up; `0` or `Infinity` means never. Default `10`. */
	maxAttempts?: number;
	/** Random source in [0, 1). Default `Math.random`. */
	random?: () => number;
}

const unlimited = (maxAttempts: number) => maxAttempts <= 0 || maxAttempts === Number.POSITIVE_INFINITY;

/** `base * 2^(attempt-1)`, capped at `max`, plus jitter: 1s, 2s, 4s, 8s… */
export function exponentialBackoff(options: ExponentialBackoffOptions = {}): BackoffStrategy {
	const { base = 1000, max = 30000, jitter = 300, maxAttempts = 10, random = () => Math.random() } = options;
	return {
		delay(attempt) {
			if (!unlimited(maxAttempts) && attempt > maxAttempts) return null;
			const exponential = Math.min(base * 2 ** (attempt - 1), max);
			return Math.max(0, Math.floor(exponential + random() * jitter));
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
	return {
		delay(attempt) {
			if (!unlimited(maxAttempts) && attempt > maxAttempts) return null;
			return Math.max(0, Math.floor(delay + random() * jitter));
		},
	};
}
