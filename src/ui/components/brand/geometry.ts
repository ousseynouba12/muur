/**
 * MURIDEEN brand signature geometry — single source of truth shared by the React
 * components, the static SVG assets (`public/brand/*.svg`) and the app icon.
 *
 * 12 thin ellipses share one centre; each is rotated 15° from the previous one
 * (12 × 15° = 180°, a full symmetric bloom because an ellipse repeats every 180°).
 * Every loop stays at least `LOOP_RY` from the centre, so the central M sits in a
 * clear, uncrossed field and always reads as the dominant element.
 */
export const SIGNATURE_VIEWBOX = 200;
export const SIGNATURE_CENTER = SIGNATURE_VIEWBOX / 2;
export const LOOP_COUNT = 12;
export const LOOP_STEP_DEG = 15;
export const LOOP_RX = 92;
export const LOOP_RY = 34;

export const LOOP_ROTATIONS: readonly number[] = Array.from(
	{ length: LOOP_COUNT },
	(_, i) => i * LOOP_STEP_DEG,
);

/**
 * Geometric M, drawn as a filled path (no font dependency) and centred on (100,100):
 * 40 wide × 36 tall, ~4.5 unit stems, diagonals meeting at a V.
 */
export const MONOGRAM_PATH = "M80 118V82h6l14 22 14-22h6v36h-4.5V92.5L102.5 112h-5L84.5 92.5V118Z";
