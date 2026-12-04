/**
 * Plays the classic sound effects the engine already asks for via
 * Micropolis::makeSound() -- see MicropolisReactive.svelte.ts's makeSound
 * callback, which calls playEngineSound() below.
 *
 * Only the sound names the engine can actually still reach are bundled here.
 * makeSound() is called from a handful of live call sites (doEarthquake,
 * doCopterSprite, doShipSprite, the monster/explosion sprite code, and
 * tool.cpp's invalid-action feedback) using exactly these 8 names. A larger
 * mapping (Siren, HonkHonkMed, HonkHonkHigh, plus traffic-jam/crime/disaster
 * messages) exists in message.cpp's doMakeSound(), but that function is
 * never called from anywhere in the engine and isn't bound to JS either --
 * wiring it up would need a C++ change and a WASM rebuild, so those sounds
 * won't play yet even though the engine has a mapping ready for them.
 */
import explosionLow from './sounds/ExplosionLow.mp3';
import explosionHigh from './sounds/ExplosionHigh.mp3';
import heavyTraffic from './sounds/HeavyTraffic.mp3';
import fogHornLow from './sounds/FogHornLow.mp3';
import honkHonkLow from './sounds/HonkHonkLow.mp3';
import monster from './sounds/Monster.mp3';
import uhUh from './sounds/UhUh.mp3';
import sorry from './sounds/Sorry.mp3';

const SOUND_URLS: Record<string, string> = {
	ExplosionLow: explosionLow,
	ExplosionHigh: explosionHigh,
	HeavyTraffic: heavyTraffic,
	FogHornLow: fogHornLow,
	HonkHonkLow: honkHonkLow,
	Monster: monster,
	UhUh: uhUh,
	Sorry: sorry,
};

const STORAGE_KEY = 'micropolis-sound-enabled';
/** Minimum gap between repeats of the same clip -- the engine can call
 *  makeSound() for the same sound several times in one tick (e.g. several
 *  tiles honking at once); without this it turns into a stutter of
 *  overlapping copies of the same clip. The old Flash UI's handle_makeSound
 *  had the same problem and solved it by deduping within a poll cycle --
 *  this does the equivalent with a time window instead, since this port has
 *  no discrete poll cycle. */
const THROTTLE_MS = 200;

function readStoredPreference(): boolean {
	if (typeof localStorage === 'undefined') return true;
	try {
		const stored = localStorage.getItem(STORAGE_KEY);
		return stored === null ? true : stored === '1';
	} catch {
		return true;
	}
}

let enabled = $state(readStoredPreference());
const lastPlayedAt = new Map<string, number>();

export function isSoundEnabled(): boolean {
	return enabled;
}

export function setSoundEnabled(value: boolean): void {
	enabled = value;
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(STORAGE_KEY, value ? '1' : '0');
	} catch {
		/* ignore (private browsing, storage disabled, etc.) */
	}
}

/** sound must match one of Micropolis::makeSound()'s literal sound-name
 *  arguments (e.g. "ExplosionLow") -- see MicropolisReactive.svelte.ts's
 *  makeSound callback, the only caller. */
export function playEngineSound(sound: string): void {
	if (!enabled) return;
	const url = SOUND_URLS[sound];
	if (!url) return;

	const now = Date.now();
	if (now - (lastPlayedAt.get(sound) ?? 0) < THROTTLE_MS) return;
	lastPlayedAt.set(sound, now);

	const audio = new Audio(url);
	audio.volume = 0.6;
	audio.play().catch(() => {
		/* Blocked (no user gesture yet) or unsupported -- nothing to do. */
	});
}
