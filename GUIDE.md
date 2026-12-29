# Writing your own sign-in page

For whoever writes a sign-in page for an adari captive portal: what the page is
given, what it has to do, and what it cannot do. `simple-sign-up/` does all of
it in a few hundred lines. Copy it, or use it as the reference.

**Two ways to run a page:**

- **On your own server.** The site's operator puts your page's address in the
  portal.
- **On the adari host,** which runs it in a container. It builds that from your
  git repository, or fetches a finished image that you publish. The site's
  operator names the repository, a tag and the folder in the portal, or the image
  and its tag.

Where the two differ, this guide says so.

> **On your own server, adari takes your page's word for who a person is.** If
> your page sends the address of an account that exists, adari puts the device
> on that account. So a page that takes any address somebody types, as
> `simple-sign-up` does, lets anyone join another person's account. Ask the
> site's operator to set `release: none` on the portal, which gives a new person
> a Wi-Fi key and connects no device by itself. Leave that out only if your page
> proves that the address is the person's own.

Your own server also needs HTTPS, with a certificate that phones trust: without
it, names and Wi-Fi keys cross an open Wi-Fi network for anyone to read.

## What happens

1. A device joins the sign-in network and asks for any web page. adari sends
   its browser to yours, with a signed token in the address.
2. Your page checks the token and shows a form.
3. The person fills it in. Your page makes one call to adari, which makes the
   account and answers what should happen next.
4. Your page shows that: a Wi-Fi key, or that the device is about to be online.

Until then the device reaches your page and almost nothing else.

## What your page is given

Through the environment:

| Variable                    | What it is                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `PORT`                      | the port to listen on, plain HTTP                                                                                                          |
| `PORTAL_NAME`               | the portal's name. It is in every token, and in the address of every call                                                                  |
| `PORTAL_PUBLIC_URL`         | the address people's browsers use. It may end in a path                                                                                    |
| `ADARI_API_URL`             | where adari's API answers                                                                                                                  |
| `ADARI_API_KEY_FILE`        | a file with the key for your calls                                                                                                         |
| `PORTAL_TOKEN_KEYS_FILE`    | a file with the keys that sign the tokens, newest first: `[{"id": "…", "secret": "…"}]`                                                    |
| `PORTAL_SETTING_…`          | settings. A site's name, its Wi-Fi network and the policy for new accounts come this way, and your own settings too                        |
| `PORTAL_SETTING_WHO_TO_ASK` | who the site's users ask for help, such as `Reception, dial 0`: one line of at most 80 characters. Not set where the operator names nobody |
| `PORTAL_SETTING_TERMS_FILE` | a file with the site's terms of use (below). Not set where the site has none                                                               |
| `ADDRESS_HEADER`            | on the adari host only: the header that holds the browser's address                                                                        |
| `PORTAL_SECRETS_DIR`        | on the adari host only: a folder with a file for each of the operator's `secrets`, named as the operator named it                          |

On your own server, you set these yourself, or use other names.

**A secret is a file, never a variable.** Read it from `PORTAL_SECRETS_DIR` when
you need it, and keep it out of every log line and answer. One the operator has
not set is no file: then say in your log which name is missing, and serve what
works without it. Never stop for it, and never show the name to the person
signing in.

**Say who to ask** wherever your page tells a person to ask the site. The example
says it once, at the end of each page.

**The site's terms of use are for your page to ask for.** The file is plain text in
UTF-8, at most 50,000 characters, and each line break in it is one line feed.

- Read it as your page starts. adari starts the page again when the text changes.
  If you cannot read it, stop: a page that goes on would sign people up without
  their terms.
- Show it as text, with everything in it escaped and its line breaks kept
  (`white-space: pre-wrap`), beside a box to tick, and refuse a sign-up without the
  tick on your server too.
- A company or Google button can make an account and has no box. Say above the
  buttons that signing in accepts the terms.
- **adari does not check that your page asks, and keeps no record that a person
  accepted them.** There is nothing to send it. A site that needs a record has to
  keep one of its own.

## What it has to do

### 1. Check the token

It is a JWT. With any good library, or by hand as `token.mjs` does:

- accept the algorithm `HS256` and no other, whatever the token says;
- accept a signature made with any of the keys you hold: adari changes keys now
  and then, and may list an old and a new one for a while;
- check that `aud` is your portal's name;
- check `exp`, with a minute to spare, **when the page opens**. Do not check it
  again when the form comes back: people take longer than a link lives, and
  adari takes a token back for a day;
- refuse a token whose `mac` is `null`: adari did not know the device.

Send the token back to adari exactly as it came. Anything about the device comes
from the token, never from the rest of the address, which anyone can type.

### 2. Make the sign-in call

```http
POST <ADARI_API_URL>v1/captive-portals/<PORTAL_NAME>/sign-ins
Authorization: Bearer <the key>
Content-Type: application/json

{"token": "<unchanged>",
 "username": "ana@example.com",
 "account": {"full_name": "Ana Ruiz", "email": "ana@example.com",
             "policy": "guests", "psk": {"generate": true}},
 "client_address": "10.0.0.9"}
```

- `username` is the e-mail address, in small letters. adari takes letters, digits
  and `. _ - +` before the `@`, starting with a letter or a digit. Check that on
  the form: a person can mend it there.
- `psk` asks adari to make a Wi-Fi key. Never make one yourself.
- `client_address` is for a page on the adari host only: the address the browser
  connected from. Take the **last** address in the header `ADDRESS_HEADER`
  names. Without it, adari makes the account but does not connect the device.
  On your own server, leave it out.
- Wait up to 15 seconds. **Do not send the call again by yourself:** one that
  got no answer may have made the account.
- **Two taps on the button are one sign-up.** The browser shows only the answer to
  the second, and adari gives the key only to the first. Make one call for both,
  as `once` in `server.mjs` does: for a few seconds, and only for the same link,
  browser and words.
- Do not follow a redirect: it would take your key somewhere else.

### 3. Show what adari answers

A `200` or a `201` has a `next_step`. Follow it, and not what you think the
portal is set to:

| `next_step`          | Show                                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `join_other_network` | the key in `psk`, the network to join, and how. With no `psk`, the address has an account already. Do not tell the person to use their key: they may never have been shown one |
| `wait_for_reconnect` | that the device leaves the Wi-Fi for a moment and comes back with internet. No key. Answer at once: the device drops a few seconds later                                       |
| `wait_for_release`   | that the device is online in a few seconds. No key                                                                                                                             |
| `stay_on_network`    | that the device is online                                                                                                                                                      |
| `reconnect_manually` | that Wi-Fi has to be turned off and on                                                                                                                                         |
| anything else        | the same as `join_other_network`                                                                                                                                               |

The key comes **once**, in the answer to the call that made it. It is never
given again, not even when the person loads the page again. Show it as text a
person can select, and say so.

A refusal has a `code`. These are the ones a person can act on, and the example
has words for each:

| Status       | `code`                                                                                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `409`, `410` | `not_walled`, `token_mismatch`, `token_reused`, `token_expired`: start again with a new link. `username_taken`: use another address. `release_in_flight`, `device_registered_elsewhere`, `device_disabled` |
| `403`        | `account_disabled`, `devices_online_limit`, `licence_limit`, `sign_up_closed`. With codes by e-mail (below), `code_refused` and `sign_in_closed` too                                                       |
| `422`        | `account_refused`: adari cannot take the name or the address. Show the form again                                                                                                                          |
| `429`        | too many tries. Show the form again, and say how long to wait: the header `Retry-After` has the seconds, a minute or an hour. `codes_waiting` has no such header: ask for the newest code                  |

Anything else is for whoever runs the page. Log the status and the `code`, and
tell the person that it is not working right now.

### 4. Say how it is going

After `wait_for_reconnect` or `wait_for_release`, ask with the `id` from the
answer:

```http
GET <ADARI_API_URL>v1/captive-portals/<PORTAL_NAME>/sign-ins/<id>/progress
```

- `released` means that the device is online. `release_pending`,
  `release_sending` and `release_watching` mean that it is on its way. Anything
  else, a `404` included, means that it did not work.
- `due_at` is when a device that has to reconnect will. In a busy minute that
  can be several minutes away: say so, and ask less often.
- Still on its way 20 seconds after `due_at`: the device has not moved. Tell the
  person to turn Wi-Fi off and on. Two minutes after, say that it is taking long,
  and stop.
- **Seal the id** if you put it in the page, as `token.mjs` does, so that nobody
  can ask about another person's sign-in.
- While a device changes networks your script gets no answer, and a device that has
  moved cannot reach a page on the adari host any more. So no answer, once the
  device was due to move, most likely means that it worked. Before that, it says
  nothing. Nor does it when your page reaches the browser but adari does not answer
  your page.

### 5. Codes by e-mail, on the adari host only

- A site can have new addresses checked. The sign-in call then answers `202`:
  ask for the 8-digit code that was mailed, and send it to
  `…/code-confirmations` as `one_time_code`, with the token and
  `client_address`. The answer is the sign-in call's. `403 code_refused` is a
  wrong or old code: ask for it again.
- **A person who has an account already** can add a device with such a code and
  in no other way: your page's word is not enough. Send their address to
  `…/sign-in-codes` as `email`, then go on as above. `403 sign_in_closed` means
  that the portal does not offer it.
- adari answers the same for every address. Do not guess, or say, whether an
  address has an account.
- **A person can see or change their own Wi-Fi key** with such a code, where
  `PORTAL_SETTING_WIFI_KEY` is `email`. Each call takes the token; the first two
  take `client_address` too, as the sign-in call does:
  - `…/wifi-key-codes` with `email` asks for the code (`202`, the same for every
    address);
  - `…/wifi-key-grants` with `one_time_code` answers a `grant` and the account's
    live keys, each with its `key` id;
  - `…/wifi-key-lookups` with the `grant` reads them again while it works;
  - `…/wifi-key-changes` with the `grant`, a `key` id and `new` (either
    `{"generate": true}` or `{"value": "…"}`) changes one in place.

  `403 own_key_closed` means that the portal does not offer it. Show a key only
  in the answer to the person who asked, and never log it. adari's own page,
  in `portals/builtin`, does all of it.

- **A company or Google sign-in**, where `PORTAL_SETTING_SIGN_IN_WITH` lists
  names (a JSON list, each a button's words). adari holds each provider's
  address and secret and makes every call to it. A name must never stop your
  page from starting: leave out one you cannot show, and log a warning; keep
  the first of a name listed twice, which is the one adari signs in with; show
  no buttons for a list you cannot read. Your form works whatever the list.
  - `…/provider-sign-ins` with the token and `provider` (one of the names)
    answers the `address` to send the person to. Keep the token, and the
    original address, in a cookie of yours (`HttpOnly`, `SameSite=Lax`).
    Answer the button's post with a redirect to the address. Where your own
    policy lets your forms post to your page alone, as `simple-sign-up`'s
    does, a browser holds a post's redirect to that too: answer with a page
    that goes on to the address instead (a `<meta http-equiv="refresh">` and
    a link).
  - The provider sends them back to `/sign-in/return?state=…&code=…` on your
    page: answer that path, as the address the operator registers is the
    page's own. Send the token, `state`, `code` and `client_address` to
    `…/provider-returns`. The answer is the sign-in call's, or `202`: ask
    for the code mailed to the address, and confirm it as above.
    `simple-sign-up` does all of it.
  - `409 return_refused` is a return already used, or too late: offer to
    start again. Never log or show `state` or `code`.

### 6. Answer `/healthz`

`GET /healthz` answers `200` within 2 seconds while your page is up. Ask adari
nothing to answer it.

## How it has to behave

- **It answers at its own root.** When `PORTAL_PUBLIC_URL` has a path, that path
  is taken off before a request reaches you. So put it in every address you
  write into a page, and expect it in none you receive.
- **It escapes what people type** before it goes into a page.
- **It logs no secrets**: no name, address, token, code or Wi-Fi key.
- **It sends `Referrer-Policy: no-referrer` and `Cache-Control: no-store`**: the
  token is in the address, and the key is in the page.
- **It loads everything from itself, or from the portal's allow list.** A device
  that has not signed in reaches no font, script or picture anywhere else: ask
  the site's operator to put the hosts your page reaches, such as a payment
  provider's, on the allow list.
- **It works without script.** Some sign-in windows run none. Use script only to
  make things nicer.

### On the adari host

The page shares its host name with the site's console, so adari keeps the
console's cookies from it, has the host's consoles refuse what it asks of them,
and runs it shut in:

- **Your page has its cookies**, as on any server. The console's never reach it,
  nor those of adari's own page: a cookie named `adari_…`, `better-auth.…` or
  `adari-portal_…` is taken out of each request, so name yours otherwise. A
  browser sends them to every other portal's page on the host too, as they are
  at one address.
- **Your scripts, forms and frames may reach other addresses**, such as a
  payment provider's or a "sign in with" button's. The console and the host's
  other consoles refuse what a page on another name or port asks of them in a
  browser, and are never shown in its frames, so your page cannot use an
  operator's sign-in. adari sends a policy of its own (`object-src 'none';
  base-uri 'none'; frame-ancestors 'none'`) in place of any
  `Content-Security-Policy` header your page sends. Put the policy you want for
  scripts, styles, pictures, connections, forms and frames in a
  `<meta http-equiv="Content-Security-Policy">` tag in each page, as `pages.mjs`
  does: a browser holds the page to both.
- **adari sets the opener policy**: `Cross-Origin-Opener-Policy:
noopener-allow-popups` on your page's answers, in place of any your page
  sends, and `same-origin` on its own page's. So your page cannot read a window
  it opens of adari's own page. Chromium and WebKit browsers cut off a window it
  opens of any page at the address, its own included: there `window.opener` is
  `null`, so a window you open cannot hand anything back to your page through
  it. Firefox does not (seen in Chromium 161, WebKit 27.2 and Firefox 162).
- **Nothing frames it.** A browser's request for your page as a frame or a
  plugin is refused before it reaches you, as it is for adari's own, and
  adari's policy keeps every portal's page out of a frame in a browser that
  does not say what a request is for.
- **No service worker.** A request for its script is refused. Every portal's page
  is at one address, so one would answer for another's.
- **Browser storage is shared** with every other portal's page on the device, as
  they are at one address. Keep nothing there another page should not read.
- **It reaches web servers on the internet, on ports 80 and 443, over IPv4,**
  and nothing else: nothing in the site's networks, none of the host's own
  addresses or names, no address that is not on the internet. A call to one of
  those fails at once, so "connection reset" or "connection refused" may mean
  that the call was not let through, not that the far end is down.
- **A name resolves only to addresses on the internet.** A name with any other
  address among its answers does not resolve at all, and one with IPv6 alone
  does not either.
- **The far end sees the host's address on the internet**: on a host with more
  than one internet link, that of any of them. Ask the other system to let in
  each one.
- **Use one HTTP client for your calls out, and keep its connections open** to
  use again. Your page has at most 128 connections out at once; past that, one
  more is closed as it opens, and your page's log says so.
- **Put a limit on the whole of each call out**, a few seconds, and answer the
  person without what it would have brought. A connection that does not open in
  10 seconds, or stays silent for 2 minutes, is closed, but a person signing in
  should not wait that long.
- **Your API key works from the host alone.** A copy taken out of your page is
  refused anywhere else, and the host's log says where it came from.
- **No answer larger than 4 MB, and no WebSocket.** adari holds each answer back
  until it has all of it, so nothing can be streamed either.
- **The browser keeps nothing of your page**: adari sends `no-store` with every
  answer, pictures and scripts included. So keep them small.
- **200 calls a second to adari**, in bursts of up to 400, for each captive
  portal's page, and 400 a second for all pages together, the built-in ones
  included. Past that the answer is a `429` with no `code`, a body that is not
  JSON, and `Retry-After`.
- **A read-only disk**, with 16 MB in `/tmp`. Nothing is kept over a restart,
  and a `VOLUME` in your `Containerfile` is left out.
- **adari and the internet are in reach a moment after your program starts**,
  not before. So start to serve without calling either first, and when a call
  fails, try again at the next request rather than stop.
- **512 MB of memory**, unless the operator gives it another amount. A page that
  uses more is stopped and started again.
- **An ordinary user**, never root.
- **Stop when told to.** Your program gets `SIGTERM`, and is killed 5 seconds
  later. Start it directly in the `Containerfile`, not through a shell or a
  package manager: those do not pass the signal on.

The build reads a `Containerfile` or a `Dockerfile`, and has 20 minutes and, unless
the operator gives it another amount, 2 GB of memory:

- **It gets the one folder the operator names**, as it is in your repository.
  Submodules and files in Git LFS are not fetched.
- **It reaches the internet on ports 80 and 443**, over IPv4, and nothing in the
  site's own networks. Fetch packages over `https`, never over SSH.
- **It can run again months later**, when an operator wants the security fixes of
  what you build on. So name a major version, such as `node:24-alpine`, and never
  `latest`.

A finished image needs no build on the host, and the operator names it in the
portal, `registry.example.com/you/page` with its tag:

- **Publish it for the host's kind of processor**: `linux/amd64`, and
  `linux/arm64` if a site of yours has such a host. One tag can hold both.
- **Give each version a tag of its own.** The host keeps to the image that a tag
  named first, so one that you publish again under the same tag reaches nobody.
- **Its security fixes are yours to publish**, every few months, each as a new
  version. The host can't renew what your image is made from.
- **The registry answers on the internet, on port 443.** A private one works, with
  a login that the operator sets. Make one that may only read this image.
- **The image's own user, volumes, ports and health check are left out.** The rest
  of this guide holds for it as for a page that the host builds.

## Before you give it to a site

Try each of these. The example's tests do, against a stand-in for adari you can
use for your own page (`simple-sign-up/test/adari.mjs`):

1. A link that expired, one with a changed letter, and no link at all.
2. An address that has an account already, and two quick taps on the button.
3. adari not answering.
4. A phone, in the window it opens by itself, in light and dark.
5. A keyboard alone, and a screen reader.
6. No script.
7. A sign-up without the tick, where the site has terms of use.
