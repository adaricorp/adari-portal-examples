// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// html`<p>${value}</p>` escapes every value, so that nothing a person typed can
// become part of the page. Only what html`` itself made goes in as it is.

class Html {
	constructor(text) {
		this.text = text;
	}
	toString() {
		return this.text;
	}
}

const CODES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function part(value) {
	if (value instanceof Html) return value.text;
	if (value === null || value === undefined || value === false) return '';
	return String(value).replace(/[&<>"']/g, (character) => CODES[character]);
}

export const html = (strings, ...values) =>
	new Html(strings.reduce((text, string, at) => text + part(values[at - 1]) + string));
