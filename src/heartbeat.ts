import type { Clock, TimerHandle } from "./clock";

export interface HeartbeatOptions {
	/** Tick interval in ms; `0` disables the heartbeat. */
	interval: number;
	/** Inactivity limit in ms; `0` disables the check. */
	timeout: number;
	/** Produces the ping sent on every tick, if any. */
	ping: (() => string) | undefined;
}

export interface HeartbeatCallbacks {
	sendPing(message: string): void;
	onTimeout(): void;
}

/** Sends pings and reports inactivity. Knows nothing about sockets or reconnecting. */
export class Heartbeat {
	private timer: TimerHandle | undefined;
	private lastActivityAt = 0;

	constructor(
		private readonly options: HeartbeatOptions,
		private readonly clock: Clock,
		private readonly callbacks: HeartbeatCallbacks,
	) {}

	start(): void {
		this.stop();
		this.touch();
		if (this.options.interval <= 0) return;
		this.timer = this.clock.setInterval(() => this.tick(), this.options.interval);
	}

	/** Record activity (a received message). */
	touch(): void {
		this.lastActivityAt = this.clock.now();
	}

	stop(): void {
		if (this.timer === undefined) return;
		this.clock.clearInterval(this.timer);
		this.timer = undefined;
	}

	private tick() {
		const { timeout, ping } = this.options;
		if (timeout > 0 && this.clock.now() - this.lastActivityAt > timeout) {
			this.stop();
			this.callbacks.onTimeout();
			return;
		}
		if (ping) this.callbacks.sendPing(ping());
	}
}
