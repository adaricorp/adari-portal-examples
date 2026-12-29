// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// A small sign-in page for a captive portal: the requests it answers.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import * as adari from './adari.mjs';
import * as booking from './booking.mjs';
import * as pages from './pages.mjs';
import { settings } from './settings.mjs';
import { openTicket, sealTicket, tokenProblem } from './token.mjs';
import { aboutHowLong, online, reconnect, waitingWords } from './waiting.mjs';

const MOST_BODY_BYTES = 16 * 1024;
const FILES = {
	'/page.css': ['text/css', readFileSync(new URL('page.css', import.meta.url))],
	'/follow.js': ['text/javascript', readFileSync(new URL('follow.js', import.meta.url))]
};

// The page's policy is in each page too (POLICY in pages.mjs): on the adari host the
// edge sends a policy of its own in place of this header.
const HEADERS = {
	'content-security-policy': `${pages.POLICY}; frame-ancestors 'none'`,
	'cache-control': 'no-store',
	'referrer-policy': 'no-referrer',
	'x-content-type-options': 'nosniff'
};

// One line of JSON for each thing worth knowing. Never a name, an e-mail
// address, a token, a code or a Wi-Fi key: logs are read by more people than the
// page is.
const log = (level, msg, more) => console.log(JSON.stringify({ level, msg, ...more }));

function send(response, status, type, body, more) {
	response.writeHead(status, { ...HEADERS, 'content-type': `${type}; charset=utf-8`, ...more });
	response.end(body);
}
const show = (response, html, status = 200) => send(response, status, 'text/html', html);

/**
 * The address the browser connected from. A page adari runs sends it along, and
 * adari connects the device only if the address is this device's. A page hosted
 * elsewhere is not asked for it, and has no ADDRESS_HEADER.
 */
function browserAddress(request) {
	const header = settings.addressHeader && request.headers[settings.addressHeader];
	// The front end adds its own entry last; those before it are the browser's word.
	const address = header?.split(',').at(-1).trim();
	return isIPv4(address) ? address : undefined;
}

async function formOf(request) {
	const chunks = [];
	let size = 0;
	// The rest of a form that is too long stays unread, and the answer still goes out.
	for await (const chunk of request.iterator({ destroyOnReturn: false })) {
		size += chunk.length;
		if (size > MOST_BODY_BYTES) return null;
		chunks.push(chunk);
	}
	return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function goodToken(token, fresh) {
	const problem = tokenProblem(token, { keys: settings.tokenKeys, portal: settings.portal, fresh });
	if (problem) log('info', 'a sign-in link was refused', { reason: problem });
	return !problem;
}

const emailOf = (text) => {
	const email = (text ?? '').trim().toLowerCase();
	return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
};
// A new account's address becomes its username, and adari takes these alone.
const A_USERNAME = /^[a-z0-9][a-z0-9_+-]*(\.[a-z0-9_+-]+)*@([a-z0-9][a-z0-9-]*\.)+[a-z][a-z0-9-]+$/;
const NOT_AN_EMAIL = 'Type an e-mail address, like name@example.com.';

// A second tap on the button sends the form again, and the browser then shows the
// answer to that one alone. adari gives a key once, so both get the first answer.
// The link, the browser's address and all that was typed have to be the same: an
// answer can hold a person's key.
const SAME_ANSWER_FOR_MS = 5_000;
const recent = new Map();

function once(call, fields) {
	const key = JSON.stringify([call, fields]);
	if (!recent.has(key)) {
		const answer = adari[call](fields);
		recent.set(key, answer);
		answer.then(({ status }) => {
			const forget = () => recent.delete(key);
			if (status >= 200 && status < 300) setTimeout(forget, SAME_ANSWER_FOR_MS).unref();
			else forget();
		});
	}
	return recent.get(key);
}

/**
 * Show what a sign-in's answer calls for. `next_step` decides, never the portal's
 * own settings; a value this page does not know is read as "join the other
 * network", which is what adari promises.
 */
function afterSignIn(response, { body }, noKey) {
	const nextStep = body.next_step;
	if (nextStep === 'wait_for_reconnect' || nextStep === 'wait_for_release') {
		const dueAt = Date.parse(body.release?.disconnect_at ?? '') || null;
		const words = waitingWords({
			state: 'release_pending',
			nextStep,
			dueAt,
			since: Date.now()
		});
		return show(
			response,
			pages.waitingPage({ ticket: sealTicket(body.id, settings.tokenKeys), words })
		);
	}
	if (nextStep === 'stay_on_network') return show(response, pages.messagePage(online));
	if (nextStep === 'reconnect_manually') return show(response, pages.messagePage(reconnect));
	if (body.psk) return show(response, pages.keyPage(body.psk));
	return show(response, pages.messagePage(noKey), 409);
}

/** Show why adari said no. `again` draws the form once more, for what a person can mend or wait out. */
function refused(response, { status, body, error, retryAfterS }, again) {
	log('info', 'adari refused a sign-in', { status, code: body.code, error });
	if (pages.REFUSED[body.code]) {
		return show(response, pages.messagePage(pages.REFUSED[body.code]), 409);
	}
	if (status === 429) {
		const wait = aboutHowLong(retryAfterS || 60);
		return show(response, again(`Too many tries right now. Try again in ${wait}.`), 429);
	}
	// The key, the portal's name, the Policy, or adari itself: for whoever runs the page.
	log('error', 'signing in does not work', { status, code: body.code, error });
	return show(response, again(pages.TRY_LATER), 502);
}

async function signUp(request, response, form) {
	if (!settings.signUp) return show(response, pages.messagePage(pages.REFUSED.sign_up_closed), 403);
	const [token, name, typed, reference] = ['token', 'name', 'email', 'booking'].map((key) =>
		(form.get(key) ?? '').trim()
	);
	const email = emailOf(typed);
	const accepted = form.get('terms') === 'accepted';
	const again = (trouble, problems) =>
		pages.signUpPage({
			token,
			name,
			email: typed,
			booking: reference,
			accepted,
			trouble,
			problems
		});
	const good = email && A_USERNAME.test(email);
	const goodReference = !settings.bookingUrl || booking.A_REFERENCE.test(reference);
	// A browser asks for the tick too, by the box's `required`; this check is the one that counts.
	const goodTerms = !settings.terms || accepted;
	if (!name || name.length > 100 || !good || !goodReference || !goodTerms) {
		const problems = {
			name: (!name || name.length > 100) && 'Type your name.',
			email: !good && `${NOT_AN_EMAIL} Before the @, only letters, digits and . _ - + work here.`,
			booking: !goodReference && 'Type your booking reference: letters, digits and hyphens.',
			terms: !goodTerms && 'Accept the terms of use to sign up.'
		};
		return show(response, again(null, problems), 400);
	}
	if (settings.bookingUrl) {
		const { found, why } = await booking.lookUp(reference);
		if (found === 'no') {
			const problem = 'We have no booking with that reference. Check it, or ask the site.';
			return show(response, again(null, { booking: problem }), 400);
		}
		if (found !== 'yes') {
			log('error', 'the booking system cannot be asked', { why });
			return show(response, again(pages.TRY_LATER), 502);
		}
	}
	const answer = await once('signUp', { token, name, email, address: browserAddress(request) });
	if (answer.status === 202) return show(response, pages.codePage({ token }));
	if (answer.status === 200 || answer.status === 201) {
		return afterSignIn(response, answer, pages.alreadyRegistered);
	}
	if (answer.body.code === 'codes_waiting') return show(response, useNewestCode(token), 429);
	if (answer.body.code === 'account_refused') {
		return show(response, again('This name or address cannot be used. Check both.'), 400);
	}
	return refused(response, answer, again);
}

const useNewestCode = (token) =>
	pages.codePage({
		token,
		problem: 'Use the newest code we sent, or wait 15 minutes and ask again.'
	});

async function askForCode(request, response, form) {
	if (!settings.signInByEmail) {
		return show(response, pages.messagePage(pages.REFUSED.sign_in_closed), 403);
	}
	const token = form.get('token');
	const email = emailOf(form.get('account'));
	const again = (trouble, problems) => pages.signUpPage({ token, trouble, problems });
	if (!email) {
		return show(response, again(null, { account: NOT_AN_EMAIL }), 400);
	}
	const answer = await once('askForCode', { token, email, address: browserAddress(request) });
	// The same page whether or not the address has an account: adari does not say.
	if (answer.status === 202) return show(response, pages.codePage({ token }));
	if (answer.body.code === 'codes_waiting') return show(response, useNewestCode(token), 429);
	return refused(response, answer, again);
}

async function confirmCode(request, response, form) {
	const token = form.get('token');
	const code = (form.get('code') ?? '').replace(/[\s-]/g, '');
	const again = (problem) => pages.codePage({ token, problem });
	if (!/^\d{8}$/.test(code))
		return show(response, again('Type the 8 digits from the e-mail.'), 400);
	const answer = await once('confirmCode', { token, code, address: browserAddress(request) });
	if (answer.status === 200 || answer.status === 201) {
		return afterSignIn(response, answer, pages.notMoved);
	}
	if (answer.body.code === 'code_refused') {
		return show(
			response,
			again('That code did not work. Check it, or go back and ask for a new one.'),
			403
		);
	}
	return refused(response, answer, again);
}

// A company or Google sign-in. The token waits in a cookie of the page's own while the
// person signs in on the provider's page: SameSite=Lax, so the browser sends it back on
// the provider's way back here, and with no other site's post. It holds the token alone.
const PROVIDER_COOKIE = 'provider';
const SIGN_IN_PATH = `${pages.BASE}sign-in/`;
const providerCookie = (value, maxAgeS) =>
	`${PROVIDER_COOKIE}=${value}; Path=${SIGN_IN_PATH}; Max-Age=${maxAgeS}; HttpOnly; SameSite=Lax` +
	(settings.publicUrl.startsWith('https:') ? '; Secure' : '');

function cookieOf(request, name) {
	for (const part of (request.headers.cookie ?? '').split(';')) {
		const [key, value] = part.trim().split('=');
		if (key === name && /^[A-Za-z0-9._-]+$/.test(value ?? '')) return value;
	}
	return null;
}

async function beginProvider(request, response, form) {
	const token = form.get('token');
	const provider = form.get('provider');
	if (!settings.signInWith.includes(provider)) {
		return show(response, pages.messagePage(pages.badLink), 400);
	}
	const answer = await adari.beginProvider({ token, provider });
	const address = answer.status === 200 ? URL.parse(answer.body.address ?? '') : null;
	if (address?.protocol === 'https:') {
		// adari keeps its start for 10 minutes; the cookie lives as long.
		response.setHeader('set-cookie', providerCookie(token, 600));
		return show(response, pages.goOnPage({ name: provider, address: address.href }));
	}
	if (answer.status === 200) {
		log('error', 'adari gave no https:// address to send the person to');
		return show(response, pages.signUpPage({ token, trouble: pages.TRY_LATER }), 502);
	}
	return refused(response, answer, (trouble) => pages.signUpPage({ token, trouble }));
}

/**
 * `/sign-in/return?state=…&code=…`: the person, back from the provider. The cookie is
 * read and ended; adari takes a return once. Never log `state` or `code`.
 */
async function providerReturn(request, response, query) {
	const token = cookieOf(request, PROVIDER_COOKIE);
	response.setHeader('set-cookie', providerCookie('', 0));
	const [state, code] = [query.get('state'), query.get('code')];
	// No cookie: this browser began no sign-in here. No code: the person turned it down.
	if (!token || !state || !code || !goodToken(token, false)) {
		return show(response, pages.messagePage(pages.providerCancelled), 400);
	}
	const answer = await adari.providerReturn({ token, state, code, address: browserAddress(request) });
	// A code mailed first: the provider did not vouch for the address, or an account holds it.
	if (answer.status === 202) return show(response, pages.codePage({ token }));
	if (answer.status === 200 || answer.status === 201) {
		return afterSignIn(response, answer, pages.alreadyRegistered);
	}
	if (answer.body.code === 'codes_waiting') return show(response, useNewestCode(token), 429);
	const again = (trouble) => pages.messagePage({ ...pages.providerCancelled, message: trouble });
	return refused(response, answer, again);
}

async function progress(request, response, query) {
	const asksForWords = request.headers.accept?.includes('application/json');
	const ticket = query.get('ticket');
	const signIn = openTicket(ticket, settings.tokenKeys);
	if (!signIn) return show(response, pages.messagePage(pages.badLink), 400);
	const { status, body } = await adari.progress(signIn.id);
	const words = waitingWords({
		// An id adari does not know is a sign-in that ended. No answer at all says nothing.
		state: status === 200 ? body.state : status === 404 ? 'unknown' : null,
		nextStep: body.next_step,
		dueAt: Date.parse(body.due_at ?? '') || null,
		since: signIn.since
	});
	if (!asksForWords) return show(response, pages.waitingPage({ ticket, words }));
	return send(response, 200, 'application/json', JSON.stringify(words));
}

const FORMS = {
	'/sign-up': signUp,
	'/ask-for-code': askForCode,
	'/code': confirmCode,
	'/sign-in/provider': beginProvider
};

async function answer(request, response) {
	const [, pathname, query] = /^([^?]*)\??(.*)$/.exec(request.url);
	const searchParams = new URLSearchParams(query);
	if (request.method === 'GET' || request.method === 'HEAD') {
		// It says that the page is up, and asks adari nothing: adari being away does
		// not make the page unhealthy.
		if (pathname === '/healthz') return send(response, 200, 'text/plain', 'ok\n');
		if (FILES[pathname]) return send(response, 200, ...FILES[pathname]);
		if (pathname === '/progress') return progress(request, response, searchParams);
		if (pathname === '/sign-in/return') return providerReturn(request, response, searchParams);
		if (pathname === '/') {
			const token = searchParams.get('token');
			if (goodToken(token, true)) return show(response, pages.signUpPage({ token }));
			return show(response, pages.messagePage(pages.badLink), 400);
		}
	}
	if (request.method === 'POST' && FORMS[pathname]) {
		const form = await formOf(request);
		if (form && goodToken(form.get('token'), false))
			return FORMS[pathname](request, response, form);
		return show(response, pages.messagePage(pages.badLink), 400);
	}
	return show(response, pages.messagePage(pages.badLink), 404);
}

const server = createServer((request, response) => {
	answer(request, response).catch((error) => {
		if (!request.complete) return log('info', 'a request was cut off');
		log('error', 'a request failed', { error: error.message });
		if (response.headersSent) return response.destroy();
		return show(
			response,
			pages.messagePage({ title: 'Something went wrong', message: pages.TRY_LATER }),
			500
		);
	});
});
server.listen(settings.port, process.env.HOST, () => {
	log('info', 'the page is ready', { portal: settings.portal, port: server.address().port });
	if (settings.bookingUrl && !booking.hasKey()) {
		const missing = 'there is no secret BOOKING_KEY: no sign-up can be checked with the booking system';
		log('warn', `${missing} until there is`);
	}
});

// A container is told to stop with SIGTERM. Node does nothing about it by itself
// there, and would be killed some seconds later.
for (const signal of ['SIGTERM', 'SIGINT']) {
	process.on(signal, () => {
		server.close(() => process.exit(0));
		server.closeIdleConnections();
		setTimeout(() => process.exit(0), 3000).unref();
	});
}
