// The usage ledger as the browser sees it: one fetch, refreshed on a slow timer.
//
// One hook, one query, one place that knows the refresh policy. The top-bar pill and the dialog read
// the same object, so they cannot disagree about today's spend — the failure the task cost readout
// had before it was unified. A rejection is retained rather than blanked: a spend figure that
// flickers to "—" while the runtime is busy reads as "spent nothing".
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RuntimeUsageOverviewResponse, RuntimeUsageRange } from "@/runtime/types";
import { fetchUsageOverview } from "@/runtime/usage-query";
import { useTrpcQuery } from "@/runtime/use-trpc-query";

/** A ledger tick is not urgent; a poll every 60 s is enough to keep a psychological readout honest. */
export const USAGE_OVERVIEW_REFRESH_MS = 60_000;

export interface UseUsageOverviewResult {
	overview: RuntimeUsageOverviewResponse | null;
	range: RuntimeUsageRange;
	setRange: (range: RuntimeUsageRange) => void;
	isLoading: boolean;
	isError: boolean;
	refetch: () => Promise<RuntimeUsageOverviewResponse | null>;
}

export function useUsageOverview(enabled: boolean): UseUsageOverviewResult {
	const [range, setRange] = useState<RuntimeUsageRange>("week");
	const queryFn = useCallback(async () => await fetchUsageOverview(range), [range]);
	const query = useTrpcQuery<RuntimeUsageOverviewResponse>({
		enabled,
		queryFn,
		retainDataOnError: true,
	});
	// `refetch` changes identity with the range; the interval holds the newest one without
	// re-installing itself on every render.
	const refetchRef = useRef(query.refetch);
	refetchRef.current = query.refetch;

	useEffect(() => {
		if (!enabled) {
			return;
		}
		const timer = setInterval(() => {
			void refetchRef.current();
		}, USAGE_OVERVIEW_REFRESH_MS);
		return () => {
			clearInterval(timer);
		};
	}, [enabled]);

	return useMemo(
		() => ({
			overview: query.data,
			range,
			setRange,
			isLoading: query.isLoading,
			isError: query.isError,
			refetch: query.refetch,
		}),
		[query.data, query.isError, query.isLoading, query.refetch, range],
	);
}
