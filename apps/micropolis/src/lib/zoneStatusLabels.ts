/**
 * Text labels mirrored from micropolis-engine's zone-query string indices
 * (see tool.cpp's idArray/doZoneStatus and text.h's STR202_* constants --
 * originally a classic Mac 'STR#202' resource, hence the 1-based indices).
 */

/** doZoneStatus's tileCategory is 1-based (tileCategory = i + 1); index 0 here is unused. */
const TILE_CATEGORY_LABELS: string[] = [
	'',
	'Clear',
	'Water',
	'Trees',
	'Rubble',
	'Flood',
	'Radioactive Waste',
	'Fire',
	'Road',
	'Power',
	'Rail',
	'Residential',
	'Commercial',
	'Industrial',
	'Port',
	'Airport',
	'Coal Power',
	'Fire Department',
	'Police Department',
	'Stadium',
	'Nuclear Power',
	'Draw Bridge',
	'Radar Dish',
	'Fountain',
	'Industrial',
	"49er's 38 Bears 3",
	'Draw Bridge',
	'Ur 238',
];

export function tileCategoryLabel(index: number): string {
	return TILE_CATEGORY_LABELS[index] ?? 'Unknown';
}

/**
 * getDensity()'s five stat categories (population density, land value, crime,
 * pollution, growth) all draw from one shared 20-entry string table, each at
 * its own sub-range; doZoneStatus sends it 1-based (getDensity() + 1).
 * Index 0 here is unused.
 */
const STATUS_LEVEL_LABELS: string[] = [
	'',
	'Low',
	'Medium',
	'High',
	'Very High',
	'Slum',
	'Lower Class',
	'Middle Class',
	'High Class',
	'Safe',
	'Light',
	'Moderate',
	'Dangerous',
	'None',
	'Moderate',
	'Heavy',
	'Very Heavy',
	'Declining',
	'Stable',
	'Slow Growth',
	'Fast Growth',
];

export function statusLevelLabel(index: number): string {
	return STATUS_LEVEL_LABELS[index] ?? 'Unknown';
}
