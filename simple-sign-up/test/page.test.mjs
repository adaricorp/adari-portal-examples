// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// The page as a program, against the stand-in for adari.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { sealTicket } from '../src/token.mjs';
import {
	CONTRACT,
	names,
	PORTAL,
	PROVIDER_ADDRESS,
	startAdari,
	token,
	TOKEN_KEYS
} from './adari.mjs';
import { startPage } from './page.mjs';

let adari, page;
before(async () => {
	adari = await startAdari();
	page = await startPage(adari, {
		PORTAL_SETTING_SIGN_IN: 'email',
		ADDRESS_HEADER: 'x-forwarded-for'
	});
	assert.ok(page.url, page.log());
});
after(async () => {
	await page?.stop();
	await adari?.stop();
});

const reset = (options = {}) => {
	const plain = {
		release: 'none',
		mailCode: false,
		refuse: null,
		refuseProgress: null,
		redirectTo: null,
		silent: false,
		limited: false,
		answer: {},
		provider: { email: 'ana@example.com', vouched: true }
	};
	Object.assign(adari, plain, options);
	adari.calls.length = 0;
	adari.mails.length = 0;
	adari.accounts.clear();
};
const open = (path, headers) => fetch(page.url + path, { headers });
const post = (path, fields, headers = { 'x-forwarded-for': '198.51.100.7, 10.0.0.9' }) =>
	fetch(page.url + path, { method: 'POST', headers, body: new URLSearchParams(fields) });
const person = (more) => ({ token: token(), name: 'Ana Ruiz', email: 'Ana@Example.com ', ...more });
const ticketIn = (html) => /name="ticket" value="([^"]+)"/.exec(html)?.[1];
const now = () => Math.floor(Date.now() / 1000);

describe('the link', () => {
	test('a good one opens the form, with the token in it unchanged', async () => {
		const link = token();
		const answer = await open(`/?token=${link}`);
		assert.equal(answer.status, 200);
		assert.ok((await answer.text()).includes(`name="token" value="${link}"`));
	});

	const bad = {
		'no token': '',
		'not a token': 'abc',
		'one with a changed signature': token().slice(0, -2) + 'xx',
		'one another key signed': token({ secret: 'another-secret-0123456789abcdefghijk' }),
		'one that says it needs no signature': token({ header: { alg: 'none' } }),
		'one that names another algorithm': token({ header: { alg: 'HS512' } }),
		'one for another portal': token({ claims: { aud: 'pool' } }),
		'one that never expires': token({ claims: { exp: undefined } }),
		'one that expired': token({ claims: { exp: now() - 120 } }),
		'one that names no device': token({ claims: { mac: null } }),
		'one that is far too long': token({ claims: { more: 'x'.repeat(5000) } })
	};
	for (const [what, value] of Object.entries(bad)) {
		test(`${what} is refused, and adari is not asked`, async () => {
			reset();
			const landing = await open(`/?token=${encodeURIComponent(value)}`);
			assert.equal(landing.status, 400);
			assert.ok(!(await landing.text()).includes('<form'));
			if (what !== 'one that expired') {
				assert.equal((await post('/sign-up', person({ token: value }))).status, 400);
			}
			assert.equal(adari.calls.length, 0);
		});
	}

	test('one signed with the older of two keys is good', async () => {
		reset({ release: 'disconnect' });
		const old = token({ secret: TOKEN_KEYS[1].secret });
		assert.equal((await open(`/?token=${old}`)).status, 200);
		assert.equal((await post('/sign-up', person({ token: old }))).status, 200);
	});

	test('a form sent after the link expired still goes to adari, which decides', async () => {
		reset();
		const old = token({ claims: { exp: now() - 3600 } });
		assert.equal((await post('/sign-up', person({ token: old }))).status, 200);
		assert.equal(adari.calls[0].body.token, old);
	});
});

describe('signing up', () => {
	test('sends adari what it needs, and shows the key', async () => {
		reset();
		const link = token();
		const answer = await post('/sign-up', person({ token: link }));
		const html = await answer.text();
		assert.equal(answer.status, 200);
		assert.ok(html.includes('copper-tulip-canyon-velvet') && html.includes('Guest-WiFi'));
		assert.deepEqual(adari.calls, [
			{
				call: 'sign-up',
				body: {
					token: link,
					username: 'ana@example.com',
					account: {
						full_name: 'Ana Ruiz',
						email: 'ana@example.com',
						policy: 'guests',
						psk: { generate: true }
					},
					// The last address is the front end's. The one before it is the browser's word.
					client_address: '10.0.0.9'
				}
			}
		]);
		assert.deepEqual(
			names(adari.calls[0].body).sort(),
			[...CONTRACT.calls['sign-up'].sends].sort()
		);
	});

	test('names no address when the front end gave none', async () => {
		reset();
		await post('/sign-up', person(), {});
		assert.ok(!('client_address' in adari.calls[0].body));
	});

	test('believes no header where adari did not name one', async () => {
		const other = await startPage(adari);
		try {
			reset();
			const headers = { 'x-forwarded-for': '10.0.0.9' };
			await fetch(`${other.url}/sign-up`, {
				method: 'POST',
				headers,
				body: new URLSearchParams(person())
			});
			assert.ok(!('client_address' in adari.calls[0].body));
		} finally {
			await other.stop();
		}
	});

	test('a field to mend comes back with what was typed, and adari is not asked', async () => {
		reset();
		const answer = await post('/sign-up', person({ name: '"><script>x</script>', email: 'ana' }));
		const html = await answer.text();
		assert.equal(answer.status, 400);
		assert.ok(html.includes('&quot;&gt;&lt;script&gt;') && !html.includes('<script>x'));
		assert.ok(html.includes('value="ana"') && html.includes('aria-invalid="true"'));
		assert.equal(adari.calls.length, 0);
	});

	test('two taps on the button are one sign-up, and both get the key', async () => {
		reset();
		const typed = person();
		const pages = await Promise.all([post('/sign-up', typed), post('/sign-up', typed)]);
		// The second tap can also come just after adari answered the first.
		pages.push(await post('/sign-up', typed));
		for (const answer of pages) assert.ok((await answer.text()).includes('copper-tulip'));
		assert.equal(adari.calls.length, 1);
	});

	test('that answer is for the same person, browser and link alone', async () => {
		reset();
		const typed = person();
		await post('/sign-up', typed);
		const other = person({ token: typed.token, email: 'ben@example.com' });
		assert.ok((await (await post('/sign-up', other)).text()).includes('copper-tulip'));
		assert.deepEqual(
			adari.calls.map(({ body }) => body.username),
			['ana@example.com', 'ben@example.com']
		);
		const elsewhere = await post('/sign-up', typed, { 'x-forwarded-for': '203.0.113.9' });
		assert.ok(!(await elsewhere.text()).includes('copper-tulip'));
		const renamed = await post('/sign-up', { ...typed, name: 'Somebody Else' });
		assert.ok(!(await renamed.text()).includes('copper-tulip'));
	});

	test('that answer, and the key in it, is forgotten after 5 seconds', async () => {
		reset();
		const typed = person();
		await post('/sign-up', typed);
		await new Promise((later) => setTimeout(later, 5_500));
		assert.ok(!(await (await post('/sign-up', typed)).text()).includes('copper-tulip'));
	});

	test('two taps mail one code, and send the typed code once', async () => {
		reset();
		const link = token();
		const ask = () => post('/ask-for-code', { token: link, account: 'ana@example.com' });
		await Promise.all([ask(), ask()]);
		assert.equal(adari.mails.length, 1);
		const { code } = adari.mails[0];
		const pages = await Promise.all([1, 2].map(() => post('/code', { token: link, code })));
		for (const answer of pages) assert.ok((await answer.text()).includes('copper-tulip'));
		assert.deepEqual(
			adari.calls.map(({ call }) => call),
			['ask-for-code', 'code']
		);
	});

	test('a sign-up that did not work can be sent again at once', async () => {
		reset({ refuse: { status: 503, code: 'unavailable' } });
		const typed = person();
		assert.equal((await post('/sign-up', typed)).status, 502);
		adari.refuse = null;
		assert.equal((await post('/sign-up', typed)).status, 200);
	});

	test('an address that has signed up already gets no key, and is told of the other form', async () => {
		reset();
		adari.accounts.add('ana@example.com');
		const answer = await post('/sign-up', person());
		assert.equal(answer.status, 409);
		const html = await answer.text();
		assert.ok(html.includes('signed up already') && html.includes('Already have Wi-Fi here?'));
	});

	test('an address adari cannot take is turned back on the form', async () => {
		reset();
		for (const email of [
			"o'brien@example.com",
			'_ana@example.com',
			'ana&bo@example.com',
			'ana@-x.com',
			'ana@x'
		]) {
			const answer = await post('/sign-up', person({ email }));
			assert.equal(answer.status, 400, email);
			assert.ok((await answer.text()).includes('only letters, digits'), email);
		}
		for (const email of ['ana.ruiz+wifi@mail.example.co.uk', '9_a-b@example.com']) {
			assert.equal((await post('/sign-up', person({ email }))).status, 200, email);
		}
		assert.equal(adari.calls.length, 2);
	});

	test('what a person typed is never sent on to an address adari redirects to', async (t) => {
		const elsewhere = await startAdari();
		t.after(() => elsewhere.stop());
		reset({ redirectTo: `${elsewhere.url}v1/captive-portals/${PORTAL}/sign-ins` });
		assert.equal((await post('/sign-up', person())).status, 502);
		assert.equal(elsewhere.requests, 0);
	});

	test('a next step this page does not know is read as "join the other network"', async () => {
		reset({ answer: { next_step: 'something_new' } });
		assert.ok((await (await post('/sign-up', person())).text()).includes('copper-tulip'));
	});

	test('the two steps that need no waiting say what to do', async () => {
		reset({ answer: { next_step: 'stay_on_network' } });
		assert.ok((await (await post('/sign-up', person())).text()).includes('You are online'));
		reset({ answer: { next_step: 'reconnect_manually' } });
		assert.ok((await (await post('/sign-up', person())).text()).includes('Turn Wi-Fi off and on'));
	});

	test('a form that is too long is turned away', async () => {
		reset();
		assert.equal((await post('/sign-up', person({ more: 'x'.repeat(40_000) }))).status, 400);
		assert.equal(adari.calls.length, 0);
	});
});

describe('a code by e-mail', () => {
	test('a sign-up that adari checks by mail is finished with the code', async () => {
		reset({ mailCode: true });
		const { token: link, ...typed } = person();
		assert.ok(
			(await (await post('/sign-up', { token: link, ...typed })).text()).includes('8-digit code')
		);
		const { code } = adari.mails[0];
		const wrong = await post('/code', {
			token: link,
			code: code === '00000000' ? '11111111' : '00000000'
		});
		assert.equal(wrong.status, 403);
		assert.ok((await wrong.text()).includes('did not work'));
		const right = await post('/code', {
			token: link,
			code: ` ${code.slice(0, 4)} ${code.slice(4)}`
		});
		assert.ok((await right.text()).includes('copper-tulip'));
		const sent = adari.calls.at(-1);
		assert.equal(sent.call, 'code');
		assert.deepEqual(names(sent.body).sort(), [...CONTRACT.calls.code.sends].sort());
	});

	test('a person who has an account adds this device to it', async () => {
		reset({ release: 'disconnect' });
		adari.accounts.add('ana@example.com');
		const link = token();
		const asked = await post('/ask-for-code', { token: link, account: 'ana@example.com' });
		assert.ok((await asked.text()).includes('8-digit code'));
		assert.deepEqual(
			names(adari.calls[0].body).sort(),
			[...CONTRACT.calls['ask-for-code'].sends].sort()
		);
		const html = await (await post('/code', { token: link, code: adari.mails[0].code })).text();
		assert.ok(html.includes('join again with internet') && !html.includes('copper-tulip'));
	});

	test('anything but 8 digits is not sent', async () => {
		reset();
		assert.equal((await post('/code', { token: token(), code: '1234' })).status, 400);
		assert.equal(adari.calls.length, 0);
	});
});

describe('while adari connects the device', () => {
	const waiting = async (release) => {
		reset({ release });
		const html = await (await post('/sign-up', person())).text();
		return {
			html,
			ticket: ticketIn(html),
			record: adari.signIns.get([...adari.signIns.keys()].at(-1))
		};
	};
	const words = async (ticket) => {
		const answer = await open(`/progress?ticket=${encodeURIComponent(ticket)}`, {
			accept: 'application/json'
		});
		// The page's own script asks from the page's own address: no other may read it.
		assert.equal(answer.headers.get('access-control-allow-origin'), null);
		return answer.json();
	};

	test('a device that is moved is told so, with no key, and then that it is online', async () => {
		const { html, ticket, record } = await waiting('disconnect');
		assert.ok(html.includes('join again with internet') && !html.includes('copper-tulip'));
		assert.equal((await words(ticket)).final, undefined);
		record.state = 'released';
		assert.deepEqual(await words(ticket), {
			title: 'You are online',
			message: 'You can close this page.',
			final: true
		});
	});

	test('a device let through where it is, the same', async () => {
		const { html, record, ticket } = await waiting('same_network');
		assert.ok(html.includes('takes a few seconds') && !html.includes('copper-tulip'));
		record.state = 'released';
		const answer = await open(`/progress?ticket=${encodeURIComponent(ticket)}`);
		const later = await answer.text();
		assert.ok(later.includes('You are online') && !later.includes('Check again'));
		assert.equal(answer.headers.get('access-control-allow-origin'), null);
	});

	test('a move that waits its turn says how long, and asks less often', async () => {
		const in5Minutes = new Date(Date.now() + 290_000).toISOString();
		reset({
			release: 'disconnect',
			answer: { release: { disconnect_at: in5Minutes }, due_at: in5Minutes }
		});
		const html = await (await post('/sign-up', person())).text();
		assert.ok(html.includes('about 5 minutes') && html.includes('data-ask-again-in="60"'), html);
		assert.match(html, /data-leaves-in="2[89]\d"/);
		const { message, askAgainInS } = await words(ticketIn(html));
		assert.ok(message.includes('about 5 minutes'), message);
		assert.equal(askAgainInS, 60);
	});

	test('a sign-in that failed, ended or is gone says so', async () => {
		const { ticket, record } = await waiting('disconnect');
		Object.assign(record, { state: 'release_failed', next_step: 'join_other_network' });
		assert.equal((await words(ticket)).title, 'Something went wrong');
		Object.assign(record, { next_step: 'reconnect_manually' });
		assert.equal((await words(ticket)).title, 'One more step');
		adari.signIns.clear();
		assert.equal((await words(ticket)).title, 'Something went wrong');
	});

	test('no answer from adari says nothing about the device, and the page keeps asking', async () => {
		const { ticket } = await waiting('disconnect');
		adari.refuseProgress = { status: 503, code: 'unavailable' };
		const { title, final, askAgainInS } = await words(ticket);
		assert.deepEqual([title, final, askAgainInS], ['You are signed in', undefined, 10]);
	});

	test('a wait is measured from the sign-in, whenever the page asks', async () => {
		const { record } = await waiting('same_network');
		const signedIn = (minutesAgo) =>
			sealTicket(record.id, TOKEN_KEYS, Date.now() - minutesAgo * 60_000);
		assert.equal((await words(signedIn(1))).title, 'Connecting you to the internet');
		assert.equal((await words(signedIn(3))).title, 'This is taking longer than usual');
	});

	test('a ticket this page did not make is refused, and adari is not asked', async () => {
		const { ticket } = await waiting('disconnect');
		adari.calls.length = 0;
		for (const other of [ticket.replace(/^signin-\d+/, 'signin-999'), '', token()]) {
			assert.equal((await open(`/progress?ticket=${encodeURIComponent(other)}`)).status, 400);
		}
		assert.equal(adari.calls.length, 0);
	});
});

describe('when adari says no', () => {
	const reasons = Object.entries(CONTRACT.calls).flatMap(([call, { refusals }]) =>
		Object.entries(refusals).flatMap(([status, codes]) =>
			codes.map((code) => ({ call, status: Number(status), code }))
		)
	);
	const send = {
		'sign-up': () => post('/sign-up', person()),
		'ask-for-code': () => post('/ask-for-code', { token: token(), account: 'ana@example.com' }),
		code: () => post('/code', { token: token(), code: '12345678' })
	};
	for (const { call, status, code } of reasons.filter(({ call }) => send[call])) {
		test(`${call}: ${code} has words of its own`, async () => {
			reset({ refuse: { status, code } });
			const answer = await send[call]();
			const html = await answer.text();
			assert.ok([400, 403, 409, 429].includes(answer.status), String(answer.status));
			assert.ok(!html.includes('not working right now'), html);
		});
	}

	test('a wait is as long as adari says', async () => {
		for (const [retryAfterS, wait] of [
			[60, 'in a minute'],
			[3600, 'in an hour']
		]) {
			reset({ refuse: { status: 429, code: 'rate_limited', retryAfterS } });
			assert.ok((await (await post('/sign-up', person())).text()).includes(wait), wait);
		}
	});

	test('too many calls for the web front end is a wait, not a fault', async () => {
		reset({ limited: true });
		const answer = await post('/sign-up', person());
		assert.equal(answer.status, 429);
		const html = await answer.text();
		assert.ok(html.includes('Try again in 10 seconds'), html);
		assert.ok(!html.includes('not working right now'), html);
		assert.ok(html.includes('name="email"'), 'the form again');
	});

	test('a person whose code still works is asked for it', async () => {
		reset({ refuse: { status: 429, code: 'codes_waiting' } });
		const html = await (await post('/sign-up', person())).text();
		assert.ok(html.includes('newest code') && html.includes('name="code"'));
	});

	test('anything else is logged for whoever runs the page', async () => {
		reset({ refuse: { status: 422, code: 'policy_not_granted' } });
		const answer = await post('/sign-up', person());
		assert.equal(answer.status, 502);
		assert.ok((await answer.text()).includes('not working right now'));
		const refused = /"level":"error".*"policy_not_granted"/;
		assert.match(await page.logged(refused), refused);
	});
});

describe('the page itself', () => {
	test('it sets no cookie, is never kept, and loads from its own address alone', async () => {
		for (const path of [
			`/?token=${token()}`,
			'/page.css',
			'/follow.js',
			'/healthz',
			'/nothing-here'
		]) {
			const answer = await open(path);
			assert.equal(answer.headers.get('set-cookie'), null);
			assert.equal(answer.headers.get('cache-control'), 'no-store');
			assert.equal(answer.headers.get('referrer-policy'), 'no-referrer');
			assert.match(answer.headers.get('content-security-policy'), /^default-src 'none'/);
		}
		// And in the page, where the adari host's edge leaves it: the quotes as a browser
		// reads them in an attribute.
		const page = await (await open(`/?token=${token()}`)).text();
		const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(page);
		assert.equal(
			policy?.[1].replaceAll('&#39;', "'"),
			"default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'"
		);
	});

	test('it is up while adari is not', async () => {
		const away = await startAdari();
		const other = await startPage(away);
		await away.stop();
		try {
			const health = await fetch(`${other.url}/healthz`);
			assert.deepEqual([health.status, await health.text()], [200, 'ok\n']);
			const answer = await fetch(`${other.url}/sign-up`, {
				method: 'POST',
				body: new URLSearchParams(person())
			});
			assert.equal(answer.status, 502);
		} finally {
			await other.stop();
		}
	});

	test('it works under a path: every address in it has the path', async () => {
		const other = await startPage(adari, { PORTAL_PUBLIC_URL: 'https://wifi.example.net/lobby/' });
		try {
			reset({ release: 'disconnect' });
			const landing = await (await fetch(`${other.url}/?token=${token()}`)).text();
			const wait = await (
				await fetch(`${other.url}/sign-up`, { method: 'POST', body: new URLSearchParams(person()) })
			).text();
			const own = [...(landing + wait).matchAll(/(?:href|src|action)="(\/[^"]*)"/g)].map(
				([, address]) => address
			);
			assert.ok(own.length >= 5);
			for (const address of own) assert.ok(address.startsWith('/lobby/'), address);
		} finally {
			await other.stop();
		}
	});

	test('what is turned off has no form, and is refused when a form is sent all the same', async () => {
		const other = await startPage(adari, { PORTAL_SETTING_SIGN_UP: 'closed' });
		try {
			reset();
			const html = await (await fetch(`${other.url}/?token=${token()}`)).text();
			assert.ok(html.includes('closed') && !html.includes('<form'));
			for (const [path, fields] of [
				['/sign-up', person()],
				['/ask-for-code', { token: token(), account: 'ana@example.com' }]
			]) {
				const answer = await fetch(other.url + path, {
					method: 'POST',
					body: new URLSearchParams(fields)
				});
				assert.equal(answer.status, 403, path);
			}
			assert.equal(adari.calls.length, 0);
		} finally {
			await other.stop();
		}
	});

	test('a request that makes no sense is no error of the page', async () => {
		const { hostname, port } = new URL(page.url);
		for (const line of [
			'GET // HTTP/1.1',
			'GET http://[ HTTP/1.1',
			'POST /sign-up HTTP/1.1\r\nContent-Length: 50'
		]) {
			await new Promise((done) => {
				const socket = connect(port, hostname, () =>
					socket.end(`${line}\r\nHost: x\r\nConnection: close\r\n\r\na=b`)
				);
				socket.on('close', done).on('error', done).resume();
			});
		}
		assert.equal((await open('/healthz')).status, 200);
		assert.ok(!page.log().includes('a request failed'), page.log());
	});

	test('it stops when it is told to, at once', async () => {
		const other = await startPage(adari);
		const asked = Date.now();
		assert.equal(await other.stop(), 0);
		assert.ok(Date.now() - asked < 2500);
	});

	test('it does not start with a setting missing, and names it', async () => {
		const other = await startPage(adari, {
			PORTAL_NAME: undefined,
			ADARI_API_KEY_FILE: '/nowhere'
		});
		assert.equal(other.url, null);
		assert.match(other.log(), /PORTAL_NAME is not set/);
		assert.match(other.log(), /ADARI_API_KEY_FILE: ENOENT/);
	});

	test('its log names no person, token, code or key', async () => {
		reset({ mailCode: true });
		const typed = person();
		await post('/sign-up', typed);
		await post('/code', { token: typed.token, code: adari.mails[0].code });
		for (const secret of [
			'ana@',
			'Ana',
			typed.token.slice(-20),
			adari.mails[0].code,
			'copper-tulip',
			TOKEN_KEYS[0].secret
		]) {
			assert.ok(!page.log().includes(secret), secret);
		}
	});

	test('it needs no package: every import is Node itself or a file beside it', () => {
		const src = new URL('../src/', import.meta.url);
		for (const name of readdirSync(src).filter((file) => /\.m?js$/.test(file))) {
			for (const [, from] of readFileSync(new URL(name, src), 'utf8').matchAll(
				/\bfrom '([^']+)'|\bimport\(/g
			)) {
				assert.match(from ?? 'import()', /^(node:|\.\/[\w-]+\.mjs$)/, name);
			}
		}
	});

	test('the stand-in answers for the portal it names', () => assert.equal(PORTAL, 'lobby'));
});

describe('a company or Google sign-in', () => {
	let other;
	before(async () => {
		other = await startPage(adari, {
			PORTAL_SETTING_SIGN_IN: 'email',
			PORTAL_SETTING_SIGN_IN_WITH: '["Staff","Google"]',
			ADDRESS_HEADER: 'x-forwarded-for'
		});
		assert.ok(other.url, other.log());
	});
	after(() => other?.stop());

	const FROM = { 'x-forwarded-for': '198.51.100.7, 10.0.0.9' };
	const at = (path, init = {}) => fetch(other.url + path, { redirect: 'manual', ...init });
	const press = (fields) =>
		at('/sign-in/provider', { method: 'POST', headers: FROM, body: new URLSearchParams(fields) });
	/** A sign-in begun with Staff: its token, and the cookie the browser sends back. */
	async function begun() {
		reset();
		const link = token();
		const answer = await press({ token: link, provider: 'Staff' });
		assert.equal(answer.status, 200);
		const cookie = answer.headers.get('set-cookie').split(';')[0];
		adari.calls.length = 0;
		return { link, cookie };
	}
	const back = (cookie, query = 'state=s1&code=c1') =>
		at(`/sign-in/return?${query}`, { headers: { ...FROM, ...(cookie && { cookie }) } });

	test('the form has a button for each, and a page told none has none', async () => {
		const html = await (await at(`/?token=${token()}`)).text();
		const buttons = [...html.matchAll(/name="provider" value="([^"]+)"/g)].map((m) => m[1]);
		assert.deepEqual(buttons, ['Staff', 'Google']);
		assert.ok(!(await (await open(`/?token=${token()}`)).text()).includes('name="provider"'));
	});

	test('a press asks adari where to go and answers a page that goes there, not a redirect', async () => {
		reset();
		const link = token();
		const answer = await press({ token: link, provider: 'Staff' });
		assert.equal(answer.status, 200);
		assert.equal(answer.headers.get('location'), null);
		const html = await answer.text();
		const escaped = PROVIDER_ADDRESS.replace(/&/g, '&amp;');
		assert.ok(html.includes(`<meta http-equiv="refresh" content="0;url=${escaped}">`), html);
		assert.ok(html.includes(`<a href="${escaped}" rel="noreferrer">`), html);
		assert.match(
			answer.headers.get('set-cookie'),
			/^provider=[A-Za-z0-9._-]+; Path=\/sign-in\/; Max-Age=600; HttpOnly; SameSite=Lax$/
		);
		assert.deepEqual(adari.calls, [{ call: 'provider-sign-in', body: { token: link, provider: 'Staff' } }]);
	});

	test('a name it cannot use never stops the page: it is left out, with a warning', async () => {
		const odd = await startPage(adari, {
			PORTAL_SETTING_SIGN_IN: 'email',
			PORTAL_SETTING_SIGN_IN_WITH: JSON.stringify(['Staff', 'x'.repeat(65), 'Staff', 'Google'])
		});
		try {
			assert.ok(odd.url, odd.log());
			const html = await (await fetch(`${odd.url}/?token=${token()}`)).text();
			const buttons = [...html.matchAll(/name="provider" value="([^"]+)"/g)].map((m) => m[1]);
			assert.deepEqual(buttons, ['Staff', 'Google']);
			assert.ok(html.includes('type="email"'), 'the form is still there');
			for (const n of [2, 3]) {
				assert.match(odd.log(), new RegExp(`"level":"warn","msg":"PORTAL_SETTING_SIGN_IN_WITH: name ${n} is left out`));
			}
		} finally {
			await odd.stop();
		}
		const unread = await startPage(adari, { PORTAL_SETTING_SIGN_IN_WITH: 'Staff' });
		try {
			assert.ok(unread.url, unread.log());
			assert.ok(!(await (await fetch(`${unread.url}/?token=${token()}`)).text()).includes('name="provider"'));
			assert.match(unread.log(), /"level":"warn","msg":"PORTAL_SETTING_SIGN_IN_WITH is not a JSON list/);
		} finally {
			await unread.stop();
		}
	});

	test('a name the page does not offer asks adari nothing', async () => {
		reset();
		assert.equal((await press({ token: token(), provider: 'Other' })).status, 400);
		assert.deepEqual(adari.calls, []);
	});

	test('the return hands adari what the person came back with and shows the new key', async () => {
		const { link, cookie } = await begun();
		const answer = await back(cookie);
		assert.equal(answer.status, 200);
		assert.ok((await answer.text()).includes('copper-tulip-canyon-velvet'));
		assert.deepEqual(adari.calls, [
			{
				call: 'provider-return',
				body: { token: link, state: 's1', code: 'c1', client_address: '10.0.0.9' }
			}
		]);
		assert.match(answer.headers.get('set-cookie'), /^provider=; Path=\/sign-in\/; Max-Age=0;/);
	});

	test('an address the provider did not vouch for gets a code first, which signs it up', async () => {
		const { link, cookie } = await begun();
		adari.provider = { email: 'ana@example.com', vouched: false };
		const html = await (await back(cookie)).text();
		assert.ok(html.includes('action="/code"'), html);
		assert.ok(html.includes(`name="token" value="${link}"`));
		const confirmed = await at('/code', {
			method: 'POST',
			headers: FROM,
			body: new URLSearchParams({ token: link, code: adari.mails.at(-1).code })
		});
		assert.ok((await confirmed.text()).includes('copper-tulip-canyon-velvet'));
	});

	test('no cookie, or no code, asks adari nothing', async () => {
		const { cookie } = await begun();
		assert.equal((await back(null)).status, 400);
		assert.equal((await back(cookie, 'error=access_denied&state=s1')).status, 400);
		assert.deepEqual(adari.calls, []);
	});

	const reasons = ['provider-sign-in', 'provider-return'].flatMap((call) =>
		Object.entries(CONTRACT.calls[call].refusals).flatMap(([status, codes]) =>
			codes.map((code) => ({ call, status: Number(status), code }))
		)
	);
	for (const { call, status, code } of reasons) {
		test(`${call}: ${code} has words of its own`, async () => {
			let answer;
			if (call === 'provider-sign-in') {
				reset({ refuse: { status, code } });
				answer = await press({ token: token(), provider: 'Staff' });
			} else {
				const { cookie } = await begun();
				adari.refuse = { status, code };
				answer = await back(cookie);
			}
			const html = await answer.text();
			assert.ok([400, 403, 409, 429].includes(answer.status), String(answer.status));
			assert.ok(!html.includes('not working right now'), html);
		});
	}

	test('never writes the state or the code to its log', async () => {
		const { cookie } = await begun();
		adari.refuse = { status: 500, code: 'error' };
		await back(cookie, 'state=the-state-secret&code=the-code-secret');
		const log = await other.logged(/signing in does not work/);
		assert.ok(!log.includes('the-state-secret') && !log.includes('the-code-secret'), log);
	});
});

describe("the site's own words", () => {
	const TERMS = 'Be kind.\n\nNo <b>noise</b> & no "parties".\n';
	let other;
	before(async () => {
		other = await startPage(
			adari,
			{
				PORTAL_SETTING_WHO_TO_ASK: 'Reception & bar, dial 0',
				PORTAL_SETTING_SIGN_IN_WITH: '["Staff"]'
			},
			{ terms: TERMS }
		);
		assert.ok(other.url, other.log());
	});
	after(() => other?.stop());

	const landing = async (url) => (await fetch(`${url}/?token=${token()}`)).text();
	const signUp = (fields) =>
		fetch(`${other.url}/sign-up`, { method: 'POST', body: new URLSearchParams(fields) });

	test('who to ask is named once at the end of each page, and nobody where the site names none', async () => {
		reset();
		const pages = [
			await landing(other.url),
			await (await fetch(`${other.url}/?token=bad`)).text(),
			await (await signUp(person({ terms: 'accepted' }))).text()
		];
		assert.ok(pages[2].includes('copper-tulip'), pages[2]);
		for (const html of pages) {
			assert.equal(html.split('Ask the site: Reception &amp; bar, dial 0').length, 2, html);
			assert.ok(html.indexOf('Ask the site: ') > html.indexOf('</main>'), html);
		}
		assert.ok(!(await landing(page.url)).includes('Ask the site: '));
	});

	test('the form shows the terms as they are written, with a box to tick', async () => {
		const html = await landing(other.url);
		assert.ok(
			html.includes('>Be kind.\n\nNo &lt;b&gt;noise&lt;/b&gt; &amp; no &quot;parties&quot;.\n</div>'),
			html
		);
		assert.match(html, /<input name="terms" type="checkbox" value="accepted" required\s*>/);
		const without = await landing(page.url);
		assert.ok(!without.includes('name="terms"') && !without.includes('terms of use'), without);
	});

	test('nobody signs up without the tick, and adari is not asked', async () => {
		reset();
		const answer = await signUp(person());
		assert.equal(answer.status, 400);
		const html = await answer.text();
		assert.ok(html.includes('id="terms-problem">Accept the terms of use to sign up.'), html);
		assert.ok(html.includes('value="Ana Ruiz"'), html);
		assert.equal(adari.calls.length, 0);
		assert.equal((await signUp(person({ terms: 'accepted' }))).status, 200);
		// The tick is the page's own: adari is told nothing of it.
		assert.deepEqual(
			names(adari.calls[0].body).filter((name) => !CONTRACT.calls['sign-up'].sends.includes(name)),
			[]
		);
	});

	test('a tick stays with a form that has another field to mend', async () => {
		reset();
		const html = await (await signUp(person({ terms: 'accepted', email: 'ana' }))).text();
		assert.match(html, /<input name="terms" type="checkbox" value="accepted" required checked\s*>/);
		assert.ok(!html.includes('terms-problem'), html);
	});

	test('the buttons, which have no box, say that signing in accepts the terms', async () => {
		const said = 'By signing in you accept the terms of use.';
		assert.ok((await landing(other.url)).includes(said));
		const closed = await startPage(
			adari,
			{
				PORTAL_SETTING_SIGN_UP: 'closed',
				PORTAL_SETTING_SIGN_IN: 'email',
				PORTAL_SETTING_SIGN_IN_WITH: '["Staff"]'
			},
			{ terms: TERMS }
		);
		try {
			const html = await landing(closed.url);
			assert.ok(html.includes('value="Staff"') && !html.includes('terms of use'), html);
		} finally {
			await closed.stop();
		}
	});

	test('it does not start with terms it cannot read, and says so', async () => {
		const gone = await startPage(adari, { PORTAL_SETTING_TERMS_FILE: '/nowhere' });
		assert.equal(gone.url, null);
		assert.match(gone.log(), /PORTAL_SETTING_TERMS_FILE: ENOENT/);
		const empty = await startPage(adari, {}, { terms: ' \n' });
		assert.equal(empty.url, null);
		assert.match(empty.log(), /PORTAL_SETTING_TERMS_FILE: it holds no text/);
	});
});

describe('a booking lookup', () => {
	const KEY = 'booking-key-for-tests-only';
	let bookings, other;
	// The booking system: it knows one reference, answers 500 for another, and hangs
	// up on a third.
	const heard = [];
	before(async () => {
		bookings = createServer((request, response) => {
			heard.push({ path: request.url, authorization: request.headers.authorization });
			if (request.url === '/bookings/BK-1001') return response.writeHead(200).end('{}');
			if (request.url === '/bookings/BK-500') return response.writeHead(500).end();
			if (request.url === '/bookings/BK-GONE') return request.socket.destroy();
			response.writeHead(404).end();
		});
		await new Promise((up) => bookings.listen(0, '127.0.0.1', up));
		other = await startPage(
			adari,
			{ PORTAL_SETTING_BOOKING_URL: `http://127.0.0.1:${bookings.address().port}/bookings/` },
			{ own: { BOOKING_KEY: `${KEY}\n` } }
		);
		assert.ok(other.url, other.log());
	});
	after(async () => {
		await other?.stop();
		bookings?.close();
	});
	const signUp = (url, booking) =>
		fetch(`${url}/sign-up`, { method: 'POST', body: new URLSearchParams(person({ booking })) });

	test('the form asks for a booking reference, and a page without the setting does not', async () => {
		const form = await (await fetch(`${other.url}/?token=${token()}`)).text();
		assert.ok(form.includes('name="booking"'), form);
		assert.ok(!(await (await open(`/?token=${token()}`)).text()).includes('name="booking"'));
	});

	test('a reference the booking system knows is asked for with the key, then adari signs up', async () => {
		reset();
		heard.length = 0;
		const answer = await signUp(other.url, 'BK-1001');
		assert.equal(answer.status, 200, await answer.text());
		assert.deepEqual(heard, [{ path: '/bookings/BK-1001', authorization: `Bearer ${KEY}` }]);
		assert.equal(adari.calls[0].call, 'sign-up');
	});

	test('one it does not know is refused with words of its own, and adari is not asked', async () => {
		reset();
		const answer = await signUp(other.url, 'BK-9999');
		assert.equal(answer.status, 400);
		assert.ok((await answer.text()).includes('We have no booking with that reference'));
		assert.equal(adari.calls.length, 0);
	});

	test('one that is no reference asks nobody', async () => {
		reset();
		heard.length = 0;
		for (const booking of ['', '../admin', 'BK 1001', 'x'.repeat(41)]) {
			assert.equal((await signUp(other.url, booking)).status, 400, booking);
		}
		assert.deepEqual([heard.length, adari.calls.length], [0, 0]);
	});

	for (const [what, booking] of [
		['answers 500', 'BK-500'],
		['hangs up', 'BK-GONE']
	]) {
		test(`a booking system that ${what} asks the person to try later, and adari is not asked`, async () => {
			reset();
			const answer = await signUp(other.url, booking);
			assert.equal(answer.status, 502);
			assert.ok((await answer.text()).includes('not working right now'));
			assert.equal(adari.calls.length, 0);
			const log = await other.logged(/the booking system cannot be asked/);
			assert.ok(!log.includes(KEY) && !log.includes(booking), log);
		});
	}

	test('with no key it starts, says which secret is missing, and asks nobody', async () => {
		const keyless = await startPage(adari, {
			PORTAL_SETTING_BOOKING_URL: `http://127.0.0.1:${bookings.address().port}/bookings/`
		});
		try {
			reset();
			heard.length = 0;
			assert.ok((await keyless.logged(/BOOKING_KEY/)).includes('there is no secret BOOKING_KEY'));
			assert.equal((await signUp(keyless.url, 'BK-1001')).status, 502);
			assert.deepEqual([heard.length, adari.calls.length], [0, 0]);
		} finally {
			await keyless.stop();
		}
	});

	test('a booking address that is not http or https stops it as it starts', async () => {
		const wrong = await startPage(adari, { PORTAL_SETTING_BOOKING_URL: 'ftp://bookings.example' });
		assert.equal(wrong.url, null);
		assert.ok(wrong.log().includes('PORTAL_SETTING_BOOKING_URL is not an http:// or https:// address'));
	});
});
