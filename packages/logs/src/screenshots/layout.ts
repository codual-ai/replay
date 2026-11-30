import { blankImage, type Color, type Image } from "./png.js";

/** A screenshot with the label drawn above it, such as `Run 9 · before`. */
export interface Panel {
  label: string;
  image: Image;
}

/** The space around and between panels, in pixels. */
export const PADDING = 24;
/** The band above each panel that holds its label. */
export const LABEL_HEIGHT = 40;
const BACKGROUND: Color = [242, 242, 247];
const INK: Color = [28, 28, 30];
/** Each dot of a glyph is drawn as a square this many pixels wide. */
const DOT = 3;

// A 5×7 dot font holding only what labels use; each row is five dots, `#` drawn.
const GLYPHS: Record<string, string> = {
  " ": "...../...../...../...../...../...../.....",
  "·": "...../...../...../..#../...../...../.....",
  R: "####./#...#/#...#/####./#.#../#..#./#...#",
  a: "...../...../.###./....#/.####/#...#/.####",
  b: "#..../#..../#.##./##..#/#...#/#...#/####.",
  e: "...../...../.###./#...#/#####/#..../.###.",
  f: "..##./.#..#/.#.../###../.#.../.#.../.#...",
  n: "...../...../#.##./##..#/#...#/#...#/#...#",
  o: "...../...../.###./#...#/#...#/#...#/.###.",
  r: "...../...../#.##./##..#/#..../#..../#....",
  t: ".#.../.#.../###../.#.../.#.../.#..#/..##.",
  u: "...../...../#...#/#...#/#...#/#..##/.##.#",
  "0": ".###./#...#/#..##/#.#.#/##..#/#...#/.###.",
  "1": "..#../.##../..#../..#../..#../..#../.###.",
  "2": ".###./#...#/....#/...#./..#../.#.../#####",
  "3": "#####/...#./..#../...#./....#/#...#/.###.",
  "4": "...#./..##./.#.#./#..#./#####/...#./...#.",
  "5": "#####/#..../####./....#/....#/#...#/.###.",
  "6": "..##./.#.../#..../####./#...#/#...#/.###.",
  "7": "#####/....#/...#./..#../.#.../.#.../.#...",
  "8": ".###./#...#/#...#/.###./#...#/#...#/.###.",
  "9": ".###./#...#/#...#/.####/....#/...#./.##..",
};
const GLYPH_WIDTH = 5;

/** The image scaled down to at most `maxWidth` wide, each pixel the average of the ones it covers. */
export function shrinkToWidth(image: Image, maxWidth: number): Image {
  if (image.width <= maxWidth) return image;
  const width = maxWidth;
  const height = Math.max(1, Math.round((image.height * maxWidth) / image.width));
  const pixels = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const [top, bottom] = span(y, height, image.height);
    for (let x = 0; x < width; x++) {
      const [left, right] = span(x, width, image.width);
      let [red, green, blue] = [0, 0, 0];
      for (let sourceY = top; sourceY < bottom; sourceY++)
        for (let sourceX = left; sourceX < right; sourceX++) {
          const at = (sourceY * image.width + sourceX) * 3;
          red += image.pixels[at] ?? 0;
          green += image.pixels[at + 1] ?? 0;
          blue += image.pixels[at + 2] ?? 0;
        }
      const count = (bottom - top) * (right - left);
      pixels.set(
        [red, green, blue].map((sum) => Math.round(sum / count)),
        (y * width + x) * 3,
      );
    }
  }
  return { width, height, pixels };
}

/** The source pixels, from and up to, that target pixel `at` of `size` covers when `sourceSize` shrinks to it. */
function span(at: number, size: number, sourceSize: number): [number, number] {
  const from = Math.floor((at * sourceSize) / size);
  return [from, Math.max(from + 1, Math.floor(((at + 1) * sourceSize) / size))];
}

/** The panels in a row, left to right, each under its label, on a plain background. */
export function sideBySide(panels: readonly Panel[]): Image {
  const width = PADDING + panels.reduce((total, { image }) => total + image.width + PADDING, 0);
  const height = PADDING + LABEL_HEIGHT + Math.max(0, ...panels.map(({ image }) => image.height)) + PADDING;
  const canvas = blankImage(width, height, BACKGROUND);
  let x = PADDING;
  for (const { label, image } of panels) {
    drawText(canvas, label, x, PADDING);
    paste(canvas, image, x, PADDING + LABEL_HEIGHT);
    x += image.width + PADDING;
  }
  return canvas;
}

function paste(canvas: Image, image: Image, left: number, top: number): void {
  for (let y = 0; y < image.height; y++) {
    const row = image.pixels.subarray(y * image.width * 3, (y + 1) * image.width * 3);
    canvas.pixels.set(row, ((top + y) * canvas.width + left) * 3);
  }
}

/** Draws the text from (left, top); a character the font doesn't hold is left as a space. */
function drawText(canvas: Image, text: string, left: number, top: number): void {
  [...text].forEach((character, index) => {
    const rows = (GLYPHS[character] ?? "").split("/");
    const glyphLeft = left + index * (GLYPH_WIDTH + 1) * DOT;
    rows.forEach((row, rowIndex) => {
      [...row].forEach((dot, column) => {
        if (dot === "#") fill(canvas, glyphLeft + column * DOT, top + rowIndex * DOT, DOT);
      });
    });
  });
}

function fill(canvas: Image, left: number, top: number, size: number): void {
  for (let y = top; y < Math.min(top + size, canvas.height); y++)
    for (let x = left; x < Math.min(left + size, canvas.width); x++)
      canvas.pixels.set(INK, (y * canvas.width + x) * 3);
}
