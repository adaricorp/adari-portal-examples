// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// The words for a person who has signed in and waits for adari to connect the
// device.

export const ASK_THE_SITE = 'Ask the site for help.';
const WIFI_OFF_AND_ON = 'If this device has no internet, turn Wi-Fi off and on.';

export const online = { title: 'You are online', message: 'You can close this page.', final: true };
export const reconnect = {
	title: 'One more step',
	message:
		'Turn Wi-Fi off and on to finish connecting. If this page comes back, ask the site for help.',
	final: true
};
const notConnected = {
	title: 'Something went wrong',
	message: `This device could not be connected. ${ASK_THE_SITE}`,
	final: true
};
const takingLong = {
	title: 'This is taking longer than usual',
	message: `${WIFI_OFF_AND_ON} If that does not help, ask the site.`,
	final: true
};

/** A wait in words: tens of seconds, then whole minutes, then hours. */
export function aboutHowLong(seconds) {
	if (seconds <= 50) return `${Math.ceil(seconds / 10) * 10} seconds`;
	if (seconds <= 60) return 'a minute';
	if (seconds < 3600) return `${Math.ceil(seconds / 60)} minutes`;
	return seconds === 3600 ? 'an hour' : `${Math.ceil(seconds / 3600)} hours`;
}

const ON_ITS_WAY = ['release_pending', 'release_sending', 'release_watching'];
const NOT_MOVED_AFTER_MS = 20_000;
const TOO_LONG_MS = 2 * 60_000;
const GIVE_UP_MS = 60 * 60_000;

/**
 * What to say while adari connects the device, from a sign-in's `state` and
 * `next_step`. `dueAt` is when a device that has to reconnect will, and `since`
 * when its person signed in. Without a state, adari did not answer: that says
 * nothing about the device, so it never ends the wait.
 *
 * `askAgainInS` and `leavesInS` are for follow.js; `final` words stay.
 */
export function waitingWords({ state, nextStep, dueAt, since, now = Date.now() }) {
	if (state === 'released') return online;
	if (state && !ON_ITS_WAY.includes(state)) {
		return nextStep === 'reconnect_manually' ? reconnect : notConnected;
	}
	if (!state && now < since + GIVE_UP_MS) {
		return {
			title: 'You are signed in',
			message: 'If this device has no internet in a few minutes, turn Wi-Fi off and on.',
			askAgainInS: 10
		};
	}
	if (now > Math.max(since, dueAt ?? 0) + TOO_LONG_MS) return takingLong;

	const waitS = dueAt ? Math.max(0, Math.ceil((dueAt - now) / 1000)) : 0;
	if (waitS > 35) {
		return {
			title: 'You are signed in',
			message: `Many people are signing in right now, so this device will reconnect in about ${aboutHowLong(waitS)}. You do not need to do anything.`,
			askAgainInS: Math.round(Math.min(60, waitS / 4)),
			leavesInS: waitS
		};
	}
	if (nextStep === 'wait_for_reconnect' && dueAt && now > dueAt + NOT_MOVED_AFTER_MS) {
		// Whoever still reads this was not moved. It can still work, so keep asking.
		return { ...reconnect, final: false, askAgainInS: 4, leavesInS: 0 };
	}
	const message =
		nextStep === 'wait_for_reconnect'
			? 'This device will leave the Wi-Fi for a moment and join again with internet. You do not need to do anything.'
			: 'This takes a few seconds. You do not need to do anything.';
	return {
		title: 'Connecting you to the internet',
		message,
		askAgainInS: 4,
		leavesInS: waitS
	};
}
