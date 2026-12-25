/** Print the encoder preset selected by the committed cluster recipe. */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadClusterRecipe, loadClusterSettings, resolveClusterConfig, SETTINGS_FILE } from "./load-cluster-settings";

if (import.meta.main) {
  try {
    const root = process.cwd();
    const settings = await loadClusterSettings(await resolveClusterConfig(root, SETTINGS_FILE));
    const recipe = await loadClusterRecipe(root, settings);
    process.stdout.write(`${recipe.encoder_preset_file}\n`);
  } catch {
    writeLogLine("Cluster settings or recipe refused");
    process.exitCode = 1;
  }
}
