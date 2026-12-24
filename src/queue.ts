import type { Clock, TimerHandle } from "./clock.ts";
import { toError, WebSocketClientError } from "./errors.ts";
import type { OutgoingPayload } from "./strategies/codec.ts";
import { MAX_DELAY } from "./validate.ts";

interface QueueItem {
	/** Already encoded, so encoding errors surface when the message is sent, not on flush. */
	payload: OutgoingPayload;
	resolve?: () => void;
	reject?: (error: Error) => void;
	timer?: TimerHandle;
	cleanup?: () => void;
}

export interface AwaitableOptions {
	timeout?: number;
	signal?: AbortSignal | undefined;
}

interface Target {
	send(payload: OutgoingPayload): void;
}

/**
 * Bounded FIFO of encoded outgoing messages; awaitable items settle when written, rejected or timed out.
 * An item is in `items` exactly until it is settled, so nothing can settle or write it twice.
 */
export class OutgoingQueue {
	/** A `Set` keeps the order and removes any item in constant time. */
	private readonly items = new Set<QueueItem>();
	private draining = false;

	constructor(
		private readonly maxSize: number,
		private readonly clock: Clock,
	) {}

	get size(): number {
		return this.items.size;
	}

	get isFull(): boolean {
		return this.items.size >= this.maxSize;
	}

	/** Fire-and-forget item. Returns `false` when the queue is full. */
	push(payload: OutgoingPayload): boolean {
		if (this.isFull) return false;
		this.items.add({ payload });
		return true;
	}

	/** Item whose promise resolves once written. */
	pushAwaitable(payload: OutgoingPayload, { timeout = 0, signal }: AwaitableOptions = {}): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			if (this.isFull) {
				reject(new WebSocketClientError("QUEUE_FULL", "Outgoing queue full"));
				return;
			}
			const item: QueueItem = { payload, resolve, reject };
			if (timeout > 0 && timeout !== Number.POSITIVE_INFINITY) {
				item.timer = this.clock.setTimeout(
					() => this.settle(item, new WebSocketClientError("TIMEOUT", "sendAsync timeout")),
					Math.min(timeout, MAX_DELAY),
				);
			}
			if (signal) {
				const onAbort = () =>
					this.settle(item, new WebSocketClientError("ABORTED", "sendAsync() aborted", { cause: signal.reason }));
				signal.addEventListener("abort", onAbort, { once: true });
				item.cleanup = () => signal.removeEventListener("abort", onAbort);
			}
			this.items.add(item);
		});
	}

	/**
	 * Write items in order while `target()` returns a socket. It is asked before every write, because
	 * a write can close or replace the socket, and a closing one ignores further messages silently.
	 *
	 * When a write throws and the socket is still the target, it refused that payload: the item is
	 * dropped with `SEND_FAILED`. Otherwise the socket went away and the item stays at the head.
	 */
	drain(target: () => Target | undefined, onError: (error: unknown, dropped: boolean) => void): void {
		// A write that sends another message gets here again; the loop below picks that message up.
		if (this.draining) return;
		this.draining = true;
		try {
			for (const item of this.items) {
				// Again after a failed write, if there already is another socket.
				while (this.items.has(item)) {
					const socket = target();
					if (!socket) return;
					try {
						socket.send(item.payload);
						this.settle(item);
					} catch (error) {
						const refused = target() === socket;
						if (refused)
							this.settle(item, new WebSocketClientError("SEND_FAILED", toError(error).message, { cause: error }));
						if (!refused || !item.reject) onError(error, refused);
					}
				}
			}
		} finally {
			this.draining = false;
		}
	}

	/** Returns how many fire-and-forget messages were dropped, for the log. */
	rejectAll(error: Error): number {
		let dropped = 0;
		for (const item of this.items) {
			if (!item.reject) dropped++;
			this.settle(item, error);
		}
		return dropped;
	}

	private settle(item: QueueItem, error?: Error): void {
		if (!this.items.delete(item)) return;
		if (item.timer !== undefined) this.clock.clearTimeout(item.timer);
		item.cleanup?.();
		if (error) item.reject?.(error);
		else item.resolve?.();
	}
}
