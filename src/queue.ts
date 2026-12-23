import type { Clock, TimerHandle } from "./clock";
import { WebSocketClientError } from "./errors";
import type { OutgoingPayload } from "./strategies/codec";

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

/** Bounded FIFO of encoded outgoing messages; awaitable items settle when written, rejected or timed out. */
export class OutgoingQueue {
	private items: QueueItem[] = [];

	constructor(
		private readonly maxSize: number,
		private readonly clock: Clock,
		private readonly onDropped: (error: Error) => void,
	) {}

	get size(): number {
		return this.items.length;
	}

	/** Fire-and-forget item. Returns `false` when the queue is full. */
	push(payload: OutgoingPayload): boolean {
		if (this.items.length >= this.maxSize) return false;
		this.items.push({ payload });
		return true;
	}

	/** Item whose promise resolves once written. */
	pushAwaitable(payload: OutgoingPayload, { timeout = 0, signal }: AwaitableOptions = {}): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			if (signal?.aborted) {
				reject(new WebSocketClientError("ABORTED", "sendAsync aborted", { cause: signal.reason }));
				return;
			}
			if (this.items.length >= this.maxSize) {
				reject(new WebSocketClientError("QUEUE_FULL", "Outgoing queue full"));
				return;
			}
			const item: QueueItem = { payload, resolve, reject };
			if (timeout > 0) {
				item.timer = this.clock.setTimeout(
					() => this.remove(item, new WebSocketClientError("TIMEOUT", "sendAsync timeout")),
					timeout,
				);
			}
			if (signal) {
				const onAbort = () =>
					this.remove(item, new WebSocketClientError("ABORTED", "sendAsync aborted", { cause: signal.reason }));
				signal.addEventListener("abort", onAbort, { once: true });
				item.cleanup = () => signal.removeEventListener("abort", onAbort);
			}
			this.items.push(item);
		});
	}

	/** Write items in order. A write error stops draining and keeps the item at the head for the next attempt. */
	drain(write: (payload: OutgoingPayload) => void): void {
		while (this.items.length > 0) {
			const item = this.items[0] as QueueItem;
			write(item.payload); // throws → caller logs; item stays queued
			this.items.shift();
			this.settle(item);
		}
	}

	rejectAll(error: Error): void {
		const items = this.items;
		this.items = [];
		for (const item of items) this.settle(item, error);
	}

	private remove(item: QueueItem, error: Error) {
		const index = this.items.indexOf(item);
		if (index === -1) return;
		this.items.splice(index, 1);
		this.settle(item, error);
	}

	private settle(item: QueueItem, error?: Error) {
		if (item.timer !== undefined) this.clock.clearTimeout(item.timer);
		item.cleanup?.();
		if (!error) item.resolve?.();
		else if (item.reject) item.reject(error);
		else this.onDropped(error);
	}
}
