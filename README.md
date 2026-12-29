# Example sign-in pages for adari's captive portal

adari runs a site's network: its Wi-Fi users, VLANs and internet links. It can
send the devices on a network to a sign-in page before they get internet. These
are examples of such a page, for you to copy and make your own.

- **[GUIDE.md](GUIDE.md)** says what a page is given, what it has to do, and
  what it cannot do. Read the start of it before you put a page into service: it
  says what a page on your own server has to check.
- **[simple-sign-up/](simple-sign-up/)** is a small page in plain Node.js, with
  nothing to install. With Node.js 22.12 or later, run `npm run try` in that
  folder: it prints an address where you can use the page on your own computer,
  with no adari there.

Each release of adari since this repository was made has a tag here with the
same name, such as `v12.0.0`. Use the tag of the version your site runs.

This repository is a copy, made at each release. A change made here is
overwritten by the next one, so tell adari support about a mistake you find.

You may use, change and share all of it under the [MIT licence](LICENSE).
