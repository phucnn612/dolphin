/**
 * Where to cut one long rendered sheet into pages without slicing through a line.
 * `boundaries` are the bottoms of its blocks; `first` is the room on page one, `limit` on the
 * others (they get a top margin again). Returns [from, to] pairs in the sheet's own units.
 */
export function pageSlices({ end, first, limit, boundaries }) {
  const sorted = [...boundaries].sort((a, b) => a - b);
  const slices = [];
  let from = 0, room = first;
  while (end - from > room + 0.5) {
    // The last block that ends on this page; a block taller than a page is cut at the edge.
    let cut = 0;
    for (const b of sorted) if (b > from + 1 && b <= from + room) cut = b;
    if (!cut) cut = from + room;
    slices.push([from, cut]);
    from = cut;
    room = limit;
  }
  slices.push([from, end]);
  return slices;
}
