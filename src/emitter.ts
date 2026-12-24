export type Listener<P> = (payload: P) => void;

/**
 * Minimal typed event emitter. A throwing listener is reported through `onListenerError`
 * and never breaks the emitter or the other listeners.
 *
 * Events emitted from inside a listener are delivered after the current one, so every listener
 * sees all events in the order they happened.
 */
export class TypedEmitter<Events extends object> {
	private listeners = new Map<keyof Events, Set<Listener<never>>>();
	/** `once()` registers a wrapper; this maps the caller's listener to it so `off()` can find it. */
	private onceWrappers = new Map<keyof Events, Map<Listener<never>, Listener<never>>>();

	private readonly pending: Array<() => void> = [];
	private emitting = false;

	constructor(private readonly onListenerError: (error: unknown, type: keyof Events) => void) {}

	/** Subscribe; returns an unsubscribe function. */
	on<K extends keyof Events>(type: K, listener: Listener<Events[K]>): () => void {
		let set = this.listeners.get(type);
		if (!set) {
			set = new Set();
			this.listeners.set(type, set);
		}
		set.add(listener as Listener<never>);
		return () => {
			this.listeners.get(type)?.delete(listener as Listener<never>);
		};
	}

	/** Subscribe for one call. `off(type, listener)` with the same listener also cancels it. */
	once<K extends keyof Events>(type: K, listener: Listener<Events[K]>): () => void {
		let wrappers = this.onceWrappers.get(type);
		if (!wrappers) {
			wrappers = new Map();
			this.onceWrappers.set(type, wrappers);
		}
		// Like `on()`, registering the same listener twice is a no-op.
		const key = listener as Listener<never>;
		const existing = wrappers.get(key);
		// Removes only this one-shot registration, not an `on()` of the same function.
		const remove = (wrapper: Listener<never>) => {
			if (wrappers.get(key) === wrapper) wrappers.delete(key);
			this.listeners.get(type)?.delete(wrapper);
		};
		if (existing) return () => remove(existing);
		const wrapper: Listener<Events[K]> = (payload) => {
			remove(wrapper as Listener<never>);
			listener(payload);
		};
		wrappers.set(key, wrapper as Listener<never>);
		this.on(type, wrapper);
		return () => remove(wrapper as Listener<never>);
	}

	/** Remove `listener`, whether it was added with `on()`, `once()` or both. */
	off<K extends keyof Events>(type: K, listener: Listener<Events[K]>): void {
		const set = this.listeners.get(type);
		set?.delete(listener as Listener<never>);
		const wrappers = this.onceWrappers.get(type);
		const wrapper = wrappers?.get(listener as Listener<never>);
		if (wrapper) {
			wrappers?.delete(listener as Listener<never>);
			set?.delete(wrapper);
		}
	}

	emit<K extends keyof Events>(type: K, payload: Events[K]): void {
		this.pending.push(() => this.deliver(type, payload));
		if (this.emitting) return;
		this.emitting = true;
		try {
			for (let next = this.pending.shift(); next; next = this.pending.shift()) next();
		} finally {
			this.emitting = false;
		}
	}

	private deliver<K extends keyof Events>(type: K, payload: Events[K]): void {
		const set = this.listeners.get(type);
		if (!set) return;
		for (const listener of [...set]) {
			try {
				(listener as Listener<Events[K]>)(payload);
			} catch (error) {
				this.onListenerError(error, type);
			}
		}
	}

	listenerCount(type: keyof Events): number {
		return this.listeners.get(type)?.size ?? 0;
	}
}
