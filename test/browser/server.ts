import { type AddressInfo, createServer } from "node:net";
import type { TestProject } from "vitest/node";
import { WebSocketServer } from "ws";

declare module "vitest" {
	export interface ProvidedContext {
		wsUrl: string;
		/** Nothing listens here. */
		deadUrl: string;
	}
}

/** Echo server for the browser tests; "drop-me" kills the connection without a close frame. */
export default async function setup(project: TestProject) {
	const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
	await new Promise<void>((resolve) => server.once("listening", () => resolve()));
	server.on("connection", (socket) => {
		socket.on("message", (data, isBinary) => {
			if (!isBinary && data.toString() === "drop-me") socket.terminate();
			else socket.send(data, { binary: isBinary });
		});
	});
	project.provide("wsUrl", `ws://127.0.0.1:${(server.address() as AddressInfo).port}`);

	// A port that was free a moment ago. (Not port 1: WebKit never reports a failure for blocked ports.)
	const unused = createServer();
	await new Promise<void>((resolve) => unused.listen(0, "127.0.0.1", resolve));
	project.provide("deadUrl", `ws://127.0.0.1:${(unused.address() as AddressInfo).port}`);
	await new Promise((resolve) => unused.close(resolve));

	return () => {
		for (const client of server.clients) client.terminate();
		server.close();
	};
}
