// The way of the brass thread through the 8 tools. It runs only across and down or up, so every piece
// of it is a straight bar that can be drawn by scaling it. All numbers are px inside the list.

/** The node of one tool, and the height of the line under its row, along which the thread can cross. */
export type Node = { x: number; y: number; lane: number };

/** A straight piece: where it starts, its direction in degrees, its length and the way before it. */
export type Piece = { x: number; y: number; angle: number; length: number; before: number };

export type Route = {
  pieces: Piece[];
  nodes: number[]; // for each node, the way from the start to it
  length: number;
};

/** Nodes below each other are joined directly. Else: down to the lane, across, and to the next node. */
export function routeThrough(nodes: Node[]): Route {
  const route: Route = { pieces: [], nodes: [], length: 0 };
  let x = nodes[0]?.x ?? 0;
  let y = nodes[0]?.y ?? 0;

  function goTo(toX: number, toY: number) {
    const length = Math.abs(toX - x) + Math.abs(toY - y);
    if (length === 0) return;
    const angle = toX > x ? 0 : toX < x ? 180 : toY > y ? 90 : 270;
    route.pieces.push({ x, y, angle, length, before: route.length });
    route.length += length;
    x = toX;
    y = toY;
  }

  nodes.forEach((node, index) => {
    const last = nodes[index - 1];
    if (last && Math.abs(last.x - node.x) > 1) {
      goTo(x, last.lane);
      goTo(node.x, last.lane);
    }
    goTo(node.x, node.y);
    route.nodes.push(route.length);
  });
  return route;
}

/** How much of a piece is drawn when the thread is this long, 0..1. */
export const drawn = (piece: Piece, way: number) => Math.min(Math.max((way - piece.before) / piece.length, 0), 1);

/** The point that lies this far along the route. */
export function pointAt({ pieces }: Route, way: number): { x: number; y: number } {
  const piece = pieces.findLast((one) => one.before <= way) ?? pieces[0];
  if (!piece) return { x: 0, y: 0 };
  const far = drawn(piece, way) * piece.length;
  const radians = (piece.angle * Math.PI) / 180;
  return { x: piece.x + Math.round(Math.cos(radians)) * far, y: piece.y + Math.round(Math.sin(radians)) * far };
}
