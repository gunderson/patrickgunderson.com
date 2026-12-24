# Pens

Pens are small, self-contained pages kept as files under `pens/`. Each pen has markup, style, and script. Anyone can open a pen, edit it in the browser, and run the result. Saving, creating, forking, and storing files is limited to the signed-in owner.

The site calls the gallery **Sketches** on the home page. The routes stay under `/pens`.

## Access

| URL | What it is |
| --- | --- |
| `/pens` | Gallery of pens. |
| `/pens/:slug` | Editor: preview on the left, markup, style, and script on the right. |
| `/pens/:slug/display` | The pen by itself. No editors, no site header, no footer. This URL exists as soon as the pen exists. It is public, and it is the link to share. |
| `/pens/login` | Asks for a one-time sign-in link by email. |
| `/pens/:slug/thumb` | Gallery thumbnail. |
| `/pens/:slug/assets/:file` | A file saved with that pen. |

A pen named `hello` is viewed at `/pens/hello` and shared at `/pens/hello/display`. The display page is the saved pen, rendered on its own. Unsaved edits in an open editor are not part of that URL until they are saved.

The gallery card opens the editor. The **Display** link on the card, and **Display** in the editor, open the same public page in a new tab.

## Using a pen

Open `/pens/:slug`. The preview updates when **Run** is pressed, or with Ctrl/Cmd+Enter. Editing the code does not change the preview until then.

The markup pane can be Pug or HTML. The style pane can be SCSS, Sass, or CSS. The script pane is JavaScript. Prettify is available for HTML, CSS, SCSS, and JavaScript.

Visitors can play with a pen in the browser. Those edits stay in that browser. **Sign in** from the pen returns to the same pen and restores the edits, then saves them once the session is the owner.

The owner can rename the pen, save, fork, keep earlier saves, and attach files. A file is referenced from the pen by its filename. External CSS and JavaScript URLs, and libraries saved on the server, are included when the pen runs.

## Sharing

The shareable view is `/pens/:slug/display`. It does not require a button, a token, or a sign-in. The page compiles the saved markup and style, then runs the saved script. The response is sandboxed and is not given the site's styles.

Assets used by the pen are served from `/pens/:slug/assets/`. The display page sets that path as its base, so a pen can refer to `image.png` and load `/pens/hello/assets/image.png`.

## Sign-in

There is no password. `/pens/login` emails a one-time link to the configured recipient. The link expires in 20 minutes and works once. After it is used, a session cookie keeps the owner signed in.

If sign-in started from a pen, the emailed link returns to that pen. Edits made before sign-in are kept with the request and restored after the link is opened.

Mail settings live in `pens/.mail.json`, which is not committed. Environment variables override that file: `PEN_SMTP_HOST`, `PEN_SMTP_PORT`, `PEN_SMTP_SECURE`, `PEN_SMTP_USER`, `PEN_SMTP_PASS`, `PEN_EMAIL_FROM`, and `PEN_EMAIL_TO`. `PEN_PUBLIC_URL` sets the origin used in the emailed link. Without it, the link uses the host of the login request.

Sessions and unused tokens are stored in `pens/.auth.json`, which is also not committed.

## Files on disk

```
pens/
  README.md
  .mail.json          mail settings, not committed
  .auth.json          sessions and sign-in tokens, not committed
  .scratch/           temporary files for a visitor session
  _libraries/
    manifest.json     libraries saved on this server
    files/            the saved library files
  hello/
    meta.json         title, languages, external URLs, libraries, revision
    markup.pug        or markup.html
    style.scss        or style.sass or style.css
    script.js
    thumb.png         generated, unless a custom thumbnail was uploaded
    assets/           files that belong to this pen
    versions/         earlier saves, one directory per save
```

`meta.json` records the title, created and updated times, the three languages, external stylesheet and script URLs, selected library ids, an optional custom thumbnail, and a revision number.

A version directory holds the markup, style, script, and metadata from that save. Saving writes the current files and keeps the previous ones under `versions/`.

## How a request is served

`src/js/server.js` mounts the pen routes at `/pens` after the rest of the site's routes are registered, and before the catch-all page routes.

| File | Role |
| --- | --- |
| `src/js/pens/routes.js` | HTTP routes, owner checks, and the display page. |
| `src/js/pens/store.js` | Reads and writes pen directories. There is no database. |
| `src/js/pens/auth.js` | Magic-link sign-in and the session cookie. |
| `src/js/pens/languages.js` | Which languages a pane can use, and the file name for each. |
| `src/js/pens/compile-style.js` | Compiles SCSS, Sass, or CSS for the preview and the display page. |
| `src/js/pens/build-compiler.js` | Builds `built/pen-compile.js`, the browser Pug compiler. |
| `src/js/pens/screenshot.js` | Writes `thumb.png` with a headless browser. |
| `src/js/pens/watch.js` | Notices pen files changed on disk and tells an open editor. |
| `src/js/pens/git-sync.js` | Optional commit and push of `pens/`. Off unless `PEN_GIT_SYNC=1`. |
| `src/pug/pens-gallery.pug` | Gallery. |
| `src/pug/pens-editor.pug` | Editor. |
| `src/pug/pens-display.pug` | Public display page. |
| `src/pug/pens-login.pug` | Sign-in page. |
| `src/js/pens-editor.js` | Editor behavior. |
| `src/js/pens-display.js` | Turns the saved pen into the page a visitor sees. |
| `src/js/pens-complete.js` | Editor completions. |
| `src/js/pens-login.js` | Sends a pending draft along with the sign-in request. |
| `src/sass/editor.sass` | Editor styles, served as `/css/editor.css`. |
| `src/sass/pens-gallery.sass` | Gallery styles. |
| `src/sass/pens-login.sass` | Sign-in styles. |

Pug is compiled in the browser by `built/pen-compile.js`. Visitor Pug is not compiled on the server. Style is compiled on the server for the display page, and through `/pens/compile-style` while editing.

The editor loads CodeMirror and Prettier from `/vendor`, which serves the installed packages. The preview iframe is sandboxed and does not receive the site stylesheet.

## Local use

From the repository root:

```
npm install
npm start
```

The site listens on port 3000 unless `PORT` is set. Then:

- Gallery: `http://localhost:3000/pens`
- Editor: `http://localhost:3000/pens/hello`
- Public view: `http://localhost:3000/pens/hello/display`

`npm run build:pens` rebuilds the browser Pug compiler if `built/pen-compile.js` is missing.

On the deployed site the same paths are under `https://patrickgunderson.com`.
