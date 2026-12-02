// Shared display formatting for session token and cost readouts.

const USD_FORMATTER = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
});

/** Rounds any non-finite or negative input down to a displayable zero. */
function toDisplayNumber(value: number | null | undefined): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
		return 0;
	}
	return value;
}

export function formatTokenCount(tokens: number): string {
	if (tokens >= 1_000_000) {
		return `${Math.round(tokens / 100_000) / 10}M`;
	}
	if (tokens >= 1000) {
		return `${Math.round(tokens / 100) / 10}k`;
	}
	return String(tokens);
}

/**
 * Compact cost for inline readouts. Sub-cent amounts collapse to `<$0.01` so a session is never
 * shown as a free `$0.00` while it is still spending.
 */
export function formatCostUsd(costUsd: number | null | undefined): string | null {
	const cost = toDisplayNumber(costUsd);
	if (cost === 0) {
		return null;
	}
	if (cost < 0.01) {
		return "<$0.01";
	}
	return USD_FORMATTER.format(cost);
}

/** Exact cost for tooltips, where the extra precision is the point. */
export function formatCostUsdDetailed(costUsd: number | null | undefined): string {
	const cost = toDisplayNumber(costUsd);
	return `$${cost < 1 ? cost.toFixed(4) : cost.toFixed(2)}`;
}
