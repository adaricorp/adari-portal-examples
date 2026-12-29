// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// What the page is told when it starts, from its environment. Everything is
// checked here, once: a page that starts is a page that can work.
import { readFileSync } from 'node:fs';

const problems = [];
// Said when the page starts, which it does all the same.
const warnings = [];

function required(name) {
	const value = process.env[name]?.trim();
	if (!value) problems.push(`${name} is not set`);
	return value || '';
}

function address(name) {
	const value = required(name);
	if (value && !/^https?:$/.test(URL.parse(value)?.protocol ?? '')) {
		problems.push(`${name} is not an http:// or https:// address`);
	}
	return value.endsWith('/') ? value : `${value}/`;
}

// Secrets come in files, so that they never show in a list of processes.
function fromFile(name, read) {
	const path = required(name);
	if (!path) return null;
	try {
		return read(readFileSync(path, 'utf8'));
	} catch (error) {
		problems.push(`${name}: ${error.message}`);
		return null;
	}
}

function tokenKeys(text) {
	const keys = JSON.parse(text);
	const good = (key) => typeof key?.id === 'string' && typeof key.secret === 'string' && key.secret;
	if (!Array.isArray(keys) || !keys.length || !keys.every(good)) {
		throw new Error('it does not hold a list of keys, each with an "id" and a "secret"');
	}
	return keys;
}

// The company or Google sign-ins adari offers here: a JSON list of up to 4
// names, each a button's words. adari keeps everything else about them, the
// secret included. A button's name never stops the page: one it cannot use is
// left out with a warning, and the form and the other buttons work. A name
// listed again is left out after its first, the one adari takes for that name.
function signInWith(name) {
	const text = process.env[name]?.trim();
	if (!text) return [];
	let listed;
	try {
		listed = JSON.parse(text);
	} catch {
		listed = null;
	}
	if (!Array.isArray(listed) || listed.length > 4) {
		warnings.push(`${name} is not a JSON list of up to 4 names: no button is shown`);
		return [];
	}
	const names = [];
	listed.forEach((each, i) => {
		const good =
			typeof each === 'string' &&
			each &&
			each.trim() === each &&
			[...each].length <= 64 &&
			!/[\u0000-\u001f\u007f]/.test(each);
		if (!good) {
			warnings.push(`${name}: name ${i + 1} is left out: it is not 1 to 64 characters of text`);
		} else if (names.includes(each)) {
			warnings.push(`${name}: name ${i + 1} is left out: it is listed before`);
		} else {
			names.push(each);
		}
	});
	return names;
}

// An address that may be left out: null then.
function optionalAddress(name) {
	return process.env[name]?.trim() ? address(name) : null;
}

// A file that may be left out: null then. One that is named has to be readable:
// a page that starts without the terms its site has would sign people up without them.
function optionalFile(name, read) {
	return process.env[name]?.trim() ? fromFile(name, read) : null;
}

function plainText(text) {
	if (!text.trim()) throw new Error('it holds no text');
	return text;
}

function oneKey(text) {
	const key = text.split('\n')[0].trim();
	if (!key) throw new Error('it holds no key');
	return key;
}

export const settings = {
	port: Number(process.env.PORT || 3000),
	portal: required('PORTAL_NAME'),
	publicUrl: address('PORTAL_PUBLIC_URL'),
	apiUrl: address('ADARI_API_URL'),
	apiKey: fromFile('ADARI_API_KEY_FILE', oneKey),
	tokenKeys: fromFile('PORTAL_TOKEN_KEYS_FILE', tokenKeys),
	// The header adari's front end puts the browser's address in. adari sets this
	// for a page it runs. Leave it out anywhere else: anyone can send a header.
	addressHeader: process.env.ADDRESS_HEADER?.toLowerCase() || null,
	// The Wi-Fi network a person joins with their key, and the Policy of new accounts.
	joinSsid: required('PORTAL_SETTING_JOIN_SSID'),
	accountPolicy: required('PORTAL_SETTING_ACCOUNT_POLICY'),
	siteName: process.env.PORTAL_SETTING_SITE_NAME || 'Wi-Fi',
	// Who a person asks for help here, and the terms of use they accept to sign up:
	// the site's own words, each null where it gives none.
	whoToAsk: process.env.PORTAL_SETTING_WHO_TO_ASK || null,
	terms: optionalFile('PORTAL_SETTING_TERMS_FILE', plainText),
	signUp: process.env.PORTAL_SETTING_SIGN_UP !== 'closed',
	signInByEmail: process.env.PORTAL_SETTING_SIGN_IN === 'email',
	signInWith: signInWith('PORTAL_SETTING_SIGN_IN_WITH'),
	// This example's own settings. Add yours in the same way.
	welcomeText: process.env.PORTAL_SETTING_WELCOME_TEXT || 'Sign up to use the Wi-Fi.',
	// A booking system that a person's booking reference is checked with before they
	// sign up (booking.mjs), and the folder with the operator's secrets, its key among them.
	bookingUrl: optionalAddress('PORTAL_SETTING_BOOKING_URL'),
	secretsDir: process.env.PORTAL_SECRETS_DIR?.trim() || null
};

if (!Number.isInteger(settings.port)) problems.push('PORT is not a number');
for (const warning of warnings) console.log(JSON.stringify({ level: 'warn', msg: warning }));
if (problems.length) {
	for (const problem of problems) console.error(JSON.stringify({ level: 'error', msg: problem }));
	process.exit(1);
}
