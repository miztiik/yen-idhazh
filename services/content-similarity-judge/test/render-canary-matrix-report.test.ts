/** Can an incomplete report disclose all cases without treating article text as markup? */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { AppearanceConfigSchema } from "@idhazh/common-contracts/config-files/appearance-config";
import { DEFAULT_CONFIG_DIR } from "../src/freeze-similarity-evaluation";
import { readMatrixInput } from "../src/read-canary-matrix";
import { renderCanaryMatrixReport } from "../src/render-canary-matrix-report";

test("an absent model remains not run and source text stays inert", async () => {
  const input = await readMatrixInput(DEFAULT_CONFIG_DIR, "a".repeat(40));
  input.cases[0]!.left = "<b>Summary text</b>";
  const appearance = AppearanceConfigSchema.parse(await Bun.file(join(DEFAULT_CONFIG_DIR, "appearance.json")).json());
  const page = renderCanaryMatrixReport(input, [], appearance, null);
  expect(page).toContain("Not enough evidence to rank the models");
  expect(page).toContain("Wrong YES: not measured");
  expect(page).not.toContain("0 wrong YES");
  expect(page).toContain("&lt;b&gt;Summary text&lt;/b&gt;");
  expect(page).not.toContain("<b>Summary text</b>");
  expect(page).toContain("default-src 'none'");
  const canaryCount = input.cases.filter(one => one.cohort === "canary").length;
  expect(page.match(/>Not run</gu)).toHaveLength(canaryCount * input.settings.models.length * 2);
  expect(page.match(/Read sources and case notes/gu)).toHaveLength(canaryCount);
});
