// Copies text to the system clipboard.
//
// The async Clipboard API is preferred, but it only exists in a secure context: an
// instance served over plain http from a LAN address or a tunnel has no
// `navigator.clipboard` at all, so the hidden-textarea + `execCommand` path is the
// fallback that keeps copying working there.
const LEGACY_TEXTAREA_STYLE = "position:fixed;top:-1000px;left:-1000px;opacity:0";

function copyTextWithExecCommand(text: string): boolean {
	if (typeof document === "undefined") {
		return false;
	}
	const textarea = document.createElement("textarea");
	textarea.value = text;
	textarea.setAttribute("readonly", "");
	textarea.setAttribute("aria-hidden", "true");
	textarea.style.cssText = LEGACY_TEXTAREA_STYLE;
	document.body.appendChild(textarea);
	try {
		textarea.select();
		return document.execCommand("copy");
	} catch {
		return false;
	} finally {
		textarea.remove();
	}
}

/** Returns false when nothing was copied, so callers only show feedback on success. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
	if (text.length === 0) {
		return false;
	}
	if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			// Denied permission or a non-secure origin: fall through to the legacy path.
		}
	}
	return copyTextWithExecCommand(text);
}
