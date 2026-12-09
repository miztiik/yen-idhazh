/** Print the encoder preset selected by the committed cluster recipe. */
import { loadClusterRecipe, loadClusterSettings, resolveClusterConfig, SETTINGS_FILE } from "./load-cluster-settings";

if (import.meta.main) {
  try {
    const root = process.cwd();
    const settings = await loadClusterSettings(await resolveClusterConfig(root, SETTINGS_FILE));
    const recipe = await loadClusterRecipe(root, settings);
    console.log(recipe.encoder_preset_file);
  } catch {
    console.error("Cluster settings or recipe refused");
    process.exitCode = 1;
  }
}
