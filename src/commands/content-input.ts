// Read a block of text from `--text`, `--file`, or stdin.
//
// A long payload (a handoff brief) has to be able to travel through a pipe. Forcing it into a
// shell argument is what makes a caller shorten its own content: quoting, escaping and "this
// looks like a lot for one command" all push the same way.
import { readFile } from "node:fs/promises";

/** Read stdin to the end. `file: "-"` uses this, so a pipe needs no temp file. */
export async function readStdin(): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) {
		chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
	}
	return Buffer.concat(chunks).toString("utf8");
}

export async function readContentInput(options: { text?: string; file?: string }): Promise<string> {
	const file = options.file?.trim();
	if (file === "-") {
		return await readStdin();
	}
	if (file) {
		return await readFile(file, "utf8");
	}
	if (options.text !== undefined) {
		return options.text;
	}
	return await readStdin();
}
