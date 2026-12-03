// @req OPS-NODE-004 AC-2, AC-3
// npm runs prepublishOnly for `npm publish` from this directory, before prepack builds HEAD.
// `npm pack` and `npm publish <tgz>` run no prepublishOnly, so neither reaches this check.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const SHOWN_FILES = 5;
const root = process.cwd();
const version = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;

function git(args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return result.status === 0 ? result.stdout : null;
}

function refuse(message) {
  process.stderr.write(`publish refused: ${message}\n`);
  process.exit(1);
}

if (git(["rev-parse", "--is-inside-work-tree"])?.trim() !== "true") {
  refuse(`${root} is not a git checkout, so the tag ${version} cannot be checked; publish the tarball packed from tag ${version} with npm publish <tgz>`);
}

const tags = (git(["tag", "--points-at", "HEAD"]) ?? "").split(/\r?\n/u);
if (!tags.includes(version)) {
  refuse(`HEAD does not carry the tag ${version} (the package.json version); check out tag ${version} and publish there, or publish the tarball packed from it with npm publish <tgz>`);
}

const status = git(["status", "--porcelain", "--untracked-files=no"]);
if (status === null) refuse(`git status failed in ${root}, so uncommitted changes cannot be ruled out; fix the checkout, then publish from tag ${version}`);
const changed = status
  .split(/\r?\n/u)
  .filter((line) => line.length > 3)
  .map((line) => line.slice(3));
if (changed.length > 0) {
  const shown = changed.slice(0, SHOWN_FILES).join(", ");
  const more = changed.length > SHOWN_FILES ? ` and ${changed.length - SHOWN_FILES} more` : "";
  refuse(`tracked files have uncommitted changes (${shown}${more}); commit or stash them, then publish from tag ${version}`);
}
