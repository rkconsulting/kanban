import { useCallback, useState } from "react";

// Columns below this size render every card, so normal boards behave exactly as before.
const DEFAULT_TRUNCATION_THRESHOLD = 150;
const DEFAULT_INITIAL_VISIBLE_COUNT = 120;
const DEFAULT_VISIBLE_COUNT_STEP = 120;

export interface UseIncrementalCardListResult {
	/** Cards that should be mounted from the head of the column. */
	visibleCount: number;
	/** Cards still hidden behind "Show all". */
	hiddenCount: number;
	showMore: () => void;
}

/*
	A Done column can accumulate hundreds of cards. Mounting all of them costs a layout
	pass per card (ResizeObserver + text measurement) on every project switch, so large
	columns render a head slice first and grow on demand.
*/
export function useIncrementalCardList(totalCount: number): UseIncrementalCardListResult {
	const [requestedCount, setRequestedCount] = useState(DEFAULT_INITIAL_VISIBLE_COUNT);
	const isTruncated = totalCount > DEFAULT_TRUNCATION_THRESHOLD;
	const visibleCount = isTruncated
		? Math.min(totalCount, Math.max(DEFAULT_INITIAL_VISIBLE_COUNT, requestedCount))
		: totalCount;
	const showMore = useCallback(() => {
		setRequestedCount((current) =>
			Math.min(totalCount, Math.max(DEFAULT_INITIAL_VISIBLE_COUNT, current) + DEFAULT_VISIBLE_COUNT_STEP),
		);
	}, [totalCount]);
	return {
		visibleCount,
		hiddenCount: totalCount - visibleCount,
		showMore,
	};
}
