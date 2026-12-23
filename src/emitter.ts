export type Listener<P> = (payload: P) => void;

/**
 * Minimal typed event emitter. A throwing listener is reported through `onListenerError`
 * and never breaks the emitter or the other listeners.
 */
export class TypedEmitter<Events extends object> {
	private listeners = new Map<keyof Events, Set<Listener<never>>>();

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

	once<K extends keyof Events>(type: K, listener: Listener<Events[K]>): () => void {
		const off = this.on(type, (payload) => {
			off();
			listener(payload);
		});
		return off;
	}

	off<K extends keyof Events>(type: K, listener: Listener<Events[K]>): void {
		this.listeners.get(type)?.delete(listener as Listener<never>);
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
