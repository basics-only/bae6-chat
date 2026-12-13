import assert from "node:assert/strict";
import { appendFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { CORPUS_ROOT, corpusProblems, loadOrg, MAX_DATASET_ROWS } from "./index.ts";

const org = loadOrg();
const copies: string[] = [];
const copy = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "corpus-"));
  cpSync(CORPUS_ROOT, dir, { recursive: true });
  copies.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of copies.splice(0)) rmSync(dir, { recursive: true });
});

describe("larkspur corpus", () => {
  it("has a bounded, personal-data-free file for every document and dataset", () => {
    assert.deepEqual(corpusProblems(org), []);
  });

  it("reports a document resource with no file", () => {
    const root = copy();
    rmSync(join(root, "documents/hr-policies.md"));
    assert.match(corpusProblems(org, root).join(), /document:hr-policies has no file/);
  });

  it("reports a file no resource owns", () => {
    const root = copy();
    writeFileSync(join(root, "documents/stray.md"), "# Stray\n");
    assert.match(corpusProblems(org, root).join(), /stray\.md has no resource/);
  });

  it("reports a real-looking email address", () => {
    const root = copy();
    appendFileSync(join(root, "documents/hr-policies.md"), "\nWrite to jane.doe@gmail.com\n");
    assert.match(corpusProblems(org, root).join(), /non-test email/);
  });

  it("reports a phone number", () => {
    const root = copy();
    appendFileSync(join(root, "documents/it-runbooks.md"), "\nCall 555-123-4567\n");
    assert.match(corpusProblems(org, root).join(), /phone number/);
  });

  it("reports a ragged csv row", () => {
    const root = copy();
    appendFileSync(join(root, "datasets/enrollment.csv"), "2027-spring,cs\n");
    assert.match(
      corpusProblems(org, root).join(),
      /enrollment\.csv line \d+ has the wrong column count/,
    );
  });

  it("reports a dataset with too many rows", () => {
    const root = copy();
    appendFileSync(join(root, "datasets/enrollment.csv"), "t,u,l,1\n".repeat(MAX_DATASET_ROWS));
    assert.match(corpusProblems(org, root).join(), /more than 500 rows/);
  });
});
