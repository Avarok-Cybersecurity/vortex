// The add-on hook: refresh.toml `addon` names a module in the project's repository whose default
// export, given { root, config, refresh, pkg }, returns what it adds to the site (a live demo,
// references/live-demo.md). Pure: build.mjs imports the module, copies the files and writes the
// pages; this file checks the result. Every key is required; unknown keys are errors.
import { repoFile } from './config.mjs';

/** What a site without an add-on adds: nothing, and the CSP stays as narrow as it is. */
export const NO_ADDON = Object.freeze({
  css: '', home: { afterStats: '', endOfMain: '' }, script: '', files: {},
  csp: { selfScripts: false, wasm: false, workers: false },
});

const text = (v) => (typeof v === 'string' ? undefined : 'must be a string (empty for none)');
const flag = (v) => (typeof v === 'boolean' ? undefined : 'must be true or false');
// The site's own path a file is served at: under the site, and never a page.
const served = (path) => repoFile(path) ?? (/\.html?$/i.test(path) ? 'an add-on serves no HTML (pages come from markdown)' : undefined);

const SHAPE = {
  css: text, // appended to every page's one inline stylesheet
  home: { afterStats: text, endOfMain: text }, // home-page markup, inside <main>
  script: text, // one inline module script before </body> on the home page, admitted by hash
  files: 'files', // { "served/path": "repository/path" }
  csp: { selfScripts: flag, wasm: flag, workers: flag }, // 'self' scripts, 'wasm-unsafe-eval', worker-src 'self'
};

function check(shape, value, path, errors) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return void errors.push(`${path || 'result'}: must be an object`);
  for (const key of Object.keys(value)) if (!Object.hasOwn(shape, key)) errors.push(`${path}${key}: unknown key`);
  for (const [key, spec] of Object.entries(shape)) {
    const at = `${path}${key}`;
    if (value[key] === undefined) errors.push(`${at}: required`);
    else if (spec === 'files') checkFiles(value[key], at, errors);
    else if (typeof spec === 'function') { const e = spec(value[key]); if (e !== undefined) errors.push(`${at}: ${e}`); }
    else check(spec, value[key], `${at}.`, errors);
  }
}

function checkFiles(files, at, errors) {
  if (typeof files !== 'object' || files === null || Array.isArray(files)) return void errors.push(`${at}: must be an object`);
  for (const [to, from] of Object.entries(files)) {
    const e = served(to) ?? repoFile(from);
    if (e !== undefined) errors.push(`${at}[${JSON.stringify(to)}]: ${e}`);
  }
}

/** The add-on's result, checked; throws one error naming `file` and every problem. */
export function validateAddon(result, file) {
  const errors = [];
  check(SHAPE, result, '', errors);
  if (errors.length > 0) throw new Error(`${file}: ${errors.join('; ')}`);
  return result;
}
