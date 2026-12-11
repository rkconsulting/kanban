// The composer footer's readout contract, shared by the two small meters beside the model chip.
//
// `items-end` owns the footer's bottom line, so every readout there has to be one control-height
// (`h-6`, the model chip's `Button size="xs"`) box whose text shares that centre line. Two meters
// carrying their own copies of this string is how one of them drifts below the other.
export const CLINE_METER_BOX_CLASS = "flex h-6 shrink-0 items-center whitespace-nowrap text-[11px] text-text-tertiary";
