import http from 'node:http';

export interface MockServer {
	baseUrl: string;
	port: number;
	close: () => Promise<void>;
}

type MockHandler = (req: http.IncomingMessage, res: http.ServerResponse) => void | Promise<void>;

const nativeFetch = globalThis.fetch.bind(globalThis);

export async function createMockHttpServer(handler: MockHandler): Promise<MockServer> {
	const server = http.createServer(handler);

	await new Promise<void>((resolve) => {
		server.listen(0, '127.0.0.1', () => resolve());
	});

	const address = server.address();
	if (!address || typeof address === 'string') {
		throw new Error('Failed to bind mock HTTP server');
	}

	return {
		port: address.port,
		baseUrl: `http://127.0.0.1:${address.port}`,
		close: () =>
			new Promise((resolve, reject) => {
				server.close((error) => (error ? reject(error) : resolve()));
			}),
	};
}

/** Rewrites https://allowed-host/... fetch calls to the local mock server. */
export function createLocalFetch(mockBaseUrl: string): typeof fetch {
	return async (input, init) => {
		const rawUrl =
			typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
		const parsed = new URL(rawUrl);
		const localUrl = `${mockBaseUrl}${parsed.pathname}${parsed.search}`;
		return nativeFetch(localUrl, init);
	};
}
