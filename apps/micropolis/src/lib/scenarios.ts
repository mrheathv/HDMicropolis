/**
 * Classic scenario definitions, reconstructed from the original engine and
 * UI data since the web port never wired Micropolis::loadScenario() up to
 * JS (only loadCity() -- a generic save-file loader -- was exposed):
 *
 *   - starting funds/date and the city file: fileio.cpp's loadScenario()
 *   - disaster countdown / scoring countdown: simulate.cpp's
 *     disasterWaitTable/scoreWaitTable (simLoadInit(), in ticks; 48
 *     ticks/year)
 *   - goal title/description text: the original UI's
 *     documentation/openlaszlo/resources/data/strings_en-US.xml
 *     (notice_50..notice_57)
 *
 * All of the per-tick machinery this drives (scenarioDisaster(),
 * doScenarioScore(), the MESSAGE_SCENARIO_WON/LOST messages) already runs
 * unconditionally in the compiled engine -- it just reads these same
 * already-exposed fields (scenario/disasterEvent/disasterWait/scoreType/
 * scoreWait) every tick. Setting them from JS after a plain loadCity() is
 * enough to arm the whole cascade; no WASM rebuild needed.
 */

export interface ScenarioDef {
	/** Matches the engine's Scenario enum key (module.Scenario[key]). */
	key:
		| 'SC_DULLSVILLE'
		| 'SC_SAN_FRANCISCO'
		| 'SC_HAMBURG'
		| 'SC_BERN'
		| 'SC_TOKYO'
		| 'SC_DETROIT'
		| 'SC_BOSTON'
		| 'SC_RIO';
	label: string;
	year: number;
	file: string;
	funds: number;
	/** Ticks until the scenario's own disaster fires (scenarioDisaster() in disasters.cpp). */
	disasterWaitTicks: number;
	/** Ticks until doScenarioScore() checks the win condition. */
	scoreWaitTicks: number;
	goalTitle: string;
	goalDescription: string;
}

function cityTimeFor(year: number): number {
	return (year - 1900) * 48 + 2;
}

export const SCENARIOS: ScenarioDef[] = [
	{
		key: 'SC_DULLSVILLE',
		label: 'Dullsville',
		year: 1900,
		file: '/cities/scenario_dullsville.cty',
		funds: 5000,
		disasterWaitTicks: 2,
		scoreWaitTicks: 30 * 48,
		goalTitle: 'DULLSVILLE, USA  1900',
		goalDescription:
			"Things haven't changed much around here in the last hundred years or so and the residents are beginning to get bored. They think Dullsville could be the next great city with the right leader.\n\nIt is your job to attract new growth and development, turning Dullsville into a Metropolis within 30 years.",
	},
	{
		key: 'SC_SAN_FRANCISCO',
		label: 'San Francisco',
		year: 1906,
		file: '/cities/scenario_san_francisco.cty',
		funds: 20000,
		disasterWaitTicks: 10,
		scoreWaitTicks: 5 * 48,
		goalTitle: 'SAN FRANCISCO, CA.  1906',
		goalDescription:
			'Damage from the earthquake was minor compared to that of the ensuing fires, which took days to control. 1500 people died.\n\nControlling the fires should be your initial concern. Then clear the rubble and start rebuilding. You have 5 years.',
	},
	{
		key: 'SC_HAMBURG',
		label: 'Hamburg',
		year: 1944,
		file: '/cities/scenario_hamburg.cty',
		funds: 20000,
		disasterWaitTicks: 4 * 10,
		scoreWaitTicks: 5 * 48,
		goalTitle: 'HAMBURG, GERMANY  1944',
		goalDescription:
			'Allied fire-bombing of German cities in WWII caused tremendous damage and loss of life. People living in the inner cities were at greatest risk.\n\nYou must control the firestorms during the bombing and then rebuild the city after the war. You have 5 years.',
	},
	{
		key: 'SC_BERN',
		label: 'Bern',
		year: 1965,
		file: '/cities/scenario_bern.cty',
		funds: 20000,
		disasterWaitTicks: 20,
		scoreWaitTicks: 10 * 48,
		goalTitle: 'BERN, SWITZERLAND  1965',
		goalDescription:
			'The roads here are becoming more congested every day, and the residents are upset. They demand that you do something about it.\n\nSome have suggested a mass transit system as the answer, but this would require major rezoning in the downtown area. You have 10 years.',
	},
	{
		key: 'SC_TOKYO',
		label: 'Tokyo',
		year: 1957,
		file: '/cities/scenario_tokyo.cty',
		funds: 20000,
		disasterWaitTicks: 3,
		scoreWaitTicks: 5 * 48,
		goalTitle: 'TOKYO, JAPAN  1957',
		goalDescription:
			'A large reptilian creature has been spotted heading for Tokyo bay. It seems to be attracted to the heavy levels of industrial pollution there.\n\nTry to control the fires, then rebuild the industrial center. You have 5 years.',
	},
	{
		key: 'SC_DETROIT',
		label: 'Detroit',
		year: 1972,
		file: '/cities/scenario_detroit.cty',
		funds: 20000,
		disasterWaitTicks: 5,
		scoreWaitTicks: 10 * 48,
		goalTitle: 'DETROIT, MI.  1972',
		goalDescription:
			'By 1970, competition from overseas and other economic factors pushed the once "automobile capital of the world" into recession. Plummeting land values and unemployment then increased crime in the inner-city to chronic levels.\n\nYou have 10 years to reduce crime and rebuild the industrial base of the city.',
	},
	{
		key: 'SC_BOSTON',
		label: 'Boston',
		year: 2010,
		file: '/cities/scenario_boston.cty',
		funds: 20000,
		disasterWaitTicks: 5,
		scoreWaitTicks: 5 * 48,
		goalTitle: 'BOSTON, MA.  2010',
		goalDescription:
			'A major meltdown is about to occur at one of the new downtown nuclear reactors. The area in the vicinity of the reactor will be severely contaminated by radiation, forcing you to restructure the city around it.\n\nYou have 5 years to get the situation under control.',
	},
	{
		key: 'SC_RIO',
		label: 'Rio de Janeiro',
		year: 2047,
		file: '/cities/scenario_rio_de_janeiro.cty',
		funds: 20000,
		disasterWaitTicks: 2 * 48,
		scoreWaitTicks: 10 * 48,
		goalTitle: 'RIO DE JANEIRO, BRAZIL  2047',
		goalDescription:
			'In the mid-21st century, the greenhouse effect raised global temperatures 6 degrees F. Polar icecaps melted and raised sea levels worldwide. Coastal areas were devastated by flood and erosion.\n\nYou have 10 years to turn this swamp back into a city again.',
	},
];

export function scenarioCityTime(def: ScenarioDef): number {
	return cityTimeFor(def.year);
}

export function scenarioByFile(file: string): ScenarioDef | undefined {
	return SCENARIOS.find((s) => s.file === file);
}
