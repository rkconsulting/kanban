// Process-level rejections that are normal, not crashes.
//
// Tearing down a provider request aborts the underlying `undici` fetch, which rejects with
// "Run aborted" from inside the AI SDK's `postToApi`. Nothing above the provider can catch that
// rejection, so every Pause of a turn that has a request in flight surfaces one here. They repeat
// by design, so the crash-loop guard must never count them, and their stack points at the bundled
// SDK rather than at anything actionable.
const EXPECTED_BACKGROUND_ERROR_MESSAGE_PATTERNS: readonly RegExp[] = [/^Run aborted$/i];

export function isExpectedBackgroundError(error: unknown): boolean {
	const message = error instanceof Error ? error.message.trim() : "";
	if (message.length === 0) {
		return false;
	}
	return EXPECTED_BACKGROUND_ERROR_MESSAGE_PATTERNS.some((pattern) => pattern.test(message));
}
