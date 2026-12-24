import type { Clock, TimerHandle } from "./clock.ts";

export interface HeartbeatOptions {
	/** Ping interval in ms; `0` disables pings. */
	interval: number;
	/** Inactivity limit in ms, measured from the last received message; `0` disables the check. */
	timeout: number;
	/** Produces the ping sent on every tick, if any. */
	ping: (() => string) | undefined;
}

export interface HeartbeatCallbacks {
	/** Called on every ping tick; the callback evaluates `ping`, so it can handle a throw. */
	sendPing(ping: () => string): void;
	onTimeout(): void;
}

/**
 * Sends pings and reports inactivity. Knows nothing about sockets or reconnecting.
 * Pings and the inactivity check are independent: either can be used without the other.
 */
export class Heartbeat {
	private pingTimer: TimerHandle | undefined;
	private idleTimer: TimerHandle | undefined;
	private running = false;

	constructor(
		private readonly options: HeartbeatOptions,
		private readonly clock: Clock,
		private readonly callbacks: HeartbeatCallbacks,
	) {}

	start(): void {
		this.stop();
		this.running = true;
		this.touch();
		const { interval, ping } = this.options;
		if (interval > 0 && ping) {
			this.pingTimer = this.clock.setInterval(() => this.callbacks.sendPing(ping), interval);
		}
	}

	/** Record activity (a received message): the inactivity timeout starts over. */
	touch(): void {
		if (!this.running || this.options.timeout <= 0) return;
		if (this.idleTimer !== undefined) this.clock.clearTimeout(this.idleTimer);
		this.idleTimer = this.clock.setTimeout(() => {
			this.stop();
			this.callbacks.onTimeout();
		}, this.options.timeout);
	}

	stop(): void {
		this.running = false;
		if (this.pingTimer !== undefined) this.clock.clearInterval(this.pingTimer);
		if (this.idleTimer !== undefined) this.clock.clearTimeout(this.idleTimer);
		this.pingTimer = undefined;
		this.idleTimer = undefined;
	}
}
