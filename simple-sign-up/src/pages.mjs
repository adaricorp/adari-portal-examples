// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// Every page and every word a person sees, but for the words of the wait
// (waiting.mjs). This is the file to make your own.
import { html } from './html.mjs';
import { settings } from './settings.mjs';
import { ASK_THE_SITE } from './waiting.mjs';

// The page may be served under a path, as in https://wifi.example.net/lobby/.
// adari removes that path from each request, so it must be in each address here.
export const BASE = new URL(settings.publicUrl).pathname;

// A plain http:// address: the sign-in network answers it with a new link.
const START_AGAIN = 'http://example.com/';

// What the page may load and where it may send people's answers: its own address alone.
// In each page, because on the adari host the edge sends a policy of its own in place of
// the page's header (server.mjs), and a browser holds a page to both.
export const POLICY =
	"default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'";

// Once on each page, since many of its sentences say to ask the site.
const whoToAsk =
	settings.whoToAsk && html`<footer><p>Ask the site: ${settings.whoToAsk}</p></footer>`;

const page = (title, body) =>
	String(html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - ${settings.siteName}</title>
<link rel="stylesheet" href="${BASE}page.css">
</head>
<body>
<header>${settings.siteName}</header>
<main>${body}</main>
${whoToAsk}
</body>
</html>`);

const field = ({ name, label, value, problem, more }) => html`
<label for="${name}">${label}</label>
${problem && html`<p class="problem" id="${name}-problem">${problem}</p>`}
<input id="${name}" name="${name}" value="${value}" required ${more}
	${problem && html`aria-invalid="true" aria-describedby="${name}-problem"`}>`;

const hidden = (name, value) => html`<input type="hidden" name="${name}" value="${value}">`;
const notice = (text) => text && html`<p class="problem" role="alert">${text}</p>`;

const EMAIL = html`type="email" autocomplete="email" maxlength="254"`;
const NAME = html`autocomplete="name" maxlength="100"`;
const CODE = html`inputmode="numeric" autocomplete="one-time-code" maxlength="12"`;
const BOOKING = html`autocomplete="off" maxlength="40"`;

// The site's terms of use, as the plain text they are, and the box that accepts them.
const terms = ({ accepted, problem }) => html`
<details>
<summary>Read the terms of use</summary>
<div class="terms">${settings.terms}</div>
</details>
${problem && html`<p class="problem" id="terms-problem">${problem}</p>`}
<label class="tick"><input name="terms" type="checkbox" value="accepted" required ${accepted && html`checked`}
	${problem && html`aria-invalid="true" aria-describedby="terms-problem"`}> I accept this network's terms of use.</label>`;

/** The first page. `problems` names the fields to fix; `trouble` is about the whole form. */
export function signUpPage({ token, name, email, booking, accepted, problems = {}, trouble }) {
	const signUp = html`
<p>${settings.welcomeText}</p>
<form method="post" action="${BASE}sign-up">
${hidden('token', token)}
${field({ name: 'name', label: 'Your name', value: name, problem: problems.name, more: NAME })}
${field({ name: 'email', label: 'E-mail address', value: email, problem: problems.email, more: EMAIL })}
${settings.bookingUrl && field({ name: 'booking', label: 'Booking reference', value: booking, problem: problems.booking, more: BOOKING })}
${settings.terms && terms({ accepted, problem: problems.terms })}
<button>Sign up</button>
</form>`;
	const haveAccount = html`
<h2>Already have Wi-Fi here?</h2>
<p>We can add this device to the Wi-Fi account you have, with a code we send to its e-mail address.</p>
<form method="post" action="${BASE}ask-for-code">
${hidden('token', token)}
${field({ name: 'account', label: "Your account's e-mail address", value: '', problem: problems.account, more: EMAIL })}
<button class="second">E-mail me a code</button>
</form>`;
	const closed = html`<p>New sign-ups are closed. Ask the site for help.</p>`;
	// A button for each company or Google sign-in. Offered where a new person can
	// sign up, or a person with an account can add this device to it.
	const buttons = settings.signInWith.reduce(
		(all, name) => html`${all}<button class="second" name="provider" value="${name}">${name}</button>`,
		html``
	);
	// A button can make an account too, and has no box to tick.
	const providers = html`
<p>Or sign in with your work or Google account${settings.terms && settings.signUp && '. By signing in you accept the terms of use.'}</p>
<form method="post" action="${BASE}sign-in/provider">
${hidden('token', token)}
${buttons}
</form>`;
	return page(
		'Sign up',
		html`<h1>Sign up for Wi-Fi</h1>
${notice(trouble)}
${settings.signUp ? signUp : closed}
${settings.signInWith.length > 0 && (settings.signUp || settings.signInByEmail) && providers}
${settings.signInByEmail && haveAccount}`
	);
}

/** The page after a code was mailed. adari never says whether one really went out. */
export const codePage = ({ token, problem }) =>
	page(
		'Type the code',
		html`<h1>Look for our e-mail</h1>
<p>If we can send to that address, our e-mail holds an 8-digit code. It can take a minute, and it may be in your junk mail.</p>
<form method="post" action="${BASE}code">
${hidden('token', token)}
${field({ name: 'code', label: 'The code from the e-mail', value: '', problem, more: CODE })}
<button>Go on</button>
</form>
<p>No e-mail? Go back a page, check the address, and send it again.</p>`
	);

/** A new account's key. adari gives it out once, so this page is the only time it is seen. */
export const keyPage = (key) =>
	page(
		'Your Wi-Fi key',
		html`<h1>You have your own Wi-Fi key</h1>
<p class="key">${key}</p>
<p>Write it down or take a picture of it: it is shown only once.</p>
<ol>
<li>Open the Wi-Fi settings of your device.</li>
<li>Choose the network <strong>${settings.joinSsid}</strong>.</li>
<li>Type the key as the password.</li>
<li>Let your device forget the network it is on now, or it may come back here.</li>
</ol>`
	);

/**
 * On the way to a company or Google sign-in. Not a redirect: the page's forms may
 * post to it alone (POLICY's form-action), and a browser holds the redirect that
 * answers a post to that too. A refresh, or the link, is a new visit.
 */
export const goOnPage = ({ name, address }) =>
	String(html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta http-equiv="refresh" content="0;url=${address}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Signing in with ${name} - ${settings.siteName}</title>
<link rel="stylesheet" href="${BASE}page.css">
</head>
<body>
<header>${settings.siteName}</header>
<main><h1>Signing in with ${name}</h1>
<p><a href="${address}" rel="noreferrer">Go on to its sign-in page</a></p></main>
${whoToAsk}
</body>
</html>`);

/** A page with one thing to say, and a way to start again where that can help. */
export const messagePage = ({ title, message, startAgain }) =>
	page(
		title,
		html`<h1>${title}</h1>
<p>${message}</p>
${
	startAgain &&
	html`<p><a href="${START_AGAIN}">Start again</a></p>
<p>If that does not help, leave this Wi-Fi network and join it again.</p>`
}`
	);

/**
 * The page a person waits on while adari connects the device. follow.js asks for
 * new words every few seconds; where no script runs, the button does.
 */
export const waitingPage = ({ ticket, words }) =>
	page(
		words.title,
		html`<h1 id="title" tabindex="-1">${words.title}</h1>
<p id="message" role="status">${words.message}</p>
${
	!words.final &&
	html`<form method="get" action="${BASE}progress" id="follow"
	data-address="${BASE}progress?ticket=${encodeURIComponent(ticket)}"
	data-ask-again-in="${words.askAgainInS}" data-leaves-in="${words.leavesInS ?? 0}">
${hidden('ticket', ticket)}
<button class="second">Check again</button>
</form>
<script src="${BASE}follow.js"></script>`
}`
	);

export const TRY_LATER =
	'This is not working right now. Try again in a few minutes, or ask the site for help.';

export const badLink = {
	title: 'This link does not work any more',
	message: 'Sign-in links last a few minutes.',
	startAgain: true
};
// Two ways to have an account and get no key here. Never say that a person has a
// key: where adari moves devices itself, nobody was ever shown one.
export const alreadyRegistered = {
	title: 'This address has signed up already',
	message: settings.signInByEmail
		? 'To add this device, start again and ask for a code under "Already have Wi-Fi here?".'
		: `If you were given a Wi-Fi key, join ${settings.joinSsid} with it. If not, ask the site for help.`,
	startAgain: true
};
export const notMoved = {
	title: 'This device could not be connected by itself',
	message: `If you have a Wi-Fi key, join ${settings.joinSsid} with it. If not, ask the site for help.`
};

/** What to say for each reason adari can give for turning a person down. */
export const REFUSED = {
	not_walled: {
		title: 'This device is not on the sign-up network',
		message: 'Join the sign-up network first.',
		startAgain: true
	},
	token_expired: badLink,
	token_mismatch: badLink,
	username_taken: {
		title: 'This address cannot be used',
		message:
			'One very much like it has signed up already. Go back and type another address, or ask the site for help.'
	},
	token_reused: { ...badLink, message: 'It has been used to sign up another address.' },
	release_in_flight: {
		title: 'This device is being signed in already',
		message: 'If it has no internet in a minute, turn Wi-Fi off and on.'
	},
	device_registered_elsewhere: {
		title: 'This device belongs to another account',
		message: ASK_THE_SITE
	},
	device_disabled: { title: 'This device is turned off here', message: ASK_THE_SITE },
	account_disabled: { title: 'This account is turned off', message: ASK_THE_SITE },
	devices_online_limit: {
		title: 'Too many devices are online',
		message: 'Turn Wi-Fi off on another of your devices and try again, or ask the site for help.',
		startAgain: true
	},
	licence_limit: { title: 'No new sign-ups right now', message: ASK_THE_SITE },
	sign_up_closed: { title: 'New sign-ups are closed', message: ASK_THE_SITE },
	sign_in_closed: { title: 'This is not offered here', message: ASK_THE_SITE },
	// A company or Google sign-in's.
	provider_unavailable: {
		title: 'That sign-in cannot be reached just now',
		message: 'Try again in a minute, or sign up with the form.',
		startAgain: true
	},
	return_refused: {
		title: 'That sign-in took too long, or was already used',
		message: 'Start again and choose it once more.',
		startAgain: true
	},
	email_not_taken: {
		title: 'That sign-in is not for your address here',
		message: 'Start again and sign up with the form.',
		startAgain: true
	},
	email_not_verified: { title: 'That sign-in did not confirm your address', message: ASK_THE_SITE },
	no_email: { title: 'That sign-in did not give your e-mail address', message: ASK_THE_SITE },
	account_refused: { title: 'This address cannot be used here', message: ASK_THE_SITE }
};

/** A return from a company or Google sign-in that this browser did not begin, or that did not finish. */
export const providerCancelled = {
	title: 'That sign-in did not finish',
	message: 'Start again to try it once more, or sign up with the form.',
	startAgain: true
};
