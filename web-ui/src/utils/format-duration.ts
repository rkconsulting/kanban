// One duration format for the time-tracking readouts and the report dialog.
export function formatDuration(ms: number): string {
	const totalMinutes = Math.round(Math.max(0, ms) / 60_000);
	if (totalMinutes === 0) {
		return "0m";
	}
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	if (hours === 0) {
		return `${minutes}m`;
	}
	return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}
