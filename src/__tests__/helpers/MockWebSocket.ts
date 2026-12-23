/**
 * Minimal, synchronous WebSocket double. Tests drive it explicitly via
 * `simulateOpen()`, `simulateMessage()`, `simulateError()` and `simulateClose()`.
 */
export class MockWebSocket {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSING = 2;
	static readonly CLOSED = 3;

	static instances: MockWebSocket[] = [];

	static reset() {
		MockWebSocket.instances = [];
	}

	static get last(): MockWebSocket {
		const ws = MockWebSocket.instances.at(-1);
		if (!ws) throw new Error("No MockWebSocket created yet");
		return ws;
	}

	readonly url: string;
	readonly protocols: string | string[] | undefined;
	readyState = MockWebSocket.CONNECTING;
	binaryType: BinaryType = "blob";
	bufferedAmount = 0;
	extensions = "";
	protocol = "";
	sent: unknown[] = [];
	closeCalls: Array<{ code?: number | undefined; reason?: string | undefined }> = [];
	throwOnSend = false;
	/** Runs before a send is recorded; throw from it to refuse a specific payload. */
	onSend: ((data: unknown, socket: MockWebSocket) => void) | undefined;

	onopen: ((event: Event) => void) | null = null;
	onmessage: ((event: MessageEvent) => void) | null = null;
	onerror: ((event: Event) => void) | null = null;
	onclose: ((event: CloseEvent) => void) | null = null;

	constructor(url: string, protocols?: string | string[]) {
		this.url = url;
		this.protocols = protocols;
		MockWebSocket.instances.push(this);
	}

	send(data: unknown) {
		if (this.readyState !== MockWebSocket.OPEN) throw new Error("InvalidStateError: not open");
		if (this.throwOnSend) throw new Error("send failed");
		this.onSend?.(data, this);
		this.sent.push(data);
	}

	/** Like the browser: moves to CLOSING; the close event is delivered by `simulateClose()`. */
	close(code?: number, reason?: string) {
		this.closeCalls.push({ code, reason });
		if (this.readyState !== MockWebSocket.CLOSED) this.readyState = MockWebSocket.CLOSING;
	}

	simulateOpen() {
		this.readyState = MockWebSocket.OPEN;
		this.onopen?.({ type: "open" } as Event);
	}

	simulateMessage(data: unknown) {
		this.onmessage?.({ type: "message", data } as MessageEvent);
	}

	simulateError() {
		this.onerror?.({ type: "error" } as Event);
	}

	simulateClose(code = 1006, reason = "") {
		this.readyState = MockWebSocket.CLOSED;
		this.onclose?.({ type: "close", code, reason, wasClean: code === 1000 } as CloseEvent);
	}

	/** What a browser does when the connection fails or drops: `error`, then `close` (1006). */
	simulateFailure() {
		this.readyState = MockWebSocket.CLOSED;
		this.simulateError();
		this.onclose?.({ type: "close", code: 1006, reason: "", wasClean: false } as CloseEvent);
	}
}
