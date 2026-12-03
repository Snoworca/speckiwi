// @req OPS-NODE-004 AC-1
// tsc never deletes output whose source is gone, so prepack empties dist before the build.
import { rmSync } from "node:fs";
import path from "node:path";

rmSync(path.resolve(process.cwd(), "dist"), { recursive: true, force: true });
