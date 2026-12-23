export type Listener<P> = (payload: P) => void;

/**
 * Minimal typed event emitter. A throwing listener is reported through `onListenerError`
 * and never breaks the emitter or the other listeners.
 */
export class TypedEmitter<Events extends object> {
	private listeners = new Map<keyof Events, Set<Listener<never>>>();
	/** `once()` registers a wrapper; this maps the caller's listener to it so `off()` can find it. */
	private onceWrappers = new Map<keyof Events, Map<Listener<never>, Listener<never>>>();

	constructor(private readonly onListenerError: (error: unknown, type: keyof Events) => void) {}

	/** Subscribe; returns an unsubscribe function. */
	on<K extends keyof Events>(type: K, listener: Listener<Events[K]>): () => void {
		let set = this.listeners.get(type);
		if (!set) {
			set = new Set();
			this.listeners.set(type, set);
		}
		set.add(listener as Listener<never>);
		return () => this.off(type, listener);
	}

	/** Subscribe for one call. `off(type, listener)` with the same listener also cancels it. */
	once<K extends keyof Events>(type: K, listener: Listener<Events[K]>): () => void {
		let wrappers = this.onceWrappers.get(type);
		if (!wrappers) {
			wrappers = new Map();
			this.onceWrappers.set(type, wrappers);
		}
		const cancel = () => this.off(type, listener);
		// Like `on()`, registering the same listener twice is a no-op.
		if (wrappers.has(listener as Listener<never>)) return cancel;
		const wrapper: Listener<Events[K]> = (payload) => {
			// Remove only this one-shot registration, not an `on()` of the same function.
			wrappers.delete(listener as Listener<never>);
			this.listeners.get(type)?.delete(wrapper as Listener<never>);
			listener(payload);
		};
		wrappers.set(listener as Listener<never>, wrapper as Listener<never>);
		this.on(type, wrapper);
		return cancel;
	}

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
