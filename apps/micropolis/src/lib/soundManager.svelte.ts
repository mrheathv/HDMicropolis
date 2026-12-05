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
/** Guards only against the same tick calling makeSound() for the same sound
 *  more than once synchronously (e.g. several tiles honking at once) --
 *  NOT against two separate, legitimate triggers a second or two apart.
 *  Several of these clips (the explosion especially, at 5.2s) are much
 *  longer than that gap, so overlap prevention is handled separately below
 *  by reusing one Audio element per sound and restarting it, rather than by
 *  trying to pick a throttle window long enough to cover every clip. */
const THROTTLE_MS = 60;

// Off by default -- only 8 of the engine's sounds are actually reachable
// right now (explosions, the monster, helicopter traffic reports, ship
// foghorn, and two interface-feedback blips), which isn't enough coverage
// to be worth it unprompted. Still a real, working toggle: flip it on in
// City Hall any time.
function readStoredPreference(): boolean {
	if (typeof localStorage === 'undefined') return false;
	try {
		const stored = localStorage.getItem(STORAGE_KEY);
		return stored === null ? false : stored === '1';
	} catch {
		return false;
	}
}

let enabled = $state(readStoredPreference());
const lastPlayedAt = new Map<string, number>();
/** One reused element per sound name: a retrigger restarts it from the
 *  start instead of layering a second overlapping copy on top -- without
 *  this, two legitimate explosion triggers a couple seconds apart (well
 *  past THROTTLE_MS, but still inside the clip's own 5.2s length) would
 *  play simultaneously and sound like a muddy, doubled-up mess. */
const audioElements = new Map<string, HTMLAudioElement>();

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

	let audio = audioElements.get(sound);
	if (!audio) {
		audio = new Audio(url);
		audio.volume = 0.6;
		audioElements.set(sound, audio);
	}
	audio.currentTime = 0;
	audio.play().catch(() => {
		/* Blocked (no user gesture yet) or unsupported -- nothing to do. */
	});
}
