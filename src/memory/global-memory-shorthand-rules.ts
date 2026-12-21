// The one definition of what a project shorthand may look like.
//
// It has no imports of its own because three seams enforce it: the parser that
// reads `global-memory.md`, the store that writes it, and the settings UI that
// types it. A rule enforced only when *reading* is how a write becomes
// invisible — the row lands in the file, the parser drops it, and the list the
// user is watching never changes while nothing reports an error.

export const MAX_SHORTHAND_LENGTH = 16;

const SHORTHAND_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

/**
 * A shorthand is one token an agent can recognise in a sentence: it starts with
 * a letter or a digit and carries no spaces, so it can never be confused with a
 * project name or a path.
 */
export function isValidShorthand(value: string): boolean {
	const trimmed = value.trim();
	return trimmed.length > 0 && trimmed.length <= MAX_SHORTHAND_LENGTH && SHORTHAND_PATTERN.test(trimmed);
}

/** The rule as a sentence: shown next to the input and returned by every rejection. */
export const SHORTHAND_RULE_TEXT = `Use 1–${MAX_SHORTHAND_LENGTH} characters — letters, digits, dot, dash or underscore — starting with a letter or a digit.`;
