import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  lstatSync, readFileSync, readdirSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { AppConfigJsonSchema } from "@idhazh/common-contracts/schemas/app-config";
import { PublicationInventoryDefaults, PublicationInventoryJsonSchema } from "@idhazh/common-contracts/schemas/publication-inventory";
import { PublishedLedgerColumns } from "@idhazh/common-contracts/schemas/published-ledger-columns";
import { PLANNER_ROW_SCHEMA_VERSIONS } from "@idhazh/common-contracts/schemas/envelope";
import {
  PLANNER_FILE_VALIDATION_VERSION,
  type PlannerFileValidationRequest,
} from "@idhazh/common-contracts/schemas/planner-file-validation";
import {
  decodeParquetTable, parquetFieldMismatch, parquetHistoricalFieldMismatch,
  readLedgerParquetEnvelope, validatePlannerFiles, writeAtomically,
  type LogicalField, type LogicalType,
} from "@idhazh/ledger-file-writer";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const BYTES_PER_MEGABYTE = 1024 * 1024;
type JsonRecord = Record<string, unknown>;
type InventoryEntry = {
  root: "public";
  path: string;
  bytes: number;
  items: number;
};
type Inventory = {
  version: string;
  changelog: readonly { version: string; change: string }[];
  dates: string[];
  entries: InventoryEntry[];
  total_bytes: number;
  total_items: number;
};
type PublishedType = {
  kind: "scalar" | "list" | "struct";
  nullable: boolean;
  columnType: boolean;
  scalar?: "string" | "int64" | "float64" | "bool";
  itemNullable?: boolean;
  itemType?: PublishedType;
  fields?: readonly PublishedField[];
};
type PublishedField = { name: string; nullable: boolean; type: PublishedType };
type PublishedContract = {
  schemaVersion: string;
  identityColumns: readonly { name: string; version: string }[];
  fields: readonly PublishedField[];
};
type PublishedLayout = { envelopeVersion: string; fields: readonly PublishedField[] };
type HostLayouts = {
  hardwareVersion: string;
  fingerprintVersion: string;
  modelFields: readonly string[];
  legacyCpuFields: readonly string[];
  retiredClockField: string;
  layouts: Readonly<Record<string, readonly PublishedField[]>>;
};
type TaskPerformanceLayouts = { layouts: readonly PublishedLayout[] };
type FileInfo = { absolutePath: string; relativePath: string; bytes: number };
type LedgerCatalogEntry = ReturnType<typeof parseLedgerCatalog>["entries"][number];

const ajv = new Ajv2020({
  allErrors: true, strict: false, useDefaults: true, unicodeRegExp: false,
});
addFormats(ajv);
const validateAppConfig = ajv.compile(AppConfigJsonSchema);
const validatePublicationInventory = ajv.compile(PublicationInventoryJsonSchema);
const compareText = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;

function fail(message: string, cause?: unknown): Error {
  return new Error(message, cause === undefined ? undefined : { cause });
}

function parseJsonFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw fail(`Unable to read JSON file ${path}`, error);
  }
}

function parseObject(value: unknown, label: string): JsonRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw fail(`${label} must be a JSON object`);
  }
  return value as JsonRecord;
}

function validateWithSchema(
  validate: ReturnType<typeof ajv.compile>,
  value: unknown,
  label: string,
): void {
  if (validate(value)) return;
  const issues = validate.errors?.map((error) =>
    `${error.instancePath || "/"} ${error.message ?? "is invalid"}`,
  ).join("; ");
  throw fail(`${label} failed schema validation: ${issues ?? "unknown validation error"}`);
}

function walkBuiltSite(directory: string, root: string, output: FileInfo[]): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = join(directory, entry.name);
    const stat = lstatSync(absolutePath);
    if (stat.isSymbolicLink()) throw fail(`Published site contains a symbolic link: ${absolutePath}`);
    if (stat.isDirectory()) {
      walkBuiltSite(absolutePath, root, output);
      continue;
    }
    if (!stat.isFile()) throw fail(`Published site contains an unsupported filesystem entry: ${absolutePath}`);
    output.push({
      absolutePath,
      relativePath: relative(root, absolutePath).split(sep).join("/"),
      bytes: stat.size,
    });
  }
}

function utcDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function digestDate(relativePath: string): string | undefined {
  const match = /^digest\/(\d{4})\/(\d{2})\/(\d{2})\/digest\.json$/.exec(relativePath);
  if (!match) return undefined;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  if (!utcDate(date)) throw fail(`Digest path contains an invalid UTC date: ${relativePath}`);
  return date;
}

function buildInventory(files: readonly FileInfo[]): Inventory {
  const entries: InventoryEntry[] = [];
  const dates = new Set<string>();
  let totalItems = 0;
  let totalBytes = 0;

  for (const file of files) {
    const entry: InventoryEntry = {
      root: "public",
      path: file.relativePath,
      bytes: file.bytes,
      items: 0,
    };
    const date = digestDate(file.relativePath);
    if (date) {
      const digest = parseObject(parseJsonFile(file.absolutePath), file.relativePath);
      if (digest.date !== date) {
        throw fail(`Digest date does not match its published path: ${file.relativePath}`);
      }
      if (!Array.isArray(digest.items)) {
        throw fail(`Digest items must be an array: ${file.relativePath}`);
      }
      entry.items = digest.items.length;
      totalItems += digest.items.length;
      dates.add(date);
    }
    entries.push(entry);
    totalBytes += file.bytes;
  }

  entries.sort((left, right) => compareText(left.root, right.root) || compareText(left.path, right.path));
  const inventory: Inventory = {
    version: PublicationInventoryDefaults.version,
    changelog: PublicationInventoryDefaults.changelog,
    dates: [...dates].sort().reverse(),
    entries,
    total_bytes: totalBytes,
    total_items: totalItems,
  };
  validateWithSchema(validatePublicationInventory, inventory, "Publication inventory");
  validateInventoryInvariants(inventory);
  return inventory;
}

function validateInventoryInvariants(inventory: Inventory): void {
  const paths = new Set<string>();
  let bytes = 0;
  let items = 0;
  let previousPath = "";
  const dates = new Set<string>();

  for (const date of inventory.dates) {
    if (!utcDate(date) || dates.has(date)) throw fail(`Publication inventory has an invalid or duplicate date: ${date}`);
    dates.add(date);
  }
  for (const entry of inventory.entries) {
    if (entry.root !== "public" || entry.path.startsWith("/") || entry.path.includes("\\")) {
      throw fail(`Publication inventory has an invalid path: ${entry.path}`);
    }
    if (paths.has(entry.path)) throw fail(`Publication inventory contains a duplicate path: ${entry.path}`);
    if (compareText(entry.path, previousPath) < 0) throw fail("Publication inventory entries are not sorted");
    previousPath = entry.path;
    paths.add(entry.path);
    bytes += entry.bytes;
    items += entry.items;
  }
  if (bytes !== inventory.total_bytes || items !== inventory.total_items) {
    throw fail("Publication inventory totals do not match its entries");
  }
  if (inventory.dates.some((date, index) => index > 0 && inventory.dates[index - 1]! < date)) {
    throw fail("Publication inventory dates are not sorted newest first");
  }
  if (!inventory.changelog.length || inventory.changelog[0]?.version !== inventory.version) {
    throw fail("Publication inventory version does not match its newest changelog entry");
  }
  const pathsInInventory = new Set(inventory.entries.map((entry) => entry.path));
  const digestDates = new Set(
    inventory.entries.map((entry) => digestDate(entry.path)).filter((date): date is string => date !== undefined),
  );
  if (digestDates.size !== dates.size || [...dates].some((date) => !digestDates.has(date))) {
    throw fail("Publication inventory dates do not match its digest entries");
  }
  for (const entry of inventory.entries) {
    if (entry.path === "publication.json") throw fail("Publication inventory cannot include itself");
    const date = digestDate(entry.path);
    if (entry.items > 0 && date === undefined) {
      throw fail(`Only a published digest can count items: ${entry.path}`);
    }
  }
  for (const date of dates) {
    const path = `digest/${date.replaceAll("-", "/")}/digest.json`;
    if (!pathsInInventory.has(path)) throw fail(`Publication inventory is missing ${path}`);
  }
}

function readPageConfig(repositoryRoot: string): JsonRecord {
  const path = join(repositoryRoot, "config", "idhazh.json");
  const config = parseObject(parseJsonFile(path), "App config");
  validateWithSchema(validateAppConfig, config, "App config");
  return config;
}

function getSiteLimits(config: JsonRecord): { budgetMb: number; capMb: number } {
  const retention = parseObject(config.retention, "App config retention");
  const budgetMb = retention.site_budget_mb;
  const capMb = retention.pages_hard_cap_mb;
  if (typeof budgetMb !== "number" || typeof capMb !== "number" || budgetMb <= 0 || capMb <= 0) {
    throw fail("App config retention must define positive site_budget_mb and pages_hard_cap_mb values");
  }
  return { budgetMb, capMb };
}

function typeToLogical(type: PublishedType): LogicalType {
  if (type.kind === "scalar") {
    if (!type.scalar) throw fail("Published ledger scalar type is missing its scalar kind");
    return {
      kind: "scalar",
      scalar: type.scalar,
      nullable: type.nullable,
    };
  }
  if (type.kind === "list") {
    if (!type.itemType) throw fail("Published ledger list type is missing its item type");
    return {
      kind: "list",
      nullable: type.nullable,
      itemNullable: type.itemNullable ?? false,
      itemType: typeToLogical(type.itemType),
    };
  }
  if (!type.fields) throw fail("Published ledger struct type is missing its fields");
  return {
    kind: "struct",
    nullable: type.nullable,
    fields: fieldsToLogical(type.fields),
  };
}

function fieldsToLogical(fields: readonly PublishedField[]): LogicalField[] {
  return fields.map((field) => ({
    name: field.name,
    nullable: field.nullable,
    type: typeToLogical(field.type),
  }));
}

function fieldsForEnvelope(contract: PublishedContract, envelopeVersion: string): PublishedField[] {
  const addedIn = new Map(
    contract.identityColumns
      .filter((column) => column.version !== "")
      .map((column) => [column.name, column.version]),
  );
  return contract.fields.filter((field) => {
    const version = addedIn.get(field.name);
    return version === undefined || version <= envelopeVersion;
  });
}

function hostLayoutKey(version: string, names: ReadonlySet<string>, host: HostLayouts): string {
  const legacyCpu = host.legacyCpuFields.some((name) => names.has(name));
  const historical = legacyCpu || host.modelFields.some((name) => names.has(name));
  const retiredClock = version === host.hardwareVersion && names.has(host.retiredClockField);
  return `${Number(historical)}:${Number(legacyCpu)}:${Number(retiredClock)}`;
}

function checkParquetFields(
  file: FileInfo,
  ledger: string,
  schemaVersion: string | null,
  expectedFields: readonly PublishedField[],
  historical: boolean,
): void {
  const bytes = readFileSync(file.absolutePath);
  const envelope = readLedgerParquetEnvelope(bytes, fail);
  if (envelope.ledger !== ledger) {
    throw fail(`Ledger identity does not match the published path: ${file.relativePath}`);
  }
  const table = decodeParquetTable(bytes, fail);
  if (schemaVersion !== null && envelope.row_schema_version !== schemaVersion) {
    throw fail(`Schema version does not match the selected published layout: ${file.relativePath}`);
  }
  const actual = table.schema.fields;
  const actualByName = new Map(actual.map((field) => [field.name, field]));
  const compatibleFields = expectedFields.map((field) => {
    const stored = actualByName.get(field.name);
    if (stored !== undefined && field.nullable && !stored.nullable) {
      return { ...field, nullable: false, type: { ...field.type, nullable: false } };
    }
    return field;
  });
  const expected = fieldsToLogical(compatibleFields);
  const mismatch = historical
    ? checkHistoricalFields(actual, compatibleFields, file.relativePath)
    : parquetFieldMismatch(actual, expected);
  if (mismatch) throw fail(`${file.relativePath}: ${mismatch}`);
}

function checkHistoricalFields(
  actual: readonly import("apache-arrow").Field[],
  expected: readonly PublishedField[],
  filePath: string,
): string | undefined {
  if (new Set(actual.map((field) => field.name)).size !== actual.length) {
    return "Parquet columns repeat a name";
  }
  const physical = new Map(actual.map((field) => [field.name, field]));
  for (const descriptor of expected) {
    const field: LogicalField = {
      name: descriptor.name,
      nullable: descriptor.nullable,
      type: typeToLogical(descriptor.type),
    };
    const stored = physical.get(field.name);
    if (!stored) continue;
    if (stored.nullable && !field.nullable) {
      return `${filePath}: Arrow nullability differs at ${field.name}`;
    }
    const compatibleField = field.nullable && !stored.nullable
      ? { ...field, nullable: false, type: { ...field.type, nullable: false } }
      : field;
    const mismatch = descriptor.type.columnType
      ? parquetFieldMismatch([stored], [compatibleField])
      : parquetHistoricalFieldMismatch(stored, compatibleField.type);
    if (mismatch) return `${filePath}: ${mismatch}`;
  }
  return undefined;
}

function findLedgerFiles(
  siteTree: string,
  catalog: readonly LedgerCatalogEntry[],
): Map<string, FileInfo[]> {
  const files: FileInfo[] = [];
  walkBuiltSite(siteTree, siteTree, files);
  const byLedger = new Map<string, FileInfo[]>();
  for (const entry of catalog) {
    const candidates = files.filter(({ relativePath }) =>
      (relativePath.startsWith(`state/compact/${entry.prefix}/`)
        || relativePath.startsWith(`state/raw/${entry.prefix}/`))
      && relativePath.endsWith(".parquet"),
    );
    byLedger.set(entry.name, candidates);
  }
  return byLedger;
}

function isPlannerLedger(name: string): name is keyof typeof PLANNER_ROW_SCHEMA_VERSIONS {
  return Object.hasOwn(PLANNER_ROW_SCHEMA_VERSIONS, name);
}

async function checkPublishedParquet(siteTree: string, repositoryRoot: string): Promise<void> {
  const catalogPath = join(repositoryRoot, "config", "ledgers.json");
  const parsedCatalog = parseLedgerCatalog(parseJsonFile(catalogPath));
  const catalog = parsedCatalog.entries.filter((entry) => entry.publish_to_data_explorer);
  const publishedNames = new Set(catalog.map((entry) => entry.name));
  const declaredNames: ReadonlySet<string> = new Set(PublishedLedgerColumns.publishedLedgers);
  if (
    publishedNames.size !== declaredNames.size
    || [...publishedNames].some((name) => !declaredNames.has(name))
  ) {
    throw fail("Published ledger column contracts do not match config/ledgers.json");
  }
  const filesByLedger = findLedgerFiles(siteTree, catalog);
  const plannerInputs: PlannerFileValidationRequest["files"] = [];
  for (const [ledger, files] of filesByLedger) {
    if (!isPlannerLedger(ledger)) continue;
    for (const file of files) {
      plannerInputs.push({
        ledger,
        path: relative(siteTree, file.absolutePath).split(sep).join("/"),
      });
    }
  }
  const plannerResult = plannerInputs.length > 0
    ? await validatePlannerFiles(siteTree, {
      version: PLANNER_FILE_VALIDATION_VERSION,
      files: plannerInputs,
    })
    : undefined;
  const plannerFailures = plannerResult?.files.filter((file) => file.status !== "valid") ?? [];
  if (plannerFailures.length > 0) {
    throw fail(`Planner Parquet validation failed: ${plannerFailures.map((file) => `${file.path}: ${file.reason}`).join("; ")}`);
  }

  const contracts = PublishedLedgerColumns.contracts as Readonly<Record<string, PublishedContract>>;
  const hostLayouts = PublishedLedgerColumns.host as HostLayouts;
  const taskLayouts = PublishedLedgerColumns.taskPerformance as TaskPerformanceLayouts;
  const checked: string[] = [];
  for (const [ledger, files] of filesByLedger) {
    if (isPlannerLedger(ledger) || files.length === 0) continue;
    const contract = contracts[ledger];
    if (!contract) throw fail(`No published-column contract is declared for ledger ${ledger}`);
    for (const file of files) {
      const bytes = readFileSync(file.absolutePath);
      const envelope = readLedgerParquetEnvelope(bytes, fail);
      const table = decodeParquetTable(bytes, fail);
      const actual = table.schema.fields;
      const names = new Set(actual.map((field) => field.name));
      const current = envelope.row_schema_version === contract.schemaVersion;
      if (ledger === "host-fingerprint") {
        const key = hostLayoutKey(envelope.row_schema_version, names, hostLayouts);
        const expected = hostLayouts.layouts[key];
        if (!expected) throw fail(`No host layout ${key} is declared for ${file.relativePath}`);
        const currentHost = envelope.row_schema_version === hostLayouts.hardwareVersion
          || envelope.row_schema_version === hostLayouts.fingerprintVersion;
        checkParquetFields(
          file, ledger,
          currentHost ? envelope.row_schema_version : null,
          currentHost ? expected : hostLayouts.layouts["1:1:1"] ?? expected,
          !currentHost,
        );
      } else if (ledger === "task-performance" && current) {
        const selected = taskLayouts.layouts.find((layout) =>
          layout.envelopeVersion === envelope.version
          && layout.fields.length === actual.length
          && layout.fields.every((field) => names.has(field.name)),
        );
        if (!selected) {
          throw fail(`No task-performance layout matches ${file.relativePath}`);
        }
        checkParquetFields(file, ledger, contract.schemaVersion, selected.fields, false);
      } else if (current) {
        checkParquetFields(
          file, ledger, contract.schemaVersion,
          fieldsForEnvelope(contract, envelope.version), false,
        );
      } else {
        checkParquetFields(file, ledger, null, contract.fields, true);
      }
      checked.push(file.relativePath);
    }
  }
  if (checked.length === 0 && plannerInputs.length === 0) {
    throw fail("Published site contains no registered Parquet ledgers");
  }
  console.log(`published-columns checked ${checked.length + plannerInputs.length} registered Parquet file(s)`);
}

function reportSiteWeight(
  files: readonly FileInfo[],
  inventory: Inventory,
  config: JsonRecord,
): void {
  const { budgetMb, capMb } = getSiteLimits(config);
  const sizeMb = inventory.total_bytes / BYTES_PER_MEGABYTE;
  const headroomMb = capMb - sizeMb;
  const byDirectory = new Map<string, number>();
  for (const file of files) {
    const directory = file.relativePath.split("/", 1)[0]!;
    byDirectory.set(directory, (byDirectory.get(directory) ?? 0) + file.bytes);
  }
  const largestDirectories = [...byDirectory]
    .sort(([leftName, leftBytes], [rightName, rightBytes]) =>
      rightBytes - leftBytes || compareText(leftName, rightName),
    )
    .slice(0, 6)
    .map(([name, bytes]) => `${name} ${(bytes / BYTES_PER_MEGABYTE).toFixed(1)} MB`)
    .join(", ");

  console.log(
    `site-weight ${inventory.total_bytes} bytes (${sizeMb.toFixed(1)} MB) in ${files.length} files; ` +
    `${headroomMb.toFixed(0)} MB left to the ${capMb} MB Pages cap; ` +
    `${inventory.total_items} published items across ${inventory.dates.length} UTC day(s)`,
  );
  if (largestDirectories) console.log(`site-weight by directory: ${largestDirectories}`);
  if (sizeMb > capMb) {
    throw fail(
      `Published site is ${sizeMb.toFixed(2)} MB, exceeding the ${capMb} MB Pages cap by ` +
      `${Math.abs(headroomMb).toFixed(2)} MB`,
    );
  }
  if (sizeMb > budgetMb) {
    console.warn(
      `::warning title=Published site approaching the Pages cap::published site is ` +
      `${sizeMb.toFixed(0)} MB, past the ${budgetMb} MB alarm point, with ` +
      `${headroomMb.toFixed(0)} MB left to the ${capMb} MB Pages cap`,
    );
  }
}

export async function checkBuiltSite(repositoryRoot = REPOSITORY_ROOT, siteTreePath = "frontend/build"): Promise<void> {
  const siteTree = isAbsolute(siteTreePath) ? siteTreePath : resolve(repositoryRoot, siteTreePath);
  const siteStat = lstatSync(siteTree);
  if (!siteStat.isDirectory() || siteStat.isSymbolicLink()) {
    throw fail(`Built site must be a real directory: ${siteTree}`);
  }

  const files: FileInfo[] = [];
  walkBuiltSite(siteTree, siteTree, files);
  if (files.length === 0) throw fail(`Built site is empty: ${siteTree}`);
  const inventory = buildInventory(files);
  const inventoryPath = `${siteTree}.publication.json`;
  await writeAtomically(inventoryPath, Buffer.from(`${JSON.stringify(inventory, null, 2)}\n`, "utf8"));
  const persistedInventory = parseObject(parseJsonFile(inventoryPath), "Published inventory") as Inventory;
  validateWithSchema(validatePublicationInventory, persistedInventory, "Published inventory");
  validateInventoryInvariants(persistedInventory);

  const config = readPageConfig(repositoryRoot);
  reportSiteWeight(files, persistedInventory, config);
  await checkPublishedParquet(siteTree, repositoryRoot);
}

function readCliValue(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw fail(`${name} requires a value`);
  return value;
}

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  const repositoryRoot = readCliValue(args, "--repository-root") ?? REPOSITORY_ROOT;
  const siteTree = readCliValue(args, "--site-tree") ?? "frontend/build";
  await checkBuiltSite(repositoryRoot, siteTree);
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  try {
    await runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
