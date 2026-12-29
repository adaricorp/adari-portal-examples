// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// A booking lookup: the one call this page makes to a system other than adari. With
// PORTAL_SETTING_BOOKING_URL set, a person signs up only with a booking reference
// that system knows. Leave the setting out, and none of this runs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { settings } from './settings.mjs';

// A person is waiting: a booking system that takes longer is not going to answer.
const ANSWER_WITHIN_MS = 5_000;

// What the booking system calls a reference: letters, digits and hyphens.
export const A_REFERENCE = /^[A-Za-z0-9-]{1,40}$/;

/**
 * The booking system's key, the operator's secret BOOKING_KEY: a file, read at each
 * call, so a key the operator sets or changes is used from then on. null with none.
 */
function bookingKey() {
	if (!settings.secretsDir) return null;
	try {
		return readFileSync(join(settings.secretsDir, 'BOOKING_KEY'), 'utf8').trim() || null;
	} catch {
		return null;
	}
}

/**
 * Whether the booking system knows a reference: `{ found: 'yes' }`, `{ found: 'no' }`,
 * or `{ found: 'unknown', why }` when it cannot say now. `why` is for the page's log
 * and holds no key and no reference. Node's own `fetch` keeps its connections open
 * and uses them again, so one call after another costs no new connection.
 */
export async function lookUp(reference) {
	const key = bookingKey();
	if (!key) return { found: 'unknown', why: 'there is no secret BOOKING_KEY' };
	try {
		const response = await fetch(new URL(encodeURIComponent(reference), settings.bookingUrl), {
			headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
			// A redirect would take the key to an address nobody configured.
			redirect: 'error',
			signal: AbortSignal.timeout(ANSWER_WITHIN_MS)
		});
		await response.body?.cancel();
		if (response.ok) return { found: 'yes' };
		if (response.status === 404) return { found: 'no' };
		return { found: 'unknown', why: `the booking system answered ${response.status}` };
	} catch (error) {
		// A connection the host does not let out ends at once, as one refused or reset.
		return { found: 'unknown', why: String(error.cause?.code ?? error.name) };
	}
}

/** Whether the operator has given the booking system's key. */
export const hasKey = () => bookingKey() !== null;
