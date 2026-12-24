import type { Place } from './placing';

/** Screen offset of dragged labels, by measurement, mark or note. */
export const offsets = new Map<string, [number, number]>();

/** Where the text of a dimension has been dragged to, by measurement. */
export const places = new Map<string, Place>();
/** Where it stands as long as nobody has dragged it. */
export const chosen = new Map<string, { place: Place; /** The dimension it was chosen for */ of: string }>();
export const placeOf = (id: string): Place | undefined => places.get(id) ?? chosen.get(id)?.place;

export function forgetPlaces() {
  offsets.clear();
  places.clear();
  chosen.clear();
}
