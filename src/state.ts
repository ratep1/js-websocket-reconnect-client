import type { TimerHandle } from "./clock.ts";
import type { Connection } from "./connection.ts";
import type { WebSocketClientError } from "./errors.ts";

/** Why the client stopped: `close()`, reconnect not allowed, attempts exhausted, or an unrecoverable error. */
export type ClosedReason = "client" | "policy" | "exhausted" | "fatal";

/** Public, read-only view of the client state (`client.state`, `statechange` events). */
export type ConnectionState =
	| { readonly kind: "idle" }
	| { readonly kind: "connecting"; readonly attempt: number }
	| { readonly kind: "open" }
	| { readonly kind: "waiting"; readonly attempt: number; readonly delay: number; readonly until: number }
	| { readonly kind: "closing" }
	| { readonly kind: "closed"; readonly reason: ClosedReason; readonly error?: WebSocketClientError };

/** Internal state: each state owns exactly the resources that exist in it. */
export type InternalState =
	| { kind: "idle" }
	/** Waiting for the URL function, public as `connecting`. `alive` ends when the function fails. */
	| { kind: "resolving"; attempt: number; alive: boolean; timer: TimerHandle | undefined }
	/** `timer` is the `connectTimeout`, if there is one. It is taken over from `resolving`. */
	| { kind: "connecting"; attempt: number; connection: Connection; timer: TimerHandle | undefined }
	/** `attempt` and `openedAt` decide whether a later drop continues the backoff or starts over. */
	| { kind: "open"; connection: Connection; attempt: number; openedAt: number }
	| { kind: "waiting"; attempt: number; delay: number; until: number; timer: TimerHandle }
	/** `code` / `reason` are what `close()` was called with, reported if the socket gets replaced. */
	| { kind: "closing"; connection: Connection; code?: number | undefined; reason?: string | undefined }
	| { kind: "closed"; reason: ClosedReason; error?: WebSocketClientError };

export function connectionOf(state: InternalState): Connection | undefined {
	return "connection" in state ? state.connection : undefined;
}

/** Whether an attempt or connection is in progress, so it will still report `open` or `close`. */
export function isAlive(state: InternalState): boolean {
	return state.kind === "resolving" ? state.alive : connectionOf(state)?.isAlive === true;
}

export function toPublicState(state: InternalState): ConnectionState {
	switch (state.kind) {
		case "idle":
		case "open":
		case "closing":
			return { kind: state.kind };
		case "resolving":
		case "connecting":
			return { kind: "connecting", attempt: state.attempt };
		case "waiting":
			return { kind: state.kind, attempt: state.attempt, delay: state.delay, until: state.until };
		case "closed":
			return state.error
				? { kind: state.kind, reason: state.reason, error: state.error }
				: { kind: state.kind, reason: state.reason };
	}
}
