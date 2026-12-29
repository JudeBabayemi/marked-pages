# Marked pages

A reading app for your own PDFs: read, highlight, take notes, track reading time and listen aloud.

It runs in the browser, and books, highlights and notes are kept on the device. With an account they are also synced between devices, through a [Supabase](https://supabase.com) project: run `setup.sql` in it once, then put its URL and publishable key in `config.js`. With `config.js` left empty, nothing is uploaded. To use it on an iPhone, open the site in Safari, tap Share, then Add to Home Screen.

There is no build step: the files here are the site. `pdf/` holds [pdf.js](https://github.com/mozilla/pdf.js) (Apache 2.0, see `pdf/LICENSE`).
