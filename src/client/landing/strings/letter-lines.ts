// The word as strings: thin horizontal lines that show only inside the letters. All sizes here are
// pixels of the canvas (CSS px times the pixel ratio).

export const LINE_COUNT = 24; // over the height of the letters

/** Where a line is inside a letter: from and to, in px from the left. */
export type Run = [from: number, to: number];

/** One string: it is stretched from the start of its first run to the end of its last one. */
export type Line = { y: number; from: number; to: number; runs: Run[] };

/** The runs of one row of pixels. `rgba` is the data of an image, a pixel is inside when half opaque. */
function rowRuns(rgba: ArrayLike<number>, width: number, row: number): Run[] {
  const runs: Run[] = [];
  let from = -1;
  for (let x = 0; x <= width; x++) {
    const inside = x < width && rgba[(row * width + x) * 4 + 3] >= 128;
    if (inside && from < 0) from = x;
    if (!inside && from >= 0) {
      runs.push([from, x]);
      from = -1;
    }
  }
  return runs;
}

/** Even lines over a picture of the letters that is `count` spacings high. */
export function letterLines(rgba: ArrayLike<number>, width: number, spacing: number, count = LINE_COUNT): Line[] {
  return Array.from({ length: count }, (_, index) => {
    const y = index * spacing + spacing / 2;
    const runs = rowRuns(rgba, width, Math.floor(y));
    return { y, from: runs[0]?.[0] ?? 0, to: runs.at(-1)?.[1] ?? 0, runs };
  });
}

/** Where a line is drawn, whole pixels: a third of the spacing thick, the rest is air. */
export function drawnBand(y: number, spacing: number): { top: number; height: number } {
  const height = Math.max(1, Math.round(spacing / 3));
  return { top: Math.round(y - height / 2), height };
}

export type Box = {
  width: number; // of the canvas, filled by the letters
  height: number; // of the canvas
  top: number; // of the letters inside it
  spacing: number; // from line to line, whole pixels so all lines look the same
};

export type Letters = {
  lines: Line[]; // y is in the canvas
  strings: HTMLCanvasElement; // every line at rest, cream above and caramel below
  lit: HTMLCanvasElement; // the same while they glow: brass, with a soft light around them
};

type Look = { word: string; family: string; cream: string; brass: string };

const FONT_SIZE = 300; // for measuring, then stretched to the box
const TRACKING = `${0.02 * FONT_SIZE}px`; // a little air, so the letters stay apart

export function paintLetters(box: Box, { word, family, cream, brass }: Look): Letters {
  const { width, height, top, spacing } = box;
  const inkHeight = spacing * LINE_COUNT;

  // The word once off screen, stretched so that its ink fills the width and the height of the lines.
  const mask = canvas(width, height);
  const pen = mask.getContext("2d", { willReadFrequently: true })!;
  const font = () => {
    pen.font = `800 condensed ${FONT_SIZE}px ${family}`;
    pen.letterSpacing = TRACKING;
  };
  font();
  const ink = pen.measureText(word);
  const scaleX = width / (ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight);
  const scaleY = inkHeight / (ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent);
  pen.setTransform(scaleX, 0, 0, scaleY, ink.actualBoundingBoxLeft * scaleX, top + ink.actualBoundingBoxAscent * scaleY);
  pen.fillText(word, 0, 0);
  const pixels = pen.getImageData(0, top, width, inkHeight).data;
  const lines = letterLines(pixels, width, spacing).map((line) => ({ ...line, y: line.y + top }));

  // Draws every line over its runs, then keeps only what is inside the letters, so the ends follow
  // their shape. The runs keep out thin slivers where a line only grazes the top or bottom of a letter.
  const paint = (colour: string | CanvasGradient, blur: number) => {
    const sheet = canvas(width, height);
    const brush = sheet.getContext("2d")!;
    brush.fillStyle = colour;
    brush.shadowColor = brass;
    brush.shadowBlur = blur;
    for (const { y, runs } of lines) {
      const band = drawnBand(y, spacing);
      // One pixel more on both sides: the letters cut the exact end.
      for (const [from, to] of runs) brush.fillRect(from - 1, band.top, to - from + 2, band.height);
    }
    brush.shadowBlur = 0;
    brush.globalCompositeOperation = "destination-in";
    brush.drawImage(mask, 0, 0);
    return sheet;
  };
  const gradient = mask.getContext("2d")!.createLinearGradient(0, top, 0, top + inkHeight);
  gradient.addColorStop(0.1, cream);
  gradient.addColorStop(1, brass);

  const strings = paint(gradient, 0);
  const glow = paint(brass, spacing * 0.3);
  // Put together once here, so a swinging string costs little in every frame.
  const lit = canvas(width, height);
  const brush = lit.getContext("2d")!;
  brush.drawImage(strings, 0, 0);
  brush.drawImage(glow, 0, 0);
  brush.globalCompositeOperation = "lighter";
  brush.globalAlpha = 0.4;
  brush.drawImage(glow, 0, 0);

  return { lines, strings, lit };
}

function canvas(width: number, height: number) {
  return Object.assign(document.createElement("canvas"), { width, height });
}
