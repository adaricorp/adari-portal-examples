// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// Starts the page as a program of its own, as it runs for real. With PAGE_IMAGE
// set to a container image's name, it starts that image instead, as shut in as
// adari runs one.
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_KEY, PORTAL, TOKEN_KEYS } from './adari.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SERVER = fileURLToPath(new URL('../src/server.mjs', import.meta.url));
const IMAGE = process.env.PAGE_IMAGE;

/**
 * `own` is the operator's secrets, by name: a folder with a file for each, which
 * PORTAL_SECRETS_DIR names, as adari gives a page it runs. None with no `own`.
 * `terms` is the site's terms of use, in the file PORTAL_SETTING_TERMS_FILE names.
 */
export async function startPage(adari, more = {}, { own, terms } = {}) {
	const secrets = mkdtempSync(join(HERE, '.secrets-'));
	// The container's user is not the one that runs the tests. These keys are for tests only.
	chmodSync(secrets, 0o755);
	writeFileSync(join(secrets, 'api-key'), `${API_KEY}\n`, { mode: 0o644 });
	writeFileSync(join(secrets, 'token-keys.json'), JSON.stringify(TOKEN_KEYS), { mode: 0o644 });
	const at = IMAGE ? '/run/adari' : secrets;
	if (own) {
		mkdirSync(join(secrets, 'secrets'), { mode: 0o755 });
		for (const [name, value] of Object.entries(own)) {
			writeFileSync(join(secrets, 'secrets', name), value, { mode: 0o644 });
		}
		more = { PORTAL_SECRETS_DIR: `${at}/secrets`, ...more };
	}
	if (terms !== undefined) {
		writeFileSync(join(secrets, 'terms'), terms, { mode: 0o644 });
		more = { PORTAL_SETTING_TERMS_FILE: `${at}/terms`, ...more };
	}
	const env = {
		PORT: '0',
		HOST: '127.0.0.1',
		PORTAL_NAME: PORTAL,
		PORTAL_PUBLIC_URL: 'http://127.0.0.1/',
		ADARI_API_URL: adari.url,
		ADARI_API_KEY_FILE: `${at}/api-key`,
		PORTAL_TOKEN_KEYS_FILE: `${at}/token-keys.json`,
		PORTAL_SETTING_JOIN_SSID: 'Guest-WiFi',
		PORTAL_SETTING_ACCOUNT_POLICY: 'guests',
		...more
	};
	const given = Object.entries(env).filter(([, value]) => value !== undefined);
	const child = IMAGE
		? spawn('docker', [
				'run',
				'--rm',
				'--network=host',
				'--read-only',
				'--cap-drop=ALL',
				'--security-opt=no-new-privileges',
				'--user=1000:1000',
				'--memory=512m',
				'--pids-limit=256',
				`--volume=${secrets}:/run/adari:ro`,
				...given.map(([name, value]) => `--env=${name}=${value}`),
				IMAGE
			])
		: // Only what is given: nothing from the environment the tests run in.
			spawn(process.execPath, [SERVER], { env: Object.fromEntries(given) });
	let log = '';
	const exited = new Promise((done) => child.on('exit', (code) => done(code)));
	const ready = new Promise((up) => {
		for (const stream of [child.stdout, child.stderr]) {
			stream.on('data', (data) => {
				log += data;
				const port = /"the page is ready".*"port":(\d+)/.exec(log)?.[1];
				if (port) up(port);
			});
		}
	});
	const port = await Promise.race([ready, exited.then(() => null)]);
	const stop = async () => {
		child.kill('SIGTERM');
		const code = await exited;
		rmSync(secrets, { recursive: true, force: true });
		return code;
	};
	if (port === null) await stop();
	// What the page writes as it answers can get here after the answer.
	const logged = async (pattern) => {
		for (let tries = 0; tries < 100 && !pattern.test(log); tries += 1) {
			await new Promise((later) => setTimeout(later, 50));
		}
		return log;
	};
	return { url: port && `http://127.0.0.1:${port}`, exited, stop, log: () => log, logged };
}
