import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyChoice, detectLanguage, pickVoice, type Voice } from './pick.ts';

const library: Voice[] = [
	{ name: 'anna', language: 'ru', aliases: ['аня'] },
	{ name: 'boris', language: 'ru' },
	{ name: 'emma', language: 'en' }
];

test('language by letters', () => {
	assert.equal(detectLanguage('Привет, как дела?'), 'ru');
	assert.equal(detectLanguage('Hello there'), 'en');
	assert.equal(detectLanguage('Запусти docker compose up'), 'ru');
	assert.equal(detectLanguage('Open the settings and press Сохранить'), 'en');
	assert.equal(detectLanguage('12:30 🙂'), null);
});

test('voice follows the language of the text', () => {
	assert.equal(pickVoice({ text: 'Привет', requested: 'emma', library }).voice, 'anna');
	assert.equal(pickVoice({ text: 'Hello', requested: 'boris', library }).voice, 'emma');
	assert.equal(pickVoice({ text: 'Hello', requested: undefined, library }).voice, 'emma');
});

test('requested voice is kept when it speaks the language', () => {
	assert.equal(pickVoice({ text: 'Привет', requested: 'boris', library }).voice, 'boris');
});

test('user choice beats the requested voice, default beats first', () => {
	const prefs = { voices: { ru: 'boris' } };
	assert.equal(pickVoice({ text: 'Привет', requested: 'anna', library, prefs }).voice, 'boris');
	assert.equal(
		pickVoice({ text: 'Привет', requested: 'x', library, defaults: { ru: 'boris' } }).voice,
		'boris'
	);
});

test('text without letters uses the language of the requested voice', () => {
	assert.equal(pickVoice({ text: '42', requested: 'boris', library }).voice, 'boris');
	assert.equal(pickVoice({ text: '42', requested: 'alloy', library }).voice, 'alloy');
});

test('no voice for the language: leave the request alone', () => {
	const ruOnly = library.filter((v) => v.language === 'ru');
	assert.equal(pickVoice({ text: 'Hello', requested: 'alloy', library: ruOnly }).voice, 'alloy');
});

test('choices from the tool', () => {
	let p = applyChoice({ voices: {} }, library, { voice: 'аня' });
	assert.deepEqual(p.voices, { ru: 'anna' });
	p = applyChoice(p, library, { voice: 'emma', exaggeration: 0.8 });
	assert.deepEqual(p.voices, { ru: 'anna', en: 'emma' });
	assert.equal(p.exaggeration, 0.8);
	p = applyChoice(p, library, { voice: 'auto', exaggeration: null });
	assert.deepEqual(p.voices, {});
	assert.equal(p.exaggeration, undefined);
	assert.throws(() => applyChoice(p, library, { voice: 'nobody' }), /anna \(ru\)/);
	assert.throws(() => applyChoice(p, library, { exaggeration: 5 }), /0.25..2/);
});
