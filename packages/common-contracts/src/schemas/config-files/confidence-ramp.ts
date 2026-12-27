/** Which hues does the confidence ramp draw, so no other palette in config/appearance.json may claim them? */
// The --band-high, --band-medium and --band-low values frontend/src/styles/tokens.css paints.
export const CONFIDENCE_RAMP = {
  light: ["#1a7f4b", "#8a6300", "#b4331f"],
  dark: ["#4bbd84", "#d6a743", "#f0836c"],
} as const;
