// Turning Zoho's record envelopes into the two shapes this integration needs: picker options and
// logged hours.
//
// Kept apart from the HTTP client because it is the part that depends on Zoho's *documented* field
// names, and it is the part worth testing on its own: the timesheet listing spells its fields in a
// `log_prop` map (with a capitalised `Owner`), while the older listings are only shown by example.
import {
	asZohoNumber,
	asZohoString,
	decodeZohoPositional,
	findZohoObjectArray,
	readZohoField,
} from "./zoho-sprints-decode";

/** One logged hour, as Zoho reports it back. `durationMs` is what the write sent, in milliseconds. */
export interface ZohoLogEntry {
	logId: string;
	itemId: string | null;
	itemName: string | null;
	itemNo: string | null;
	sprintId: string | null;
	userId: string | null;
	loggedAt: string | null;
	durationMs: number | null;
	billable: boolean | null;
	/** The note we wrote, which is how our own entries are recognised on a re-publish. */
	notes: string | null;
}

const NAME_FIELDS = [
	"name",
	"itemName",
	"projectName",
	"sprintName",
	"teamName",
	"userName",
	"displayName",
	"itemNo",
	"email",
] as const;

const DETAIL_FIELDS = ["itemNo", "sprintName", "email"] as const;

interface ZohoOptionLike {
	id: string;
	name: string;
	detail: string | null;
}

function toOption(id: string, name: unknown, detail: unknown): ZohoOptionLike {
	const label = asZohoString(name) ?? id;
	const secondary = asZohoString(detail);
	return { id, name: label, detail: secondary !== null && secondary !== label ? secondary : null };
}

function firstString(record: Record<string, unknown>, fields: readonly string[]): unknown {
	for (const field of fields) {
		if (asZohoString(record[field])) {
			return record[field];
		}
	}
	return undefined;
}

function optionsFromObjects(records: readonly Record<string, unknown>[]): ZohoOptionLike[] {
	const idFields = ["id", "itemId", "projectId", "sprintId", "teamId", "userId"];
	return records.reduce<ZohoOptionLike[]>((options, record) => {
		const id = asZohoString(firstString(record, idFields));
		if (id) {
			options.push(toOption(id, firstString(record, NAME_FIELDS), firstString(record, DETAIL_FIELDS)));
		}
		return options;
	}, []);
}

/** Both envelopes → one list. Positional first, because that is what most listings use. */
export function readZohoOptions(raw: unknown): ZohoOptionLike[] {
	const positional = decodeZohoPositional(raw);
	if (positional) {
		return positional.rows.map((row) =>
			toOption(
				row.id,
				readZohoField(row.values, positional.prop, ...NAME_FIELDS),
				readZohoField(row.values, positional.prop, ...DETAIL_FIELDS),
			),
		);
	}
	const objects = findZohoObjectArray(raw);
	return objects ? optionsFromObjects(objects) : [];
}

/** `log_prop` names exactly as the API doc spells them — the capitalised `Owner` included. */
export function readZohoLogEntries(raw: unknown): ZohoLogEntry[] {
	const positional = decodeZohoPositional(raw);
	if (!positional) {
		return [];
	}
	const { prop, rows } = positional;
	return rows.map((row) => {
		const billableType = readZohoField(row.values, prop, "billableType");
		const billable = billableType === undefined ? null : asZohoNumber(billableType) === 1;
		return {
			logId: asZohoString(readZohoField(row.values, prop, "tLogId")) ?? row.id,
			itemId: asZohoString(readZohoField(row.values, prop, "itemId")),
			itemName: asZohoString(readZohoField(row.values, prop, "itemName")),
			itemNo: asZohoString(readZohoField(row.values, prop, "itemNo")),
			sprintId: asZohoString(readZohoField(row.values, prop, "sprintId")),
			userId: asZohoString(readZohoField(row.values, prop, "Owner", "owner", "userId", "addedBy")),
			loggedAt: asZohoString(readZohoField(row.values, prop, "logDate", "date")),
			durationMs: asZohoNumber(readZohoField(row.values, prop, "logTime", "duration")),
			billable,
			notes: asZohoString(readZohoField(row.values, prop, "logNotes", "notes")),
		};
	});
}
