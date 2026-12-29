// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// A stand-in for adari, for the tests and for trying the page on your own
// computer. It answers the page's four calls in adari's shapes, and refuses a
// call that sends anything contract.json does not list.
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

export const CONTRACT = JSON.parse(readFileSync(new URL('contract.json', import.meta.url)));
export const PORTAL = 'lobby';
export const API_KEY = 'stand-in-key-0123456789abcdef';
// Two, as while adari changes from one key to the next.
export const TOKEN_KEYS = [
	{ id: 'new', secret: 'stand-in-secret-0123456789abcdefghijklmnop' },
	{ id: 'old', secret: 'an-older-secret-0123456789abcdefghijklmnop' }
];

/** Where the stand-in sends a person who chose a company or Google sign-in. */
export const PROVIDER_ADDRESS = 'https://id.example.test/auth?state=s1&client_id=page';

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A token as adari makes one. Give other claims, another header or another secret to make a bad one. */
export function token({ claims, header, secret = TOKEN_KEYS[0].secret } = {}) {
	const now = Math.floor(Date.now() / 1000);
	const text = [
		base64url({ alg: 'HS256', kid: TOKEN_KEYS[0].id, typ: 'JWT', ...header }),
		base64url({
			iss: 'gateway.example.net',
			aud: PORTAL,
			iat: now,
			exp: now + 600,
			jti: randomBytes(9).toString('hex'),
			mac: 'aa:bb:cc:dd:ee:ff',
			ip: '127.0.0.1',
			net: 'Onboarding',
			vlan: 120,
			...claims
		})
	].join('.');
	return `${text}.${createHmac('sha256', secret).update(text).digest('base64url')}`;
}

/** The values of an answer that contract.json says the page reads, and no other. */
function only(answer, reads) {
	const kept = {};
	for (const name of reads) {
		const [first, second] = name.split('.');
		if (second) kept[first] = { [second]: answer[first]?.[second] ?? null };
		else kept[first] = answer[first] ?? null;
	}
	return kept;
}

/** The names of every value in a call's body: `account.psk.generate`. */
export const names = (value, before = '') =>
	Object.entries(value).flatMap(([name, inner]) =>
		inner && typeof inner === 'object' ? names(inner, `${before}${name}.`) : `${before}${name}`
	);

/**
 * Start the stand-in. The options can be changed while it runs:
 * `release`: `none`, `disconnect` or `same_network`, as the portal entry's;
 * `mailCode`: check each sign-up by a mailed code;
 * `refuse`: `{ status, code, retryAfterS }`, the answer to every call but a progress read;
 * `refuseProgress`: the same, to a progress read;
 * `redirectTo`: an address every call is redirected to; `silent`: never answer;
 * `answer`: values that replace those in the next answers.
 * It keeps `calls`, every call it got with a good key, `requests`, how many it got
 * in all, and `mails`, every code it would have sent.
 */
export async function startAdari(options = {}) {
	const stub = {
		release: 'none',
		mailCode: false,
		refuse: null,
		refuseProgress: null,
		redirectTo: null,
		silent: false,
		answer: {},
		accounts: new Set(),
		signIns: new Map(),
		calls: [],
		requests: 0,
		mails: [],
		// Who comes back from a company or Google sign-in, and whether it vouched for them.
		provider: { email: 'ana@example.com', vouched: true },
		...options
	};

	function signIn(email) {
		const isNew = !stub.accounts.has(email);
		stub.accounts.add(email);
		const { release } = stub;
		const firstStep = {
			none: 'join_other_network',
			disconnect: 'wait_for_reconnect',
			same_network: 'wait_for_release'
		};
		const dueAt = release === 'disconnect' ? new Date(Date.now() + 5000).toISOString() : null;
		const record = {
			id: `signin-${stub.signIns.size + 1}`,
			state: release === 'none' ? 'recorded' : 'release_pending',
			next_step: firstStep[release],
			release: { mode: release, disconnect_at: dueAt },
			due_at: dueAt,
			account_created: isNew,
			psk: isNew ? 'copper-tulip-canyon-velvet' : null,
			...stub.answer
		};
		stub.signIns.set(record.id, record);
		// Like the real one, it connects the device some seconds later. What it then
		// says is the next step is for a device that still asks.
		const connected = () => {
			record.state = 'released';
			record.next_step = release === 'disconnect' ? 'reconnect_manually' : 'stay_on_network';
		};
		if (release !== 'none') setTimeout(connected, stub.connectsAfterMs ?? 12_000).unref();
		return [isNew ? 201 : 200, only(record, CONTRACT.calls['sign-up'].reads)];
	}

	function mail(email) {
		stub.mails.push({ email, code: String(randomInt(1e8)).padStart(8, '0') });
		stub.onMail?.(stub.mails.at(-1));
		return [202, { code_sent: true, expires_in_seconds: 900 }];
	}

	const refusal = (status, code) => [status, { detail: 'Why, in a sentence.', code }];

	function answerTo(call, body, id) {
		if (call === 'progress') {
			const record = stub.signIns.get(id);
			if (stub.refuseProgress) return refusal(stub.refuseProgress.status, stub.refuseProgress.code);
			if (!record) return refusal(404, 'unknown_sign_in');
			return [200, only(record, CONTRACT.calls.progress.reads)];
		}
		if (stub.refuse) return refusal(stub.refuse.status, stub.refuse.code);
		if (call === 'sign-up') return stub.mailCode ? mail(body.username) : signIn(body.username);
		if (call === 'ask-for-code') return mail(body.email);
		if (call === 'provider-sign-in') return [200, { address: PROVIDER_ADDRESS }];
		if (call === 'provider-return') {
			// A code first where an account holds the address, or the provider did not vouch.
			const { email, vouched } = stub.provider;
			return stub.accounts.has(email) || !vouched ? mail(email) : signIn(email);
		}
		const sent = stub.mails.at(-1);
		if (!sent || sent.code !== body.one_time_code) return refusal(403, 'code_refused');
		return signIn(sent.email);
	}

	const routes = Object.entries(CONTRACT.calls).map(([call, { method, path }]) => ({
		call,
		method: method.toUpperCase(),
		path: new RegExp(`^${path.replace('{portal}', PORTAL).replace('{id}', '([^/]+)')}$`)
	}));

	const server = createServer(async (request, response) => {
		stub.requests += 1;
		const chunks = [];
		for await (const chunk of request) chunks.push(chunk);
		const reply = ([status, body]) => {
			const retryAfter = status === 429 && stub.refuse?.retryAfterS;
			response.writeHead(status, {
				'content-type': 'application/json',
				...(retryAfter && { 'retry-after': retryAfter })
			});
			response.end(JSON.stringify(body));
		};
		// The web front end's own refusal, before adari: this page has made too many calls.
		// As the front end answers it: a wait in seconds, and a body that is not JSON.
		if (stub.limited) {
			response.writeHead(429, { 'retry-after': '1' });
			return response.end('Too Many Requests');
		}
		const route = routes.find(
			({ method, path }) => method === request.method && path.test(request.url)
		);
		if (!route) return reply([404, { detail: 'Not Found' }]);
		if (request.headers.authorization !== `Bearer ${API_KEY}`)
			return reply(refusal(401, 'not_authenticated'));
		const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
		stub.calls.push({ call: route.call, body });
		if (stub.silent) return;
		if (stub.redirectTo) return response.writeHead(307, { location: stub.redirectTo }).end();
		const unknown = names(body).filter((name) => !CONTRACT.calls[route.call].sends.includes(name));
		if (unknown.length) return reply([422, { detail: `unknown: ${unknown}`, code: 'validation' }]);
		return reply(
			answerTo(route.call, body, decodeURIComponent(route.path.exec(request.url)[1] ?? ''))
		);
	});
	await new Promise((up) => server.listen(stub.port ?? 0, '127.0.0.1', up));
	stub.url = `http://127.0.0.1:${server.address().port}/`;
	stub.stop = () => {
		server.closeAllConnections();
		return new Promise((down) => server.close(down));
	};
	return stub;
}
