/** Temporary: do two canary trees hold the same files, the same parsed JSON and the same decoded ledger rows? */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { tableFromIPC } from "apache-arrow";
import initializeParquet, { readParquet } from "parquet-wasm/esm";
import { normalize } from "./src/read-parquet";

const [left, right] = [process.argv[2]!, process.argv[3]!];
await initializeParquet();

function files(root: string, relative = ""): string[] {
  return readdirSync(join(root, relative), { withFileTypes: true }).flatMap((entry) => {
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    return entry.isDirectory() ? files(root, name) : [name];
  });
}

const RAW = /[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}(?=\.parquet)/g;
/** Values that are the clock at the write, or a hash over it; rows are compared decoded instead. */
const WRITE_TIME = new Set(["file_id", "written_at_ms", "file_sha256"]);
const stable = (value: unknown): string => JSON.stringify(value, (_key, held) =>
  held && typeof held === "object" && !Array.isArray(held)
    ? Object.fromEntries(Object.entries(held).filter(([name]) => !WRITE_TIME.has(name)).sort(([a], [b]) => a.localeCompare(b))) : held);
const settled = (value: unknown): unknown => JSON.parse(stable(value));

function parquet(path: string) {
  const table = tableFromIPC(readParquet(readFileSync(path)).intoIPCStream());
  return {
    fields: table.schema.fields.map((field) => `${field.name}:${field.type}:${field.nullable}`),
    rows: table.toArray().map((value) => normalize(value)),
  };
}

/** Files under one normalized name, decoded together: raw names hold the time of their write. */
function held(root: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const name of files(root)) {
    const key = name.replace(RAW, "<write>");
    found.set(key, [...(found.get(key) ?? []), name]);
  }
  return found;
}

const differences: string[] = [];
const orders: string[] = [];
let compared = 0;
const a = held(left);
const b = held(right);
for (const key of new Set([...a.keys(), ...b.keys()])) {
  const ours = a.get(key);
  const theirs = b.get(key);
  if (!ours || !theirs || ours.length !== theirs.length) {
    differences.push(`files ${key}: ${ours?.length ?? 0} left, ${theirs?.length ?? 0} right`);
    continue;
  }
  compared += ours.length;
  if (key.endsWith(".parquet")) {
    const decode = (root: string, names: string[]) => {
      const tables = names.map((name) => parquet(join(root, name)));
      return {
        fields: [...new Set(tables.map((table) => stable(table.fields)))].sort(),
        rows: tables.flatMap((table) => table.rows.map(stable)),
      };
    };
    const [x, y] = [decode(left, ours), decode(right, theirs)];
    if (!isDeepStrictEqual(x.fields, y.fields)) differences.push(`columns ${key}: ${x.fields} != ${y.fields}`);
    if (!isDeepStrictEqual(x.rows, y.rows) && ours.length === 1) orders.push(key);
    x.rows.sort();
    y.rows.sort();
    if (!isDeepStrictEqual(x.rows, y.rows)) {
      const gone = x.rows.filter((row) => !y.rows.includes(row)).slice(0, 2);
      const added = y.rows.filter((row) => !x.rows.includes(row)).slice(0, 2);
      differences.push(`rows ${key} (${x.rows.length} vs ${y.rows.length}):\n  left  ${gone.join("\n  left  ")}\n  right ${added.join("\n  right ")}`);
    }
    continue;
  }
  const [x, y] = [ours[0]!, theirs[0]!].map((name, side) => readFileSync(join(side ? right : left, name)));
  if (key.endsWith(".json")) {
    const parse = (bytes: Buffer) => JSON.parse(bytes.toString("utf8").replace(RAW, "<write>"));
    const [p, q] = [settled(parse(x!)), settled(parse(y!))];
    if (!isDeepStrictEqual(p, q)) differences.push(`json ${key}:\n  left  ${stable(p).slice(0, 600)}\n  right ${stable(q).slice(0, 600)}\n  first: ${firstDifference(p, q, "")}`);
  } else if (!x!.equals(y!)) {
    differences.push(`bytes ${key}`);
  }
}

function firstDifference(x: unknown, y: unknown, path: string): string {
  if (isDeepStrictEqual(x, y)) return "";
  if (x && y && typeof x === "object" && typeof y === "object") {
    for (const name of new Set([...Object.keys(x), ...Object.keys(y)])) {
      const found = firstDifference((x as Record<string, unknown>)[name], (y as Record<string, unknown>)[name], `${path}/${name}`);
      if (found) return found;
    }
  }
  return `${path}: ${stable(x)?.slice(0, 200)} != ${stable(y)?.slice(0, 200)}`;
}

console.log(`compared ${compared} files under ${a.size} names; ${differences.length} differences; row order differs in ${orders.length}: ${orders.join(" ")}`);
for (const difference of differences) console.log(difference);
process.exit(differences.length === 0 && compared > 0 ? 0 : 1);
