import path from "node:path";
import type { RequirementRecord, TraceLink } from "../types.js";
import { maskInlineComments } from "./document-lines.js";
import { classifyLinkDestination, findMarkdownLinks, resolveRelatedDocsLink } from "./markdown-links.js";

// @req FR-NODE-232 AC-6 — what counts as a file reference of a requirement, in one place: `links
// check` verifies exactly these and renameScope rewrites exactly these, so the two cannot diverge.

export interface FileReference {
  requirementId: string;
  source: "related-docs" | "trace";
  /** As written: a Related Docs link destination, or a Trace Link reference cell. */
  reference: string;
  /** The repository-relative path it names, or the absolute path an absolute link names. */
  path: string;
}

/**
 * Whether the platform's default file system ignores case (Windows, macOS). `links check` asks the
 * file system whether a reference exists, so a path comparison has to ignore case exactly when it does.
 */
const CASE_INSENSITIVE_FILE_SYSTEM = process.platform === "win32" || process.platform === "darwin";

/** Whether two repository-relative paths name the same file. */
export function sameRepositoryPath(
  a: string | undefined,
  b: string | undefined,
  options: { caseInsensitive?: boolean } = {}
): boolean {
  if (a === undefined || b === undefined) return false;
  const left = path.posix.normalize(a);
  const right = path.posix.normalize(b);
  return (options.caseInsensitive ?? CASE_INSENSITIVE_FILE_SYSTEM) ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/**
 * Every inline link destination in the requirement's Related Docs cell, external ones included. A cell
 * is inline content, so only a closed inline comment in it is skipped.
 */
export function relatedDocsDestinations(record: RequirementRecord): string[] {
  return findMarkdownLinks(maskInlineComments(record.metadata["Related Docs"] ?? ""))
    .flatMap((link) => (link.kind === "inline" ? [link.destination.value] : []));
}

/**
 * The file a Related Docs destination names: repository relative, or absolute for an absolute link
 * (`/x`, `C:/x`). External and same-document links name no file.
 */
export function relatedDocsPath(destination: string): string | undefined {
  const classified = classifyLinkDestination(destination);
  if (classified.kind !== "local") return undefined;
  return resolveRelatedDocsLink(destination) ?? classified.path;
}

/**
 * A trailing line designation: a line and column `:N:M`, or a comma list whose items are each a line
 * `N` or a range `N-M` (`:N`, `:N-M`, `:7,79,231`, `:3,5-7`). A list holding whitespace, a column or
 * an empty item is not one. @req FR-NODE-293 AC-5 AC-6
 */
const LINE_SUFFIX = /:(?:\d+:\d+|\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)$/;

/**
 * The spellings a local reference may take, written once for every message and tool description that
 * names them. @req FR-NODE-293 AC-7
 */
export const LOCAL_REFERENCE_FORMS =
  "`path`, `path:N`, `path:N-M`, `path:N,M,...` (each item a line N or a range N-M) or `path:N:M`, each optionally followed by `#` and an anchor such as a test title";

/**
 * `reference` without a trailing line designation. The one rule for what a line designation is:
 * Trace Link and Verification Evidence references both pass through it, because two copies of it
 * drifted — the evidence copy never learned `:N-M`, so `Foo.java:44-46` was looked up as a file of
 * that name and refused as missing. Whether the lines exist is not judged here or anywhere (FR-NODE-206
 * AC-5), so a reversed, zero or out-of-range span leaves the same file a single line would.
 * @req FR-NODE-293 AC-1 AC-2 AC-4
 */
export function withoutLineDesignation(reference: string): string {
  return reference.replace(LINE_SUFFIX, "");
}
/** One pair of backticks around the whole reference, holding no backtick inside. */
const ENCLOSING_BACKTICKS = /^`([^`]+)`$/;

/**
 * `reference` without one pair of backticks enclosing it whole. Rules §22.1 and §22.4 write a local
 * file as inline code, and the resolver looked for a file whose name began and ended with a backtick.
 * Only a single pair around the whole part counts: a code span inside prose, a lone backtick or a
 * double-backtick span is left as written, and so is a pair around only whitespace, which would
 * otherwise name the project root.
 * @req FR-NODE-296 AC-1 AC-3 AC-4
 */
export function withoutEnclosingBackticks(reference: string): string {
  const trimmed = reference.trim();
  const inside = ENCLOSING_BACKTICKS.exec(trimmed)?.[1]?.trim();
  return inside ? inside : trimmed;
}
/** A reference that names a file: one token, an extension, no whitespace. */
const REPOSITORY_PATH = /^[A-Za-z0-9_.@/-]+\.[A-Za-z0-9]+$/;

/**
 * The same shape with letters, digits and marks of any script in the name, so `docs/결정/01.결정.md`
 * is a path as `docs/a.md` is. Its extension has to hold a letter, because a numbered id in another
 * script (`작업-3.1`) was never read as a file and widening the name must not start reading it as
 * one; the ASCII rule above keeps `tool.1` a file as before.
 * @req FR-NODE-322 AC-1 AC-2
 */
const NON_ASCII_REPOSITORY_PATH = /^[\p{L}\p{M}\p{N}_.@/-]+\.(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]+$/u;

/**
 * FR-NODE-206 — the file one `;`-separated part of a Trace Link reference names, repository relative.
 *
 * Those rows went unread by `links check` whatever they said, which is how a source edit could move a
 * line out from under a designation with nothing reddening. They were not unread altogether: the
 * `traceReference` filter keys on the cell whole, suffix and all, so a suffixed row answered its own
 * exact spelling and nothing else — dropping the suffix put 73 requirements within reach of the path
 * they always named, and cost no row the reference it had. The reference field is not always a path:
 * it also holds a task id, a requirement id and a sentence, so a candidate has to look like a file
 * before it is resolved as one — an extension is what separates `read.ts` from `T-PH001-02`.
 *
 * The line suffix goes before the path does, by the same rule release readiness applies to the
 * Verification Evidence reference, because what this reports is whether the path resolves and not
 * whether the line still holds what the row describes. Resolution is exact from the workspace root and never by basename:
 * falling back to a basename search silently resolved twenty designations at a path no branch has
 * ever held onto a different file and scored them fresh.
 */
export function traceReferencePath(part: string): string | undefined {
  const candidate = withoutLineDesignation(withoutEnclosingBackticks(part).replace(/#.*$/, ""));
  return REPOSITORY_PATH.test(candidate) || NON_ASCII_REPOSITORY_PATH.test(candidate) ? candidate : undefined;
}

/** The files a Trace Link of a type other than Requirement names. */
export function traceLinkPaths(trace: TraceLink): string[] {
  if (trace.type === "Requirement") return [];
  return trace.reference.split(";").flatMap((part) => {
    const referenced = traceReferencePath(part);
    return referenced === undefined ? [] : [referenced];
  });
}

/** The path one part of a reference cell names, as written, and where it starts in that part. */
export interface WrittenPath {
  text: string;
  at: number;
}

/** {@link traceReferencePath} with its place in the part. */
export function writtenTracePath(part: string): WrittenPath | undefined {
  const text = traceReferencePath(part);
  return text === undefined ? undefined : { text, at: part.indexOf(text) };
}

/**
 * A reference cell, given as its `;`-separated parts, with each path `rename` answers for replaced.
 * Backticks, line designations, anchors and the other parts stay as written. The one rewriter of paths
 * in a reference cell. @req FR-NODE-232 AC-6, FR-NODE-335 AC-4
 */
export function renameReferencePaths(
  parts: readonly string[],
  pathIn: (part: string) => WrittenPath | undefined,
  rename: (text: string) => string | undefined
): string {
  return parts
    .map((part) => {
      const written = pathIn(part);
      const renamed = written && rename(written.text);
      return written && renamed !== undefined ? `${part.slice(0, written.at)}${renamed}${part.slice(written.at + written.text.length)}` : part;
    })
    .join(";");
}

/** Every file reference of the requirement: its Related Docs files and its Trace Link paths. */
export function fileReferences(record: RequirementRecord): FileReference[] {
  const related = relatedDocsDestinations(record).flatMap((destination) => {
    const target = relatedDocsPath(destination);
    return target === undefined ? [] : [{ requirementId: record.id, source: "related-docs" as const, reference: destination, path: target }];
  });
  const traced = record.traceLinks.flatMap((trace) =>
    traceLinkPaths(trace).map((target) => ({
      requirementId: record.id,
      source: "trace" as const,
      reference: trace.reference,
      path: path.posix.normalize(target)
    }))
  );
  return [...related, ...traced];
}
