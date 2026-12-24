// A fetch double for the Zoho Sprints tests.
//
// The integration's whole risk sits in exactly what it sends (form-encoded writes, `action`
// parameters, `index`/`range`, marker notes) and in how it reacts to what comes back, so the tests
// read the recorded requests rather than mocking the client's own methods.
export interface RecordedZohoRequest {
	url: URL;
	method: string;
	contentType: string | null;
	body: string | null;
}

export interface ZohoResponse {
	status?: number;
	body?: unknown;
}

export type ZohoResponder = (request: RecordedZohoRequest) => ZohoResponse;

export interface ZohoFetchStub {
	fetchImpl: typeof globalThis.fetch;
	requests: RecordedZohoRequest[];
	/** Parsed form body of the last request, for the write assertions. */
	lastForm(): Record<string, string> | null;
}

export function createZohoFetchStub(responder: ZohoResponder): ZohoFetchStub {
	const requests: RecordedZohoRequest[] = [];
	const fetchImpl = (async (input: string | URL, init?: RequestInit): Promise<Response> => {
		const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input);
		const headers = new Headers(init?.headers as Record<string, string> | undefined);
		const request: RecordedZohoRequest = {
			url: new URL(rawUrl),
			method: init?.method ?? "GET",
			contentType: headers.get("content-type"),
			body: typeof init?.body === "string" ? init.body : null,
		};
		requests.push(request);
		const { status = 200, body = {} } = responder(request);
		return new Response(JSON.stringify(body), { status });
	}) as typeof globalThis.fetch;

	return {
		fetchImpl,
		requests,
		lastForm() {
			const last = requests[requests.length - 1];
			if (!last?.body) {
				return null;
			}
			return Object.fromEntries(new URLSearchParams(last.body).entries());
		},
	};
}

/** A Zoho listing envelope: positional rows plus the name→index map. */
export function zohoRows(
	recordsKey: string,
	propKey: string,
	rows: Record<string, readonly unknown[]>,
	prop: Record<string, number>,
): Record<string, unknown> {
	return { [recordsKey]: rows, [propKey]: prop, status: "success" };
}
