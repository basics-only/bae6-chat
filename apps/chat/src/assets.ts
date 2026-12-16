import { readdir, readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

export type Asset = { body: string; type: string };

const MODULE_FILE = /^[a-z0-9-]+\.ts$/;
const NOT_SERVED = /\.test\.ts$|^dom-setup\.ts$/;
const PROTOCOL_IMPORT = /from "@bae6-chat\/protocol"/g;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8",
};

const typeOf = (name: string) => TYPES[name.slice(name.lastIndexOf("."))] as string;

async function addPackage(assets: Map<string, Asset>, name: string, entry: string) {
  const dir = new URL("./", import.meta.resolve(entry));
  for (const file of await readdir(dir)) {
    if (!MODULE_FILE.test(file) || NOT_SERVED.test(file)) continue;
    const source = await readFile(new URL(file, dir), "utf8");
    assets.set(`/assets/${name}/${file}`, {
      body: stripTypeScriptTypes(source).replace(
        PROTOCOL_IMPORT,
        'from "/assets/protocol/index.ts"',
      ),
      type: typeOf(file),
    });
  }
}

/** Loads everything the browser may fetch once at startup, so requests never touch the filesystem. */
export async function loadAssets(): Promise<ReadonlyMap<string, Asset>> {
  const assets = new Map<string, Asset>();
  await addPackage(assets, "elements", "@bae6-chat/elements");
  await addPackage(assets, "protocol", "@bae6-chat/protocol");
  const publicDir = new URL("../public/", import.meta.url);
  for (const file of await readdir(publicDir)) {
    const route = file === "index.html" ? "/" : `/${file}`;
    assets.set(route, {
      body: await readFile(new URL(file, publicDir), "utf8"),
      type: typeOf(file),
    });
  }
  return assets;
}
