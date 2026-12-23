/**
 * Single-slot adapter that keeps the pre-0.1 `onX` / `addOnXHandler` API working on top of the
 * multi-listener emitter: assigning a handler replaces the previous one.
 * @deprecated Will be removed in 1.0 — use `client.on(...)`.
 */
export class HandlerSlot<H> {
	private handler: H | undefined;
	private unsubscribe: (() => void) | undefined;

	get current(): H | undefined {
		return this.handler;
	}

	set(handler: H | undefined, subscribe: (handler: H) => () => void): void {
		this.unsubscribe?.();
		this.unsubscribe = undefined;
		this.handler = handler;
		if (handler) this.unsubscribe = subscribe(handler);
	}
}
