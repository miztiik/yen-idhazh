import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createImageRequest, imageJobId } from "../call-image-runtime";
import { sha256 } from "../declare-batch";
import { getModel, loadSettings, parsePromptTemplate, readHeadlineCatalog } from "../load-settings";
import { prepareBatch } from "../prepare-batch";
import { prepareHeadlineTrial } from "../prepare-headline-trial";

const roots: string[] = [];
const today = "2026-12-06";
const yesterday = "2026-12-05";
const now = new Date(`${today}T00:00:01Z`);
const settings = await loadSettings();
const first = { item_id: "policy-01", title: "New fare cap", source_name: "Local desk", summary: "The city capped the bus fare." };
const second = { ...first, item_id: "policy-02", title: "Clock change" };

async function localRoot() {
  const root = await mkdtemp(join(tmpdir(), "illustrator-intake-"));
  roots.push(root);
  return root;
}

async function writeDay(root: string, day: string, items: unknown[]) {
  const directory = join(root, day.slice(0, 4), day.slice(5, 7), day.slice(8));
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "digest.json"), JSON.stringify({ date: day, version: "2026-12-03", items }));
}

afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true }))); });

test("the pinned runtime's hex timestamp and sequence job ID can be polled as one route segment", () => {
  expect(imageJobId.safeParse("job_19bf7cf9b7c_00000001").success).toBe(true);
  expect(imageJobId.safeParse("job_19bf7cf9b7c_00000001/extra").success).toBe(false);
});

test("a short UTC edition falls back once, but explicit selection reads only the named edition in the requested order", async () => {
  const root = await localRoot();
  await writeDay(root, today, [first]);
  await writeDay(root, yesterday, [first, second]);
  const batch = await prepareBatch(settings, { digestRoot: root, now, count: 2 });
  expect(batch.digest?.day).toBe(yesterday);
  expect(batch.tasks.map(task => task.itemId)).toEqual(["policy-01", "policy-02"]);
  const selection = await prepareBatch(settings, {
    digestRoot: root, date: yesterday, itemIds: [second.item_id, first.item_id],
  });
  expect(selection.tasks.map(task => task.itemId)).toEqual(["policy-02", "policy-01"]);
  await expect(prepareBatch(settings, { digestRoot: root, date: today, itemIds: [second.item_id] })).rejects.toThrow("absent");
  await expect(prepareBatch(settings, { digestRoot: root, date: today, count: Number.NaN })).rejects.toThrow("between");
});

test("a configured profile changes the exact paired prompt but not the capped source excerpt or common seed", async () => {
  const root = await localRoot();
  const long = Array.from({ length: settings.batch.max_summary_words + 1 }, () => "fare").join(" ");
  await writeDay(root, today, [first, { ...second, summary: long }]);
  const batch = await prepareBatch(settings, { digestRoot: root, date: today, count: 2, promptProfile: "stick-figure" });
  const [short, task] = batch.tasks;
  expect(short?.excerpt).toBe(first.summary);
  expect(task?.sourceWords).toBe(settings.batch.max_summary_words + 1);
  expect(task?.excerptWords).toBe(settings.batch.max_summary_words);
  if (!task?.prompt) throw new Error("Expected a prepared prompt");
  expect(task.prompt.text).toContain("stick-figure");
  expect(task.prompt.sha256).toBe(sha256(task.prompt.text));
  const a1 = createImageRequest(task, getModel(settings, "flux-klein"), settings.limits);
  const a3 = createImageRequest(task, getModel(settings, "animagine-xl"), settings.limits);
  expect(a1.prompt).toBe(a3.prompt);
  expect(a1.seed).toBe(a3.seed);
  expect(a1.sample_params.sample_steps).not.toBe(a3.sample_params.sample_steps);
});

test("one random headline supplies the same prompt for every worker and a different seed for each image", async () => {
  const catalog = await readHeadlineCatalog(settings);
  const batch = prepareHeadlineTrial(catalog, settings, 2);
  const [one, two] = batch.tasks;
  if (!one?.prompt || !two?.prompt) throw new Error("The prepared trial has no prompt");
  expect(batch.requested).toBe(2);
  expect(one.itemId).toBe(two.itemId);
  expect(one.prompt.text).toContain("Choose a palette that fits the scene.");
  expect(one.prompt.text).toBe(two.prompt.text);
  expect(one.excerpt).toBeNull();
  expect(one.seed).not.toBe(two.seed);
  const requests = Object.values(settings.models).map(model => createImageRequest(one, model, settings.limits));
  expect(new Set(requests.map(request => request.prompt))).toEqual(new Set([one.prompt.text]));
  expect(new Set(requests.map(request => request.seed))).toEqual(new Set([one.seed]));
  expect(requests.every(request => request.batch_count === 1)).toBe(true);
  expect(() => prepareHeadlineTrial(catalog, settings, 0)).toThrow("whole number");
  expect(() => prepareHeadlineTrial(catalog, settings, settings.headline_trial.max_images + 1)).toThrow("whole number");
});

test("satire stays grounded in the selected excerpt, while held stories are not replaced", async () => {
  const root = await localRoot();
  await writeDay(root, today, [first, second]);
  const satire = {
    item_id: first.item_id, kind: "policy-satire", prompt: "policy-cartoon",
    scene: "A cartoon bus shelters under a giant fare cap", support: "capped the bus fare",
  };
  const batch = await prepareBatch(settings, {
    digestRoot: root, date: today, count: 2, briefs: [satire, { item_id: second.item_id, kind: "hold" }],
  });
  expect(batch.tasks.map(task => task.treatment)).toEqual(["policy-satire", "held"]);
  expect(batch.tasks[0]?.prompt?.text).toContain(satire.scene);
  expect(batch.tasks[1]?.prompt).toBeNull();
  await expect(prepareBatch(settings, {
    digestRoot: root, date: today, count: 1, briefs: [{ ...satire, support: "built a new bridge" }],
  })).rejects.toThrow("supported");
  expect(() => parsePromptTemplate("Illustrate {{scene}}", "illustration", settings.batch.max_prompt_bytes)).toThrow("placeholders");
});
