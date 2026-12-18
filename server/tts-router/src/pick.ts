// Picks the Chatterbox voice for a piece of text.
//
// Chatterbox speaks the language that is stored with the voice, so the voice has to follow
// the language of the reply: Cyrillic text goes to a Russian voice, Latin text to an English one.

export type Voice = { name: string; language: string; aliases?: string[] };

/** What a user chose through the Open WebUI tool. */
export type Prefs = {
	/** language -> voice name */
	voices: Record<string, string>;
	exaggeration?: number;
};

/** Which language each script means. */
export type Scripts = { cyrillic: string; latin: string };

export const AUTO = 'auto';

const CYRILLIC = /\p{Script=Cyrillic}/gu;
const LATIN = /\p{Script=Latin}/gu;

/** Language of the text by its letters, or null when it has none (numbers, emoji). */
export function detectLanguage(
	text: string,
	scripts: Scripts = { cyrillic: 'ru', latin: 'en' }
): string | null {
	const cyrillic = text.match(CYRILLIC)?.length ?? 0;
	const latin = text.match(LATIN)?.length ?? 0;
	if (cyrillic === 0 && latin === 0) return null;
	// Russian replies are full of English names, commands and code, so a sentence counts as
	// Cyrillic once at least 30% of its letters are.
	return cyrillic >= 0.3 * (cyrillic + latin) ? scripts.cyrillic : scripts.latin;
}

export function findVoice(library: Voice[], name: string | undefined): Voice | undefined {
	if (!name) return undefined;
	return library.find((v) => v.name === name || v.aliases?.includes(name));
}

export type Pick = { voice: string | undefined; language: string | null; reason: string };

/**
 * Order for the language of the text:
 *  1. the voice the user chose for that language (tool);
 *  2. the voice Open WebUI asked for, if it speaks that language;
 *  3. the configured default for that language;
 *  4. the first voice in the library with that language;
 *  5. whatever Open WebUI asked for.
 */
export function pickVoice(opts: {
	text: string;
	requested: string | undefined;
	library: Voice[];
	prefs?: Prefs;
	defaults?: Record<string, string>;
	scripts?: Scripts;
}): Pick {
	const { text, requested, library, prefs, defaults = {}, scripts } = opts;
	const asked = findVoice(library, requested);
	const language = detectLanguage(text, scripts) ?? asked?.language ?? null;
	if (!language) return { voice: requested, language, reason: 'no letters' };

	const speaks = (name: string | undefined) => {
		const v = findVoice(library, name);
		return v && v.language === language ? v.name : undefined;
	};

	let voice = speaks(prefs?.voices[language]);
	if (voice) return { voice, language, reason: 'user choice' };
	voice = speaks(requested);
	if (voice) return { voice, language, reason: 'requested' };
	voice = speaks(defaults[language]);
	if (voice) return { voice, language, reason: 'default' };
	voice = library.find((v) => v.language === language)?.name;
	if (voice) return { voice, language, reason: 'first of language' };
	return { voice: requested, language, reason: 'no voice for language' };
}

/** Applies a choice from the tool. Returns the new prefs or throws a message for the model. */
export function applyChoice(
	prefs: Prefs,
	library: Voice[],
	choice: { voice?: unknown; exaggeration?: unknown }
): Prefs {
	const next: Prefs = { voices: { ...prefs.voices }, exaggeration: prefs.exaggeration };
	if (choice.voice !== undefined) {
		if (typeof choice.voice !== 'string' || !choice.voice.trim())
			throw new Error('voice must be a name');
		const name = choice.voice.trim();
		if (name.toLowerCase() === AUTO) {
			next.voices = {};
		} else {
			const v = findVoice(library, name);
			if (!v) {
				const names = library.map((x) => `${x.name} (${x.language})`).join(', ') || 'none';
				throw new Error(`No voice "${name}". Voices: ${names}`);
			}
			next.voices[v.language] = v.name;
		}
	}
	if (choice.exaggeration !== undefined) {
		if (choice.exaggeration === null) {
			delete next.exaggeration;
		} else {
			const n = Number(choice.exaggeration);
			if (!Number.isFinite(n) || n < 0.25 || n > 2) throw new Error('exaggeration must be 0.25..2');
			next.exaggeration = Math.round(n * 100) / 100;
		}
	}
	return next;
}
