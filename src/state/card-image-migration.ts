// Moves the base64 payload of a card's images out of `board.json` and into the image store.
//
// The transform is applied by the maintenance pass to boards written by older builds, and it is a
// no-op on a board whose cards already carry keys — which is what makes it safe to run on every
// save rather than only once. It never mutates its input: the board cache in
// `workspace-state.ts` hands out shared objects that callers must copy before editing.
import type { RuntimeBoardData, RuntimeTaskImage } from "../core/api-contract";
import { putCardImage } from "./card-image-store";

export interface ExternalizedImagesResult {
	images: RuntimeTaskImage[];
	externalizedImages: number;
	bytesSaved: number;
}

export interface BoardImageExternalizationResult {
	board: RuntimeBoardData;
	externalizedImages: number;
	bytesSaved: number;
}

/** Base64 is ~4/3 of the bytes it encodes; `data.length` is a good enough measure of what left the file. */
function inlinePayloadBytes(image: RuntimeTaskImage): number {
	return image.data?.length ?? 0;
}

export async function externalizeTaskImages(images: RuntimeTaskImage[] | undefined): Promise<ExternalizedImagesResult> {
	if (!images || images.length === 0) {
		return { images: images ?? [], externalizedImages: 0, bytesSaved: 0 };
	}
	let externalizedImages = 0;
	let bytesSaved = 0;
	const next: RuntimeTaskImage[] = [];
	for (const image of images) {
		if (!image.data) {
			next.push(image);
			continue;
		}
		const stored = await putCardImage(image);
		if (!stored) {
			// An unknown type or an empty payload is kept inline rather than dropped.
			next.push(image);
			continue;
		}
		const { data: _inlineData, ...metadata } = image;
		next.push({ ...metadata, ref: stored.ref, bytes: stored.bytes });
		externalizedImages += 1;
		bytesSaved += inlinePayloadBytes(image);
	}
	return { images: next, externalizedImages, bytesSaved };
}

export async function externalizeBoardImages(board: RuntimeBoardData): Promise<BoardImageExternalizationResult> {
	let externalizedImages = 0;
	let bytesSaved = 0;
	let changed = false;
	const columns = [];
	for (const column of board.columns) {
		let columnChanged = false;
		const cards = [];
		for (const card of column.cards) {
			// A board is mostly cards with no image at all, and this runs on every save; the
			// cheap check keeps the async work (and the promise per card) off that path.
			if (!card.images?.some((image) => image.data)) {
				cards.push(card);
				continue;
			}
			const result = await externalizeTaskImages(card.images);
			if (result.externalizedImages === 0) {
				cards.push(card);
				continue;
			}
			externalizedImages += result.externalizedImages;
			bytesSaved += result.bytesSaved;
			columnChanged = true;
			cards.push({ ...card, images: result.images });
		}
		changed ||= columnChanged;
		columns.push(columnChanged ? { ...column, cards } : column);
	}
	return {
		board: changed ? { ...board, columns } : board,
		externalizedImages,
		bytesSaved,
	};
}
