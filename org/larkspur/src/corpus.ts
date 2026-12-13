import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Org } from "./types.ts";

export const MAX_DOCUMENT_BYTES = 16 * 1024;
export const MAX_DATASET_BYTES = 64 * 1024;
export const MAX_DATASET_ROWS = 500;
export const CORPUS_ROOT = fileURLToPath(new URL("../corpus/", import.meta.url));

const FOLDERS = { document: ["documents", ".md"], dataset: ["datasets", ".csv"] } as const;

const PERSONAL_DATA: [string, RegExp][] = [
  [
    "a non-test email address",
    /[\w.+-]+@(?!(?:[\w-]+\.)*(?:larkspur|contractor)\.test\b)[\w.-]+\.\w+/,
  ],
  ["a phone number", /\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/],
  ["a social security number", /\b\d{3}-\d{2}-\d{4}\b/],
];

export function corpusFiles(org: Org): Map<string, string> {
  const files = new Map<string, string>();
  for (const r of org.resources) {
    const folder = FOLDERS[r.type as keyof typeof FOLDERS];
    if (folder) files.set(`${folder[0]}/${r.id.slice(r.id.indexOf(":") + 1)}${folder[1]}`, r.id);
  }
  return files;
}

export function corpusProblems(org: Org, root: string = CORPUS_ROOT): string[] {
  const problems: string[] = [];
  const expected = corpusFiles(org);

  for (const [folder] of Object.values(FOLDERS)) {
    const dir = join(root, folder);
    for (const name of existsSync(dir) ? readdirSync(dir) : []) {
      if (!expected.has(`${folder}/${name}`)) problems.push(`${folder}/${name} has no resource`);
    }
  }

  for (const [path, resource] of expected) {
    const file = join(root, path);
    if (!existsSync(file)) {
      problems.push(`${resource} has no file ${path}`);
      continue;
    }
    const bytes = statSync(file).size;
    const text = readFileSync(file, "utf8");
    const isDataset = path.startsWith("datasets/");
    if (bytes > (isDataset ? MAX_DATASET_BYTES : MAX_DOCUMENT_BYTES)) {
      problems.push(`${path} is ${bytes} bytes, over the limit`);
    }
    for (const [label, pattern] of PERSONAL_DATA) {
      if (pattern.test(text)) problems.push(`${path} contains ${label}`);
    }
    if (isDataset) problems.push(...csvProblems(path, text));
    else if (!text.startsWith("# ")) problems.push(`${path} does not start with a heading`);
  }
  return problems;
}

function csvProblems(path: string, text: string): string[] {
  const rows = text.trimEnd().split("\n");
  const width = rows[0]?.split(",").length ?? 0;
  const problems: string[] = [];
  if (rows.length - 1 > MAX_DATASET_ROWS)
    problems.push(`${path} has more than ${MAX_DATASET_ROWS} rows`);
  if (text.includes('"')) problems.push(`${path} uses quoted fields`);
  rows.forEach((row, i) => {
    if (row.split(",").length !== width)
      problems.push(`${path} line ${i + 1} has the wrong column count`);
  });
  return problems;
}
