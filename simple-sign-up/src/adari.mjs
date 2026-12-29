// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// The six calls this page makes to adari.
import { settings } from './settings.mjs';

const ANSWER_WITHIN_MS = 15_000;

/**
 * Make one call. The answer is `{ status, body, retryAfterS }`; `status` is 0 when
 * adari gave none, or one that is not JSON. Never make a sign-in call again by itself: one
 * that got no answer may have made the account.
 */
async function call(method, path, body) {
	const portal = encodeURIComponent(settings.portal);
	try {
		const response = await fetch(`${settings.apiUrl}v1/captive-portals/${portal}/${path}`, {
			method,
			headers: {
				authorization: `Bearer ${settings.apiKey}`,
				accept: 'application/json',
				...(body && { 'content-type': 'application/json' })
			},
			body: body && JSON.stringify(body),
			// A redirect would carry what the person typed to an address nobody configured.
			redirect: 'error',
			signal: AbortSignal.timeout(ANSWER_WITHIN_MS)
		});
		return {
			status: response.status,
			body: parsed(await response.text()),
			retryAfterS: Number(response.headers.get('retry-after'))
		};
	} catch (error) {
		return { status: 0, body: {}, error: error.cause?.code ?? error.name };
	}
}

/**
 * An answer's body as JSON, or `{}` when it is not JSON: such as the web front end's
 * `429` when this page has made too many calls, which is judged by its status alone.
 */
function parsed(text) {
	try {
		return JSON.parse(text) ?? {};
	} catch {
		return {};
	}
}

/** Sign a new person up: their account, and this device in it. */
export const signUp = ({ token, name, email, address }) =>
	call('POST', 'sign-ins', {
		token,
		username: email,
		account: {
			full_name: name,
			email,
			policy: settings.accountPolicy,
			psk: { generate: true }
		},
		client_address: address
	});

/** Have a code mailed to a person who has an account already. */
export const askForCode = ({ token, email, address }) =>
	call('POST', 'sign-in-codes', { token, email, client_address: address });

/** Finish either of the two with the code from the mail. */
export const confirmCode = ({ token, code, address }) =>
	call('POST', 'code-confirmations', { token, one_time_code: code, client_address: address });

/** Ask where to send a person who chose a company or Google sign-in. */
export const beginProvider = ({ token, provider }) =>
	call('POST', 'provider-sign-ins', { token, provider });

/** Finish one with what the person came back with: the sign-up's answer, or a code mailed first. */
export const providerReturn = ({ token, state, code, address }) =>
	call('POST', 'provider-returns', { token, state, code, client_address: address });

/** How a sign-in is going. */
export const progress = (id) => call('GET', `sign-ins/${encodeURIComponent(id)}/progress`);
