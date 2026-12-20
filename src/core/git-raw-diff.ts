/** One entry of a `git diff --raw -z` listing. A rename or copy names its source and its destination path. */
export interface RawDiffEntry {
  /** The status letter: A, C, D, M, R, T, U or X. */
  readonly status: string;
  /** The similarity score of a rename or copy, 0 otherwise. */
  readonly score: number;
  readonly srcMode: string;
  readonly dstMode: string;
  readonly srcOid: string;
  readonly dstOid: string;
  readonly srcPath: string;
  /** The destination path; the same as `srcPath` unless the entry is a rename or a copy. */
  readonly dstPath: string;
}

/** The entries of a `--raw -z` diff: `:modes oids status NUL path NUL`, with two paths for a rename or copy. */
export function parseRawDiff(output: string): RawDiffEntry[] {
  const fields = output.split("\0");
  const entries: RawDiffEntry[] = [];
  let index = 0;
  while (index < fields.length) {
    const meta = fields[index] as string;
    index += 1;
    if (!meta.startsWith(":")) continue;
    const [srcMode = "", dstMode = "", srcOid = "", dstOid = "", code = ""] = meta.slice(1).split(" ");
    const status = code.charAt(0);
    const srcPath = fields[index] ?? "";
    index += 1;
    let dstPath = srcPath;
    if (status === "R" || status === "C") {
      dstPath = fields[index] ?? "";
      index += 1;
    }
    entries.push({ status, score: Number(code.slice(1)), srcMode, dstMode, srcOid, dstOid, srcPath, dstPath });
  }
  return entries;
}
