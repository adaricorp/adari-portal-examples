// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// Runs in the browser, on the page a person waits on: asks how the sign-in is
// going, and changes the words in place. Written for old sign-in windows too.
(() => {
	const form = document.getElementById('follow');
	const title = document.getElementById('title');
	const message = document.getElementById('message');
	let leavesAt = Date.now() + form.dataset.leavesIn * 1000;
	let missed = 0;

	function say(words) {
		if (title.textContent !== words.title) title.textContent = document.title = words.title;
		// The message is a live region: a screen reader reads it out when it changes.
		if (message.textContent !== words.message) message.textContent = words.message;
	}

	function stop() {
		// Whoever was on the button should not lose their place on the page.
		if (form.contains(document.activeElement)) title.focus();
		form.remove();
	}

	async function words() {
		let timer;
		try {
			const giveUp = new AbortController();
			timer = setTimeout(() => giveUp.abort(), 20000);
			const answer = await fetch(form.dataset.address, {
				headers: { accept: 'application/json' },
				signal: giveUp.signal
			});
			return answer.ok ? await answer.json() : null;
		} catch (error) {
			return null;
		} finally {
			clearTimeout(timer);
		}
	}

	async function ask() {
		const now = await words();
		if (now) {
			missed = 0;
			say(now);
			if (now.final) return stop();
			if (now.leavesInS !== undefined) leavesAt = Date.now() + now.leavesInS * 1000;
		} else if (Date.now() >= leavesAt) {
			// A device that has moved to its own network cannot reach this page any
			// more, so no answer now most likely means that it worked. Before it was
			// due to move, no answer means nothing.
			missed += 1;
			if (missed === 3) {
				say({
					title: 'You are signed in',
					message: 'If this device has no internet, turn Wi-Fi off and on.'
				});
				return stop();
			}
		}
		setTimeout(ask, (now ? now.askAgainInS : 4) * 1000);
	}

	setTimeout(ask, form.dataset.askAgainIn * 1000);
})();
