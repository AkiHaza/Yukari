# WebUI dependencies and tests

The WebUI build and test dependencies are locked in `tools/webui/package-lock.json`.
Use Node.js 24 LTS to match CI. Run these commands from the repository root.

```sh
npm ci --prefix tools/webui
npm run --prefix tools/webui build
npm test --prefix tools/webui
```

`npm test` runs both the Node contract and browser suites.
`npm run --prefix tools/webui test:browser` runs only the browser suite.
Running `node --test tests/webui/app.test.cjs` before installing the npm
dependencies skips the two SDK tests that read the installed `kernelsu` package.

The browser suite opens `module/webroot/index.html` directly. It uses `CHROME_PATH`
when set to a browser executable, then looks for Playwright-managed Chromium and
falls back to a standard Google Chrome installation. To install managed Chromium,
run `npm run --prefix tools/webui test:install-browser` before running the suite.

CI rebuilds `runtime.js`, `runtime.css` and `NOTICE.txt` under
`module/webroot/assets` and checks their tracked contents with `git diff --exit-code`.
`bash scripts/build.sh test` runs the Node suite as part of host validation. CI
then installs Chromium with its Linux dependencies and runs `test:browser`.
