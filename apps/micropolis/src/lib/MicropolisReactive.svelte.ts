/**
 * Reactive façade over the Micropolis WASM engine: Embind callbacks update `$state`
 * here; UI and tooling import this module instead of touching `Micropolis` / heap views.
 *
 * Callbacks carry most context handlers need; use **peek** / **poke** / **memory** when you
 * must read authoritative WASM state, edit tiles, or scan linear map buffers.
 *
 * Attach once per shared simulator (`attach` / `detach` around the MicropolisView lifecycle).
 */

import type { EditingTool, GameLevel, Micropolis, JSCallback, ToolResult } from '../types/micropolisengine.d.js';
import type { MicropolisSimulator } from './MicropolisSimulator';
import { heapU16FromEmscriptenModule } from './wasm/heap';
import type { ScenarioDef } from './scenarios';
import { scenarioCityTime } from './scenarios';
import { playEngineSound } from './soundManager.svelte';

// --- Attached simulator (not exported; drives sync + optional actions) ---
let attachedSimulator = $state<MicropolisSimulator | null>(null);

function requireMicropolis(): Micropolis {
	const m = attachedSimulator?.micropolis;
	if (!m) {
		throw new Error('micropolisReactive: attach MicropolisSimulator before engine access');
	}
	return m;
}

// --- Reactive city / sim snapshot (callback-fed + syncFromEngine) ---
let totalFunds = $state(0);
let cityYear = $state(0);
let cityMonth = $state(0);
let cityName = $state('');
let cityFileName = $state('');
let demandR = $state(0);
let demandC = $state(0);
let demandI = $state(0);
let gameLevel = $state(0);
let simSpeed = $state(0);
let simPasses = $state(1);
let simPaused = $state(false);
/**
 * Index into MicropolisSimulator.keyFramesPerSecondValues/keyPassesValues
 * (0-8) -- the JS-side tick-rate throttle that keyboard shortcuts 1-9 and
 * micropolisCommands.ts's sim.set-speed-N already drive. Deliberately NOT
 * the engine's own Micropolis.simSpeed (0-3): nothing in the app ever calls
 * Micropolis.setSpeed() after city load, so that field sits frozen at
 * fileio.cpp's loadCity default (3, i.e. "don't skip cycles") forever --
 * nothing to adjust there. This mirror is the one real estate that changes.
 */
let gameSpeedIndex = $state(3);
let cityTax = $state(0);
let autoBudget = $state(true);
let autoBulldoze = $state(true);
let mapRevision = $state(0);
let mapCameraRevision = $state(0);
let budgetRevision = $state(0);
let evaluationRevision = $state(0);
let historyRevision = $state(0);

/** Last engine advisory (sendMessage). */
let messageIndex = $state(-1);
let messageX = $state(0);
let messageY = $state(0);
let messagePicture = $state(false);
let messageImportant = $state(false);
/** Bumped on every sendMessage call, even repeats of the same index -- lets consumers
 *  tell "a new occurrence of this message" apart from "still showing the last one". */
let messageRevision = $state(0);
/** Overrides messageText(messageIndex) for messages with no real engine
 *  index -- currently just a plain failed tool placement, which
 *  Micropolis::toolDown() (tool.cpp) itself has no message for either, so
 *  there's no MESSAGE_* constant to reuse. Lets that case still show in the
 *  same message bar as everything else instead of a separate UI element. */
let messageCustomText = $state<string | null>(null);

let budgetModalRequested = $state(false);

/** The scenario currently loaded (if any), tracked client-side since the
 *  engine's own scenario/startScenario plumbing is only driven from JS --
 *  see scenarios.ts's doc comment. Drives the goal modal and lets
 *  sendMessage() attribute MESSAGE_SCENARIO_WON/LOST to a specific scenario. */
let activeScenario = $state<ScenarioDef | null>(null);
let scenarioGoalOpen = $state(false);
let scenarioResult = $state<{ won: boolean; scenario: ScenarioDef } | null>(null);
let scenarioResultRevision = $state(0);

export type MicropolisZoneStatus =
	| { visible: false }
	| {
			visible: true;
			tileCategory: number;
			populationDensity: number;
			landValue: number;
			crimeRate: number;
			pollution: number;
			growthRate: number;
			x: number;
			y: number;
	  };

let zoneStatus = $state<MicropolisZoneStatus>({ visible: false });

/** Optional headline stats refreshed from the engine object (pull). */
let cityPop = $state(0);
let cityScore = $state(0);
let cityTime = $state(0);

function syncFromEngine(): void {
	const m = attachedSimulator?.micropolis;
	if (!m) return;
	totalFunds = m.totalFunds;
	cityYear = m.cityYear;
	cityMonth = m.cityMonth;
	cityName = m.cityName;
	cityFileName = m.cityFileName;
	gameLevel = (m.gameLevel as unknown as { value: number })?.value ?? Number(m.gameLevel as unknown);
	simSpeed = m.simSpeed;
	simPasses = m.simPasses;
	simPaused = m.simPaused;
	cityTax = m.cityTax;
	autoBudget = m.autoBudget;
	autoBulldoze = m.autoBulldoze;
	cityPop = m.cityPop;
	cityScore = m.cityScore;
	cityTime = m.cityTime;
}

/**
 * Embind callback object — pass to `new micropolisengine.JSCallback(...)`.
 * Singleton so the simulator always feeds the same reactive store.
 * (Embind adds ClassHandle methods on the wrapped object; plain TS class matches call surface.)
 */
let mapPanHandler = $state<((x: number, y: number) => void) | null>(null);

/**
 * Shared by the engine's own sendMessage callback below and by
 * poke.reportToolMessage() -- the latter is for feedback the engine itself
 * would send via toolDown() (NOT_ENOUGH_FUNDS/BULLDOZE_AREA_FIRST) if that
 * function were bound to JS, which it isn't; the frontend calls doTool()
 * directly and gets just a ToolResult code back. Routing both through this
 * one function means tool-placement feedback shows in the same message bar
 * as everything else, instead of a separate UI element.
 */
function applyEngineMessage(
	index: number,
	x: number,
	y: number,
	picture: boolean,
	important: boolean,
	customText: string | null = null
): void {
	messageIndex = index;
	messageX = x;
	messageY = y;
	messagePicture = picture;
	messageImportant = important;
	messageCustomText = customText;
	messageRevision++;

	// MESSAGE_SCENARIO_WON / MESSAGE_SCENARIO_LOST (see doScenarioScore()
	// in message.cpp). Only the lost case also gets a dedicated
	// didLoseGame callback -- doScenarioScore() never calls a won-game
	// equivalent (the engine's own doWinGame() is marked "may not be
	// called" and nothing invokes it) -- so this message is the one
	// reliable signal for both outcomes.
	if ((index === 47 || index === 48) && activeScenario) {
		scenarioResult = { won: index === 47, scenario: activeScenario };
		scenarioResultRevision++;
	}
}

class MicropolisReactiveCallback {
	autoGoto(_micropolis: Micropolis | null, _callbackVal: unknown, x: number, y: number, _message: string): void {
		mapPanHandler?.(x, y);
	}

	didGenerateMap(_micropolis: Micropolis | null, _callbackVal: unknown, _seed: number): void {
		syncFromEngine();
		mapRevision++;
	}

	didLoadCity(_micropolis: Micropolis | null, _callbackVal: unknown, _filename: string): void {
		syncFromEngine();
		mapRevision++;
	}

	didLoadScenario(_micropolis: Micropolis | null, _callbackVal: unknown, _name: string, _fname: string): void {
		syncFromEngine();
	}

	didLoseGame(_micropolis: Micropolis | null, _callbackVal: unknown): void {
		syncFromEngine();
	}

	didSaveCity(_micropolis: Micropolis | null, _callbackVal: unknown, _filename: string): void {
		syncFromEngine();
	}

	didTool(_micropolis: Micropolis | null, _callbackVal: unknown, _name: string, _x: number, _y: number): void {
		mapRevision++;
	}

	didWinGame(_micropolis: Micropolis | null, _callbackVal: unknown): void {
		syncFromEngine();
	}

	didntLoadCity(_micropolis: Micropolis | null, _callbackVal: unknown, _filename: string): void {
		/* keep prior snapshot */
	}

	didntSaveCity(_micropolis: Micropolis | null, _callbackVal: unknown, _filename: string): void {
		/* keep prior snapshot */
	}

	makeSound(
		_micropolis: Micropolis | null,
		_callbackVal: unknown,
		_channel: string,
		sound: string,
		_x: number,
		_y: number
	): void {
		playEngineSound(sound);
	}

	newGame(_micropolis: Micropolis | null, _callbackVal: unknown): void {
		syncFromEngine();
		mapRevision++;
	}

	saveCityAs(_micropolis: Micropolis | null, _callbackVal: unknown, _filename: string): void {
		syncFromEngine();
	}

	sendMessage(
		_micropolis: Micropolis | null,
		_callbackVal: unknown,
		index: number,
		x: number,
		y: number,
		picture: boolean,
		important: boolean
	): void {
		applyEngineMessage(index, x, y, picture, important);
	}

	showBudgetAndWait(_micropolis: Micropolis | null, _callbackVal: unknown): void {
		budgetModalRequested = true;
		budgetRevision++;
	}

	showZoneStatus(
		_micropolis: Micropolis | null,
		_callbackVal: unknown,
		tileCategoryIndex: number,
		populationDensityIndex: number,
		landValueIndex: number,
		crimeRateIndex: number,
		pollutionIndex: number,
		growthRateIndex: number,
		x: number,
		y: number
	): void {
		zoneStatus = {
			visible: true,
			tileCategory: tileCategoryIndex,
			populationDensity: populationDensityIndex,
			landValue: landValueIndex,
			crimeRate: crimeRateIndex,
			pollution: pollutionIndex,
			growthRate: growthRateIndex,
			x,
			y
		};
	}

	simulateRobots(_micropolis: Micropolis | null, _callbackVal: unknown): void {}

	simulateChurch(
		_micropolis: Micropolis | null,
		_callbackVal: unknown,
		_posX: number,
		_posY: number,
		_churchNumber: number
	): void {}

	startEarthquake(_micropolis: Micropolis | null, _callbackVal: unknown, _strength: number): void {
		mapRevision++;
	}

	startGame(_micropolis: Micropolis | null, _callbackVal: unknown): void {
		syncFromEngine();
	}

	startScenario(_micropolis: Micropolis | null, _callbackVal: unknown, _scenario: number): void {
		syncFromEngine();
	}

	updateBudget(_micropolis: Micropolis | null, _callbackVal: unknown): void {
		budgetRevision++;
	}

	updateCityName(_micropolis: Micropolis | null, _callbackVal: unknown, name: string): void {
		cityName = name;
	}

	updateDate(_micropolis: Micropolis | null, _callbackVal: unknown, year: number, month: number): void {
		cityYear = year;
		cityMonth = month;
	}

	updateDemand(_micropolis: Micropolis | null, _callbackVal: unknown, r: number, c: number, i: number): void {
		demandR = r;
		demandC = c;
		demandI = i;
	}

	updateEvaluation(_micropolis: Micropolis | null, _callbackVal: unknown): void {
		evaluationRevision++;
	}

	updateFunds(_micropolis: Micropolis | null, _callbackVal: unknown, funds: number): void {
		totalFunds = funds;
	}

	updateGameLevel(_micropolis: Micropolis | null, _callbackVal: unknown, level: number): void {
		gameLevel = level;
	}

	updateHistory(_micropolis: Micropolis | null, _callbackVal: unknown): void {
		historyRevision++;
	}

	updateMap(_micropolis: Micropolis | null, _callbackVal: unknown): void {
		mapRevision++;
	}

	updateOptions(_micropolis: Micropolis | null, _callbackVal: unknown): void {
		syncFromEngine();
	}

	updatePasses(_micropolis: Micropolis | null, _callbackVal: unknown, passes: number): void {
		simPasses = passes;
	}

	updatePaused(_micropolis: Micropolis | null, _callbackVal: unknown, paused: boolean): void {
		simPaused = paused;
	}

	updateSpeed(_micropolis: Micropolis | null, _callbackVal: unknown, speed: number): void {
		simSpeed = speed;
	}

	updateTaxRate(_micropolis: Micropolis | null, _callbackVal: unknown, tax: number): void {
		cityTax = tax;
	}

	delete(): void {}
}

const engineCallbackSingleton = new MicropolisReactiveCallback() as unknown as JSCallback;

/** Fresh scalar read from the live `Micropolis` object (authoritative vs reactive mirror). */
export interface MicropolisEnginePeekScalars {
	totalFunds: number;
	cityYear: number;
	cityMonth: number;
	cityTime: number;
	cityPop: number;
	cityScore: number;
	cityYes: number;
	cityClass: number;
	gameLevel: number;
	simSpeed: number;
	simPasses: number;
	simPaused: boolean;
	cityTax: number;
	mapSerial: number;
	trafficAverage: number;
	pollutionAverage: number;
	crimeAverage: number;
	landValueAverage: number;
	generatedCitySeed: number;
	resPop: number;
	comPop: number;
	indPop: number;
	cashFlow: number;
	poweredZoneCount: number;
	unpoweredZoneCount: number;
}

export interface MicropolisReactiveSnapshot {
	totalFunds: number;
	cityYear: number;
	cityMonth: number;
	cityName: string;
	cityFileName: string;
	demandR: number;
	demandC: number;
	demandI: number;
	gameLevel: number;
	simSpeed: number;
	gameSpeedIndex: number;
	simPasses: number;
	simPaused: boolean;
	cityTax: number;
	mapRevision: number;
	budgetRevision: number;
	evaluationRevision: number;
	historyRevision: number;
	messageIndex: number;
	messageX: number;
	messageY: number;
	messagePicture: boolean;
	messageImportant: boolean;
	budgetModalRequested: boolean;
	zoneStatus: MicropolisZoneStatus;
	cityPop: number;
	cityScore: number;
	cityTime: number;
	worldWidth: number;
	worldHeight: number;
}

function peekEngineScalars(): MicropolisEnginePeekScalars | null {
	const m = attachedSimulator?.micropolis;
	if (!m) return null;
	return {
		totalFunds: m.totalFunds,
		cityYear: m.cityYear,
		cityMonth: m.cityMonth,
		cityTime: m.cityTime,
		cityPop: m.cityPop,
		cityScore: m.cityScore,
		cityYes: m.cityYes,
		cityClass: (m.cityClass as unknown as { value: number })?.value ?? Number(m.cityClass as unknown),
		gameLevel: (m.gameLevel as unknown as { value: number })?.value ?? Number(m.gameLevel as unknown),
		simSpeed: m.simSpeed,
		simPasses: m.simPasses,
		simPaused: m.simPaused,
		cityTax: m.cityTax,
		mapSerial: m.mapSerial,
		trafficAverage: m.trafficAverage,
		pollutionAverage: m.pollutionAverage,
		crimeAverage: m.crimeAverage,
		landValueAverage: m.landValueAverage,
		generatedCitySeed: m.generatedCitySeed,
		resPop: m.resPop,
		comPop: m.comPop,
		indPop: m.indPop,
		cashFlow: m.cashFlow,
		poweredZoneCount: m.poweredZoneCount,
		unpoweredZoneCount: m.unpoweredZoneCount
	};
}

function memoryBounds(): { w: number; h: number } | null {
	const eng = attachedSimulator?.micropolisengine;
	if (!eng) return null;
	return { w: eng.WORLD_W as number, h: eng.WORLD_H as number };
}

function tileLinearIndex(x: number, y: number): number | null {
	const b = memoryBounds();
	if (!b) return null;
	if (x < 0 || y < 0 || x >= b.w || y >= b.h) return null;
	return y * b.w + x;
}

/** Shared by poke.resume() and poke.setGameSpeed() (picking a speed un-pauses). */
function resumeSim(): void {
	requireMicropolis().resume();
	attachedSimulator?.setPaused?.(false);
	syncFromEngine();
}

export const micropolisReactive = {
	get engineCallback(): JSCallback {
		return engineCallbackSingleton as JSCallback;
	},

	attach(sim: MicropolisSimulator): void {
		attachedSimulator = sim;
		// Guard against minimal test doubles (typed as MicropolisSimulator but
		// missing these fields/methods at runtime).
		gameSpeedIndex = sim.gameSpeed ?? 3;
		// MicropolisSimulator.setGameSpeed() is also called directly by
		// micropolisCommands.ts (keyboard shortcuts 1-9) -- that file is loaded
		// by a plain Node/tsx CLI entry point too, so it can't import this
		// Svelte-runes module itself. This hook is how a speed change made
		// there still reaches gameSpeedIndex, instead of the two staying out
		// of sync (see gameSpeedIndex's doc comment above).
		if (sim.onGameSpeedChange !== undefined) {
			sim.onGameSpeedChange = (index) => {
				gameSpeedIndex = index;
			};
		}
		syncFromEngine();
	},

	detach(): void {
		if (attachedSimulator?.onGameSpeedChange !== undefined) {
			attachedSimulator.onGameSpeedChange = null;
		}
		attachedSimulator = null;
	},

	syncFromEngine,

	/**
	 * Embind module (`WORLD_W`, `MapTileBits`, `EditingTool`, `Tiles`, …).
	 * Prefer callback context for UI; use this for tools and typed constants.
	 */
	get wasmModule(): MicropolisSimulator['micropolisengine'] | null {
		return attachedSimulator?.micropolisengine ?? null;
	},

	/**
	 * Direct WASM heap / layer views. Map and mop are the primary UI layers; `heapU16` is the
	 * full linear memory view — only touch word ranges you understand.
	 */
	memory: {
		get mapU16(): Uint16Array | null {
			return attachedSimulator?.mapData ?? null;
		},
		get mopU16(): Uint16Array | null {
			return attachedSimulator?.mopData ?? null;
		},
		get heapU16(): Uint16Array | null {
			const eng = attachedSimulator?.micropolisengine;
			return eng ? heapU16FromEmscriptenModule(eng) : null;
		},
		get mapWordLength(): number {
			const m = attachedSimulator?.micropolis;
			return m ? m.getMapSize() / 2 : 0;
		},
		get mopWordLength(): number {
			const m = attachedSimulator?.micropolis;
			return m ? m.getMopSize() / 2 : 0;
		},
		bounds: memoryBounds,
		tileLinearIndex,
		/** Byte addresses into linear WASM memory (for native tooling). */
		mapByteAddress(): number {
			return attachedSimulator?.micropolis?.getMapAddress() ?? 0;
		},
		mopByteAddress(): number {
			return attachedSimulator?.micropolis?.getMopAddress() ?? 0;
		}
	},

	/** Read-only accessors — synchronous pulls from the engine when callbacks are not enough. */
	peek: {
		scalars: peekEngineScalars,
		tile(x: number, y: number): number | null {
			const m = attachedSimulator?.micropolis;
			if (!m || tileLinearIndex(x, y) === null) return null;
			return m.getTile(x, y);
		}
	},

	/** Mutations through supported Embind APIs; bumps `mapRevision` when the map may change. */
	poke: {
		setTile(x: number, y: number, value: number): void {
			const m = requireMicropolis();
			if (tileLinearIndex(x, y) === null) return;
			m.setTile(x, y, value);
			mapRevision++;
		},
		setFunds(amount: number): void {
			requireMicropolis().setFunds(amount);
			syncFromEngine();
		},
		setCityTax(rate: number): void {
			requireMicropolis().setCityTax(rate);
			syncFromEngine();
		},
		setPasses(passes: number): void {
			requireMicropolis().setPasses(passes);
			syncFromEngine();
		},
		setSpeed(speed: number): void {
			requireMicropolis().setSpeed(speed);
			syncFromEngine();
		},
		setGameLevel(level: GameLevel): void {
			requireMicropolis().setGameLevel(level);
			syncFromEngine();
		},
		pause(): void {
			// Micropolis::pause() only sets simSpeed=0, which correctly freezes
			// the engine's own zone/traffic/growth simulation -- but our JS tick
			// loop (MicropolisSimulator's setInterval) doesn't read that at all,
			// and keeps calling animateTiles() every interval regardless, so
			// traffic lights/water/fire/power-blink all kept animating with the
			// city sitting there "Paused". Stop that loop too.
			requireMicropolis().pause();
			// attachedSimulator may be a minimal test double without this method
			// (only micropolis/micropolisengine/mapData/mopData) -- guard the call.
			attachedSimulator?.setPaused?.(true);
			syncFromEngine();
		},
		resume(): void {
			resumeSim();
		},
		/**
		 * JS-side tick-rate index (0-8), the one speed knob that actually
		 * changes anything today -- see the gameSpeedIndex doc comment above.
		 * Matches keyboard 1-9 (micropolisCommands.ts's sim.set-speed-N) and
		 * the classic Priority menu's behavior: picking a speed un-pauses.
		 */
		setGameSpeed(index: number): void {
			const clamped = Math.max(0, Math.min(8, Math.round(index)));
			attachedSimulator?.setGameSpeed?.(clamped);
			gameSpeedIndex = clamped;
			if (simPaused) resumeSim();
		},
		doTool(tool: EditingTool, x: number, y: number): ToolResult {
			const r = requireMicropolis().doTool(tool, x, y);
			mapRevision++;
			return r;
		},
		/**
		 * Mirrors what Micropolis::toolDown() (tool.cpp) would send for a
		 * failed placement -- NOT_ENOUGH_FUNDS (33) or BULLDOZE_AREA_FIRST
		 * (34) -- if that function were bound to JS; it isn't, so the
		 * frontend calls doTool() directly and has to report this itself.
		 * Routes through the same message bar as every other engine message
		 * (picture=false, important=true, matching toolDown()'s own call)
		 * instead of a separate UI element.
		 */
		reportToolMessage(index: number, x: number, y: number): void {
			applyEngineMessage(index, x, y, false, true);
		},
		/**
		 * For a plain failed placement (TOOLRESULT_FAILED) -- toolDown()
		 * itself has no MESSAGE_* for this case either, so there's no real
		 * engine index to send. index 0 is an unused sentinel (real engine
		 * messages start at 1); messageCustomText overrides what's shown.
		 */
		reportToolFailure(x: number, y: number): void {
			applyEngineMessage(0, x, y, false, true, 'Cannot build here');
		},
		loadCity(path: string): boolean {
			const ok = requireMicropolis().loadCity(path);
			activeScenario = null;
			scenarioResult = null;
			syncFromEngine();
			mapRevision++;
			return ok;
		},
		/**
		 * Load a scenario city with its goal, disaster countdown and win/lose
		 * scoring actually armed -- loadCity() alone (used by the generic
		 * "Other maps" picker) only loads the map tiles. See scenarios.ts's
		 * doc comment for why this replicates Micropolis::loadScenario()
		 * (fileio.cpp) and simLoadInit()'s scenario setup (simulate.cpp) in
		 * JS instead of calling them: loadScenario() isn't exposed to JS, but
		 * every field it would set already is, and the per-tick code that
		 * reads them (scenarioDisaster(), doScenarioScore()) runs
		 * unconditionally in the compiled engine regardless of which side set
		 * them.
		 */
		loadScenario(def: ScenarioDef): boolean {
			const m = requireMicropolis();
			const eng = attachedSimulator?.micropolisengine;
			const ok = m.loadCity(def.file);
			if (ok && eng) {
				const scenario = eng.Scenario[def.key];
				m.setFunds(def.funds);
				m.cityTime = scenarioCityTime(def);
				m.scenario = scenario;
				m.disasterEvent = scenario;
				m.disasterWait = def.disasterWaitTicks;
				m.scoreType = scenario;
				m.scoreWait = def.scoreWaitTicks;
				activeScenario = def;
				scenarioGoalOpen = true;
				scenarioResult = null;
			} else {
				activeScenario = null;
				scenarioResult = null;
			}
			syncFromEngine();
			mapRevision++;
			return ok;
		},
		/**
		 * Mirrors Micropolis::setGameLevelFunds() (utilities.cpp): Easy/Medium/
		 * Hard start with $20,000/$10,000/$5,000 respectively. That function
		 * isn't bound to JS -- only the simpler setGameLevel() is, which just
		 * changes difficulty mechanics and never touches funds -- and
		 * generateSomeRandomCity() itself never calls setFunds() at all, so a
		 * random city previously just kept whatever funds you already had.
		 * level is an index into GAME_LEVELS/GAME_LEVEL_FUNDS (0=Easy,
		 * 1=Medium, 2=Hard), defaulting to Easy to match simInit()'s own
		 * default game level.
		 */
		generateSomeRandomCity(level: 0 | 1 | 2 = 0): void {
			const GAME_LEVEL_FUNDS = [20000, 10000, 5000];
			const m = requireMicropolis();
			const eng = attachedSimulator?.micropolisengine;
			m.generateSomeRandomCity();
			if (eng) {
				const GAME_LEVELS = [eng.GameLevel.LEVEL_EASY, eng.GameLevel.LEVEL_MEDIUM, eng.GameLevel.LEVEL_HARD];
				m.setGameLevel(GAME_LEVELS[level]);
			}
			m.setFunds(GAME_LEVEL_FUNDS[level]);
			activeScenario = null;
			scenarioResult = null;
			syncFromEngine();
			mapRevision++;
		},
		clearMap(): void {
			requireMicropolis().clearMap();
			activeScenario = null;
			scenarioResult = null;
			syncFromEngine();
			mapRevision++;
		},
		generateMap(seed: number): void {
			requireMicropolis().generateMap(seed);
			activeScenario = null;
			scenarioResult = null;
			syncFromEngine();
			mapRevision++;
		},
		updateMaps(): void {
			requireMicropolis().updateMaps();
			mapRevision++;
		},
		updateEvaluation(): void {
			requireMicropolis().updateEvaluation();
			evaluationRevision++;
		},
		updateFundsFromEngine(): void {
			requireMicropolis().updateFunds();
			syncFromEngine();
		},
		doBudget(): void {
			requireMicropolis().doBudget();
			syncFromEngine();
			budgetModalRequested = false;
		},
		setAutoBudget(enabled: boolean): void {
			requireMicropolis().setAutoBudget(enabled);
			syncFromEngine();
		},
		setAutoBulldoze(enabled: boolean): void {
			requireMicropolis().setAutoBulldoze(enabled);
			syncFromEngine();
		},
		/** Opens the budget review on demand (works even with auto-budget on, unlike doBudget()). */
		openBudget(): void {
			requireMicropolis().doBudgetFromMenu();
		},
		/** Manual funding sliders (only meaningful while auto-budget is off). */
		setRoadPercent(fraction: number): void {
			requireMicropolis().roadPercent = fraction;
			budgetRevision++;
		},
		setPolicePercent(fraction: number): void {
			requireMicropolis().policePercent = fraction;
			budgetRevision++;
		},
		setFirePercent(fraction: number): void {
			requireMicropolis().firePercent = fraction;
			budgetRevision++;
		},
		makeMonster(): void {
			requireMicropolis().makeMonster();
		},
		makeFire(): void {
			requireMicropolis().makeFire();
		},
		makeFlood(): void {
			requireMicropolis().makeFlood();
		},
		makeMeltdown(): void {
			requireMicropolis().makeMeltdown();
		},
		makeTornado(): void {
			requireMicropolis().makeTornado();
		},
		makeEarthquake(): void {
			requireMicropolis().makeEarthquake();
		},
		/** After raw writes into `memory.mapU16`, bump observers. */
		bumpMap(): void {
			mapRevision++;
		}
	},

	registerMapPan(handler: ((x: number, y: number) => void) | null): void {
		mapPanHandler = handler;
	},

	/**
	 * Jump the camera to a tile -- the engine's own doAutoGoto()/autoGoto callback
	 * plumbing works end-to-end, but the C++ side never actually calls doAutoGoto()
	 * anywhere, so this drives the same registered pan handler directly instead.
	 */
	panToTile(x: number, y: number): void {
		mapPanHandler?.(x, y);
	},

	clearBudgetModalRequest(): void {
		budgetModalRequested = false;
	},

	clearZoneStatus(): void {
		zoneStatus = { visible: false };
	},

	closeScenarioGoal(): void {
		scenarioGoalOpen = false;
	},

	clearScenarioResult(): void {
		scenarioResult = null;
		activeScenario = null;
	},

	get attachedSimulator(): MicropolisSimulator | null {
		return attachedSimulator;
	},

	get totalFunds() {
		return totalFunds;
	},
	get cityYear() {
		return cityYear;
	},
	get cityMonth() {
		return cityMonth;
	},
	get cityName() {
		return cityName;
	},
	get cityFileName() {
		return cityFileName;
	},
	get demandR() {
		return demandR;
	},
	get demandC() {
		return demandC;
	},
	get demandI() {
		return demandI;
	},
	get gameLevel() {
		return gameLevel;
	},
	get simSpeed() {
		return simSpeed;
	},
	get gameSpeedIndex() {
		return gameSpeedIndex;
	},
	get simPasses() {
		return simPasses;
	},
	get simPaused() {
		return simPaused;
	},
	get cityTax() {
		return cityTax;
	},
	get autoBudget() {
		return autoBudget;
	},
	get autoBulldoze() {
		return autoBulldoze;
	},
	get mapRevision() {
		return mapRevision;
	},
	get mapCameraRevision() {
		return mapCameraRevision;
	},
	bumpMapCameraRevision() {
		mapCameraRevision++;
	},
	get budgetRevision() {
		return budgetRevision;
	},
	get evaluationRevision() {
		return evaluationRevision;
	},
	get historyRevision() {
		return historyRevision;
	},
	get messageIndex() {
		return messageIndex;
	},
	get messageX() {
		return messageX;
	},
	get messageY() {
		return messageY;
	},
	get messagePicture() {
		return messagePicture;
	},
	get messageImportant() {
		return messageImportant;
	},
	get messageRevision() {
		return messageRevision;
	},
	get messageCustomText() {
		return messageCustomText;
	},
	get budgetModalRequested() {
		return budgetModalRequested;
	},
	get activeScenario() {
		return activeScenario;
	},
	get scenarioGoalOpen() {
		return scenarioGoalOpen;
	},
	get scenarioResult() {
		return scenarioResult;
	},
	get scenarioResultRevision() {
		return scenarioResultRevision;
	},
	get zoneStatus() {
		return zoneStatus;
	},
	get cityPop() {
		return cityPop;
	},
	get cityScore() {
		return cityScore;
	},
	get cityTime() {
		return cityTime;
	},
	get worldWidth() {
		return attachedSimulator?.micropolisengine?.WORLD_W ?? 0;
	},
	get worldHeight() {
		return attachedSimulator?.micropolisengine?.WORLD_H ?? 0;
	},

	/** Plain object for JSON / MCP / tests — no WASM handles. */
	getSnapshot(): MicropolisReactiveSnapshot {
		return {
			totalFunds,
			cityYear,
			cityMonth,
			cityName,
			cityFileName,
			demandR,
			demandC,
			demandI,
			gameLevel,
			simSpeed,
			gameSpeedIndex,
			simPasses,
			simPaused,
			cityTax,
			mapRevision,
			budgetRevision,
			evaluationRevision,
			historyRevision,
			messageIndex,
			messageX,
			messageY,
			messagePicture,
			messageImportant,
			budgetModalRequested,
			zoneStatus,
			cityPop,
			cityScore,
			cityTime,
			worldWidth: attachedSimulator?.micropolisengine?.WORLD_W ?? 0,
			worldHeight: attachedSimulator?.micropolisengine?.WORLD_H ?? 0
		};
	}
};
