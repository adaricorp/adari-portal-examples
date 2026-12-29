# Simple sign-up page

A small sign-in page for an adari captive portal, to copy and make your own.
A new device is sent here; its person signs up with a name and an e-mail
address, and gets on the Wi-Fi.

It is plain Node.js, with no framework and no packages to install, so its
container builds in seconds and there is little to keep up to date. Any other
language does as well: [the author's guide](../GUIDE.md) says what a page has
to do.

## Try it

You need Node.js 22.12 or later. adari is not needed: a stand-in for it is part
of the tests.

```sh
npm run try                  # the person is shown their Wi-Fi key
npm run try disconnect       # their device is moved, and joins again with internet
npm run try same_network     # their device gets internet where it is
npm run try disconnect mail  # a code by e-mail first; it is printed here
```

Each prints an address to open. `npm test` runs the tests, in about 15 seconds.

## Before you run it on your own server

**This page takes any e-mail address a person types, without proof.** On a page
hosted elsewhere, adari takes the page's word for it, and puts the device on
the account that has the address. So ask the site's operator to set
`release: none` on the portal: a new person then gets a Wi-Fi key, and nobody
is put on another person's account. The page needs HTTPS too.

A page that adari itself runs is not trusted in that way: it puts a device on an
account that exists only with a code mailed to its address.

## Make it your own

| File | What it holds |
|---|---|
| `src/pages.mjs` | the pages and their words. Start here |
| `src/waiting.mjs` | the words while adari connects the device |
| `src/page.css` | the look, light and dark |
| `src/settings.mjs` | what the page is told when it starts. Add your own settings here |
| `src/server.mjs` | the requests it answers, and what each answer of adari's shows |
| `src/adari.mjs` | the four calls it makes to adari |
| `src/booking.mjs` | the one call it makes to another system: a booking lookup, if you want one |
| `src/token.mjs` | the check of the link a device arrives with |
| `src/follow.js` | the one script that runs in the browser. The page works without it |
| `Containerfile` | how its container is built |

Change the words and the look as you like. Before you change the rest, read the
guide: each check is there for a reason, and the tests hold most of them.

## Settings

The page checks these as it starts. With one missing or wrong, it says which
and stops.

| Variable | Value |
|---|---|
| `PORT` | the port to listen on, plain HTTP. Default `3000` |
| `HOST` | the address to listen on. Default: every address |
| `PORTAL_NAME` | the portal's name at the site. **Required** |
| `PORTAL_PUBLIC_URL` | the address devices open the page at, with its path if it has one. **Required** |
| `ADARI_API_URL` | where adari's API answers, such as `https://gateway.example.net/adari/api/`. **Required** |
| `ADARI_API_KEY_FILE` | a file that holds the portal's API key. **Required** |
| `PORTAL_TOKEN_KEYS_FILE` | a file that holds the keys that sign the links, newest first: `[{"id": "…", "secret": "…"}]`. **Required** |
| `PORTAL_SETTING_JOIN_SSID` | the Wi-Fi network a person joins with their key. **Required** |
| `PORTAL_SETTING_ACCOUNT_POLICY` | the policy new accounts are put in, one the portal grants. **Required** |
| `PORTAL_SETTING_SITE_NAME` | the site's name, at the top of every page. Default `Wi-Fi` |
| `PORTAL_SETTING_WHO_TO_ASK` | who the site's users ask for help, such as `Reception, dial 0`, at the end of every page. Default: nobody is named |
| `PORTAL_SETTING_TERMS_FILE` | a file that holds the site's terms of use, as plain text. The form then shows them, and signs nobody up who does not tick that they accept them. Default: none |
| `PORTAL_SETTING_SIGN_UP` | `closed` takes no sign-ups |
| `PORTAL_SETTING_SIGN_IN` | `email` lets a person add a device to the account they have. Only where adari runs the page: elsewhere adari refuses it |
| `PORTAL_SETTING_WELCOME_TEXT` | the sentence above the form |
| `PORTAL_SETTING_BOOKING_URL` | a booking system to check a person's booking reference with before they sign up (below) |
| `PORTAL_SECRETS_DIR` | a folder with the booking system's key in a file named `BOOKING_KEY`. adari sets it for a page it runs, from the portal's `secrets` |
| `ADDRESS_HEADER` | only where adari runs the page, which sets it |

The portal's sign-in address at the site is `https://<this page>/?token={token}`.

## A booking lookup

With `PORTAL_SETTING_BOOKING_URL` set, the form asks for a booking reference too,
and the page asks the booking system about it before it asks adari for anything:
`GET <PORTAL_SETTING_BOOKING_URL><reference>`, with `Authorization: Bearer <key>`.
A `2xx` answer is a booking, and the person is signed up; a `404` is none, and the
form says so. Anything else, or no answer within 5 seconds, asks the person to try
again later, and the page's log says why, without the key or the reference.

The key is the portal's secret `BOOKING_KEY`, read from its file at each lookup.
Without it the page still starts, says in its log that the secret is missing, and
signs nobody up until it is there. Change the call in `src/booking.mjs` to the one
your booking system has.

## What it leaves out

- **Showing the key again.** adari gives it once. A person who loads the key page
  again is told that the address has signed up already.
- **A record of who accepted the terms.** adari keeps none either.
- **A QR code for the key.** It helps a second device only: a phone cannot
  read its own screen.
- **A link to the page the device first asked for.**
- **Other languages.**
