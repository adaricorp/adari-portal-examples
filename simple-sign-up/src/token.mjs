// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// The token adari puts in the address it sends a device to: a JWT, signed with
// HS256, that says which device this is and which portal it was sent to.
import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_LENGTH = 4096;
const CLOCK_LEEWAY_S = 60;

const hmac = (secret, text) => createHmac('sha256', secret).update(text).digest('base64url');

function same(a, b) {
	const [left, right] = [Buffer.from(a), Buffer.from(b)];
	return left.length === right.length && timingSafeEqual(left, right);
}

function json(part) {
	try {
		return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) ?? {};
	} catch {
		return {};
	}
}

/**
 * The reason a token is no good, or null when it is good. The reason is for the
 * log, never for the person.
 *
 * `fresh` also asks that it has not expired. Ask that when the page opens, not
 * when a form comes back: people take longer than a link lives, and adari takes
 * a token back for a day while the device keeps its address.
 */
export function tokenProblem(token, { keys, portal, fresh, now = Date.now() / 1000 }) {
	if (typeof token !== 'string' || token.length > MAX_LENGTH) return 'malformed';
	if (!/^[\w-]+\.[\w-]+\.[\w-]*$/.test(token)) return 'malformed';
	const [header, payload, signature] = token.split('.');
	// The token never chooses how it is checked: anything but HS256 is refused.
	if (json(header).alg !== 'HS256') return 'bad_algorithm';
	// Several keys are listed while adari changes from one to the next.
	if (!keys.some(({ secret }) => same(hmac(secret, `${header}.${payload}`), signature))) {
		return 'bad_signature';
	}
	const claims = json(payload);
	if (claims.aud !== portal) return 'wrong_audience';
	if (typeof claims.exp !== 'number') return 'no_expiry';
	if (fresh && now > claims.exp + CLOCK_LEEWAY_S) return 'expired';
	// adari did not know which device it was sending here, so it cannot sign it in.
	if (typeof claims.mac !== 'string') return 'no_device';
	return null;
}

// The progress page has to know which sign-in it is about, and adari's answer
// to the sign-up is the only place that says so. The page hands that id to the
// browser, sealed, so that nobody can ask about another person's sign-in.
// "progress:" keeps these seals apart from the tokens the same key signs.

export function sealTicket(id, keys, now = Date.now()) {
	const text = `${id}.${Math.floor(now / 1000)}`;
	return `${text}.${hmac(keys[0].secret, `progress:${text}`)}`;
}

/** The sign-in's id and when it was made, or null for a ticket this page did not make. */
export function openTicket(ticket, keys) {
	const [, text, id, seconds, seal] =
		/^((.{1,200})\.(\d{1,12}))\.([\w-]{43})$/.exec(ticket ?? '') ?? [];
	if (!text || !keys.some(({ secret }) => same(hmac(secret, `progress:${text}`), seal)))
		return null;
	return { id, since: Number(seconds) * 1000 };
}
