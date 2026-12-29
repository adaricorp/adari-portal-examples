// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// The wait while adari connects a device: its words as time goes by, and the
// browser's script, here with a page and a clock of its own.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import vm from 'node:vm';
import { aboutHowLong, waitingWords } from '../src/waiting.mjs';
import { CONTRACT, startAdari, token } from './adari.mjs';
import { startPage } from './page.mjs';

const SIGNED_IN = 1_800_000_000_000;
const MINUTE = 60_000;
const moving = { state: 'release_pending', nextStep: 'wait_for_reconnect', since: SIGNED_IN };
const at = (ms, more) => waitingWords({ ...moving, now: SIGNED_IN + ms, ...more });

describe('the words', () => {
	const dueAt = SIGNED_IN + 5000;

	test('of a move, as time goes by', () => {
		assert.equal(at(0, { dueAt }).title, 'Connecting you to the internet');
		assert.equal(at(24_000, { dueAt }).title, 'Connecting you to the internet');
		const notMoved = at(26_000, { dueAt });
		assert.deepEqual([notMoved.title, notMoved.final], ['One more step', false]);
		const tooLong = at(2 * MINUTE + 6000, { dueAt });
		assert.deepEqual([tooLong.title, tooLong.final], ['This is taking longer than usual', true]);
	});

	test('of a move that waits its turn, as its turn comes', () => {
		const turn = SIGNED_IN + 10 * MINUTE;
		assert.match(at(0, { dueAt: turn }).message, /about 10 minutes/);
		assert.match(at(9 * MINUTE + 10_000, { dueAt: turn }).message, /about 50 seconds/);
		assert.equal(at(9 * MINUTE + 40_000, { dueAt: turn }).title, 'Connecting you to the internet');
	});

	test('of a device let through where it is never ask to turn Wi-Fi off early', () => {
		const here = { nextStep: 'wait_for_release', dueAt: null };
		assert.equal(at(MINUTE, here).title, 'Connecting you to the internet');
		assert.equal(at(3 * MINUTE, here).final, true);
	});

	test('with no answer from adari never end the wait, for an hour', () => {
		for (const ms of [0, 3 * MINUTE, 59 * MINUTE]) {
			assert.equal(at(ms, { state: null, nextStep: undefined }).final, undefined, String(ms));
		}
		assert.equal(at(61 * MINUTE, { state: null }).final, true);
	});

	test('for every state and step of the contract', () => {
		for (const state of CONTRACT.states) {
			const { title } = at(0, { state });
			assert.equal(
				title,
				state === 'released' ? 'You are online' : 'Connecting you to the internet'
			);
		}
		// A moved device's next step says what to do if it still asks: it is online.
		const done = at(0, { state: 'released', nextStep: 'reconnect_manually' });
		assert.equal(done.title, 'You are online');
	});

	test('for how long', () => {
		const words = [1, 41, 51, 61, 3599, 3600, 3700].map(aboutHowLong);
		assert.deepEqual(words, [
			'10 seconds',
			'50 seconds',
			'a minute',
			'2 minutes',
			'60 minutes',
			'an hour',
			'2 hours'
		]);
	});
});

/** Run follow.js on a page that stands in for the browser's, one answer after another. */
async function follow(answers, { leavesIn = 0, hasFocus = false, old = false } = {}) {
	const page = { asked: 0, waits: [], gone: false, focus: null };
	let now = 0;
	const timers = [];
	const part = (name) => ({ textContent: 'Before', focus: () => (page.focus = name) });
	const parts = {
		title: part('title'),
		message: part('message'),
		follow: {
			dataset: { address: '/progress?ticket=t', askAgainIn: '4', leavesIn: String(leavesIn) },
			contains: () => hasFocus,
			remove: () => (page.gone = true)
		}
	};
	const context = {
		document: { getElementById: (id) => parts[id], title: 'Before' },
		Date: { now: () => now },
		AbortController: old ? undefined : AbortController,
		setTimeout: (run, ms) => timers.push({ run, ms }) && timers.at(-1),
		clearTimeout: (timer) => timers.splice(timers.indexOf(timer), 1),
		fetch: async (address) => {
			assert.equal(address, '/progress?ticket=t');
			const answer = answers[page.asked];
			page.asked += 1;
			if (!answer) throw new TypeError('no network');
			return { ok: true, json: async () => answer };
		}
	};
	vm.runInNewContext(readFileSync(new URL('../src/follow.js', import.meta.url), 'utf8'), context);
	while (timers.length && page.asked < 50) {
		const { run, ms } = timers.shift();
		now += ms;
		page.waits.push(ms / 1000);
		await run();
		await new Promise(setImmediate);
	}
	return {
		...page,
		title: parts.title.textContent,
		message: parts.message.textContent,
		tab: context.document.title
	};
}

describe('the script', () => {
	const waiting = { title: 'Waiting', message: 'Soon.', askAgainInS: 7, leavesInS: 0 };
	const online = { title: 'You are online', message: 'Done.', final: true };

	test('shows each new answer, waits as long as it says, and stops at the last', async () => {
		const page = await follow([waiting, waiting, online]);
		assert.deepEqual(
			[page.title, page.message, page.tab],
			['You are online', 'Done.', 'You are online']
		);
		assert.deepEqual([page.asked, page.waits, page.gone], [3, [4, 7, 7], true]);
		assert.equal(page.focus, null);
	});

	test('moves the focus to the title when it takes the button away from under it', async () => {
		assert.equal((await follow([online], { hasFocus: true })).focus, 'title');
	});

	test('takes three misses in a row as the device having moved', async () => {
		const page = await follow([waiting, null, waiting, null, null, null]);
		assert.deepEqual([page.asked, page.title, page.gone], [6, 'You are signed in', true]);
	});

	test('says so in a window too old for it, and throws nothing', async () => {
		const page = await follow([], { old: true });
		assert.deepEqual([page.title, page.gone], ['You are signed in', true]);
	});

	test('counts no miss before the device is due to move', async () => {
		const page = await follow([null, null, null, null, null, null, online], { leavesIn: 600 });
		assert.deepEqual([page.asked, page.title], [7, 'You are online']);
	});
});

test('an adari that never answers is given up on after 15 seconds', async (t) => {
	const adari = await startAdari({ silent: true });
	t.after(() => adari.stop());
	const page = await startPage(adari);
	t.after(() => page.stop());
	const asked = Date.now();
	const body = new URLSearchParams({ token: token(), name: 'Ana', email: 'ana@example.com' });
	const signal = AbortSignal.timeout(25_000);
	const answer = await fetch(`${page.url}/sign-up`, { method: 'POST', body, signal });
	const took = Date.now() - asked;
	assert.equal(answer.status, 502);
	assert.ok(took > 14_000 && took < 17_000, String(took));
});
