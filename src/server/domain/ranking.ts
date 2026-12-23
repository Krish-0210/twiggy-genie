// Sort order for search results. Pure function, so the order is easy to test.
//
// 1. Restaurants that take orders (isOpen true) come first.
// 2. Then higher rating first.
// 3. Then id ascending, so equal ratings always come out in the same order.
//
// ETA and listed hours are deliberately ignored: hours are information only (the user's
// decision), and only isOpen decides whether a restaurant takes orders. Descriptions are
// untrusted text and never affect the order.
export type RankFields = { id: string; isOpen: boolean; rating: number };

export function compareSearchResults(a: RankFields, b: RankFields): number {
  if (a.isOpen !== b.isOpen) {
    return a.isOpen ? -1 : 1;
  }
  if (a.rating !== b.rating) {
    return b.rating - a.rating;
  }
  if (a.id === b.id) {
    return 0;
  }
  return a.id < b.id ? -1 : 1;
}
