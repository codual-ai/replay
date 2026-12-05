import path from "node:path";
import { isCompilerMade, isMadeUpFile } from "./compiler-frames.js";
import type { ReportFrame, ReportImage } from "./crash-report.js";

/**
 * The first of a library's frames the report names that the compiler didn't write, as `SwiftUICore:
 * ForEachState.item(at:offset:)`; undefined when there is none.
 */
export function findLibraryFrame(
  frames: readonly ReportFrame[],
  images: readonly ReportImage[],
): string | undefined {
  for (const { imageIndex, symbol, sourceFile } of frames) {
    const library = images[imageIndex]?.name;
    if (symbol === undefined || library === undefined || isCompilerMade(symbol)) continue;
    if (sourceFile !== undefined && isMadeUpFile(sourceFile)) continue;
    return `${path.basename(library, ".dylib")}: ${symbol}`;
  }
  return undefined;
}
