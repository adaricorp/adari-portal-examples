// SPDX-FileCopyrightText: 2022-2026 AdariCo, LLC
// SPDX-License-Identifier: MIT
// Try the page on your own computer, with the stand-in for adari:
//
//     npm run try                  the person is shown a Wi-Fi key
//     npm run try disconnect       the device is moved: "reconnecting", then online
//     npm run try same_network     the device is let through where it is
//     npm run try disconnect mail  the same, with a mailed code first
import { startAdari, token } from './adari.mjs';
import { startPage } from './page.mjs';

const [release = 'none', mail] = process.argv.slice(2);
const adari = await startAdari({
	release,
	mailCode: mail === 'mail',
	onMail: ({ email, code }) => console.log(`The code mailed to ${email}: ${code}`)
});
const page = await startPage(
	adari,
	{
		PORTAL_SETTING_SIGN_IN: 'email',
		PORTAL_SETTING_SITE_NAME: 'Harbour House',
		PORTAL_SETTING_WHO_TO_ASK: 'Reception, dial 0'
	},
	{ terms: 'Use this Wi-Fi within the law.\n\nLeave enough of it for others.\n' }
);
console.log(
	`Open ${page.url}/?token=${token({ claims: { exp: Math.floor(Date.now() / 1000) + 86_400 } })}`
);
process.on('SIGINT', async () => process.exit(await page.stop()));
