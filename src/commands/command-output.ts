// The one JSON shape the CLI commands print.
//
// Several command modules grew their own copy of this; new commands share it instead of adding
// another. Existing modules are left alone until they are touched for another reason.
export function printJson(payload: unknown): void {
	process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

export function toErrorMessage(error: unknown): string {
	if (error instanceof Error && error.message.trim().length > 0) {
		return error.message;
	}
	return String(error);
}

/** Prints `{ ok: false, error }` and makes the process exit non-zero. */
export function fail(error: string): void {
	printJson({ ok: false, error });
	process.exitCode = 1;
}
