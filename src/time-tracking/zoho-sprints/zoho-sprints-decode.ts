// Reading Zoho's collection envelopes.
//
// Zoho answers most listings as `{"<base>JObj": { "<id>": [v0, v1, …] }, "<base>_prop": { field: index }}`
// — positional rows plus a name→index map. The field names are documented per endpoint (the
// timesheet one, `log_prop`, is spelled out in the API doc), but several listings are documented
// only by example, so this reader keys on the *shape* (`*JObj` + `*_prop`) instead of on the names.
// When an endpoint answers with a plain array of objects instead, that is read too: a wrong guess
// about which envelope an endpoint uses must not silently produce an empty picker.

export interface ZohoPositionalRow {
	/** The key in the record map, which is the record's real id. */
	id: string;
	values: readonly unknown[];
}

export interface ZohoPositionalCollection {
	rows: ZohoPositionalRow[];
	prop: Record<string, number>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function decodeZohoPositional(raw: unknown): ZohoPositionalCollection | null {
	if (!isRecord(raw)) {
		return null;
	}
	const recordsKey = Object.keys(raw).find((key) => key.endsWith("JObj"));
	if (!recordsKey) {
		return null;
	}
	const records = raw[recordsKey];
	if (!isRecord(records)) {
		return null;
	}
	const propKey = Object.keys(raw).find((key) => key.endsWith("_prop"));
	const rawProp = propKey ? raw[propKey] : null;
	const prop: Record<string, number> = {};
	if (isRecord(rawProp)) {
		for (const [name, index] of Object.entries(rawProp)) {
			if (typeof index === "number" && Number.isInteger(index)) {
				prop[name] = index;
			}
		}
	}
	const rows: ZohoPositionalRow[] = [];
	for (const [id, values] of Object.entries(records)) {
		if (Array.isArray(values)) {
			rows.push({ id, values });
		}
	}
	return { rows, prop };
}

/** First present value among `names`; `undefined` when the map has none of them. */
export function readZohoField(values: readonly unknown[], prop: Record<string, number>, ...names: string[]): unknown {
	for (const name of names) {
		const index = prop[name];
		if (index === undefined) {
			continue;
		}
		const value = values[index];
		if (value !== undefined && value !== null) {
			return value;
		}
	}
	return undefined;
}

/** The first array-of-objects in a response, for the endpoints that do not use the map envelope. */
export function findZohoObjectArray(raw: unknown): Record<string, unknown>[] | null {
	if (!isRecord(raw)) {
		return null;
	}
	for (const value of Object.values(raw)) {
		if (Array.isArray(value) && value.length > 0 && value.every(isRecord)) {
			return value;
		}
	}
	return null;
}

export function asZohoString(value: unknown): string | null {
	if (typeof value === "string") {
		return value.length > 0 ? value : null;
	}
	if (typeof value === "number" && Number.isFinite(value)) {
		return String(value);
	}
	return null;
}

export function asZohoNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) {
		return value;
	}
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}
