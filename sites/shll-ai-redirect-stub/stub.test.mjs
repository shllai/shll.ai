/**
 * stub.test.mjs — hermetic unit + integration tests for the shll.ai
 * redirect-stub generator. No network: unit tests run against the synthetic
 * `fixtures/sample-map.json` (deliberately NOT a copy of the live map, so it
 * cannot become a stale second table), and the integration case serves the
 * map and byte copies from an in-process node:http server.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import {
  KEEP_ON_SHLL_AI,
  LINEAR_OAUTH_CALLBACK_CSP,
  LINEAR_OAUTH_CALLBACK_PATH,
  applyRules,
  canonicalPath,
  checkFloor,
  isFileLike,
  render404,
  renderLinearOAuthCallback,
  renderSecurityTxt,
  renderStub,
  validateByteCopy,
  validateMap,
} from './lib.mjs';

const SITE_DIR = path.dirname(fileURLToPath(import.meta.url));
const BUILD = path.join(SITE_DIR, 'build.mjs');
const SAMPLE_MAP = JSON.parse(await readFile(path.join(SITE_DIR, 'fixtures', 'sample-map.json'), 'utf8'));

/** A deep copy of the sample map with `patch` applied (test-local mutation). */
function mapWith(patch) {
  return { ...structuredClone(SAMPLE_MAP), ...patch };
}

test('canonicalPath canonicalizes slashes and file-like paths', () => {
  assert.equal(canonicalPath('/'), '/');
  assert.equal(canonicalPath(''), '/');
  assert.equal(canonicalPath('/tools/wt/readme'), '/tools/wt/readme/');
  assert.equal(canonicalPath('/tools//wt/readme/'), '/tools/wt/readme/');
  assert.equal(canonicalPath('wt'), '/wt/');
  assert.equal(canonicalPath('/llms.txt'), '/llms.txt');
  assert.equal(canonicalPath('/foo.png'), '/foo.png');
});

test('applyRules resolves the spec §4 sample paths', () => {
  const rules = SAMPLE_MAP.rules;
  assert.equal(applyRules(rules, '/tools/run-kit/gui'), '/docs/gui/');
  assert.equal(applyRules(rules, '/tools/wt/readme'), '/wt/readme/');
  assert.equal(applyRules(rules, '/getting-started/install/'), '/toolkit/install/');
  assert.equal(applyRules(rules, '/foo.png'), '/foo.png');
});

test('isFileLike keys on a dot in the last segment', () => {
  assert.equal(isFileLike('/llms.txt'), true);
  assert.equal(isFileLike('/versions.json'), true);
  assert.equal(isFileLike('/wt/readme/'), false);
  assert.equal(isFileLike('/'), false);
});

test('validateMap accepts the sample map', () => {
  validateMap(SAMPLE_MAP);
});

test('validateMap rejects a wrong schema', () => {
  assert.throws(() => validateMap(mapWith({ schema: 2 })), /schema/);
});

test('validateMap rejects a missing keep entry', () => {
  assert.throws(() => validateMap(mapWith({ keep: ['/install'] })), /keep/);
});

test('validateMap rejects a non-canonical key', () => {
  const map = mapWith({});
  map.redirects = { ...map.redirects, '/tools/wt/readme': 'https://hexokit.com/wt/readme/' };
  assert.throws(() => validateMap(map), /\/tools\/wt\/readme.*not canonical/);
});

test('validateMap rejects an off-origin value', () => {
  const map = mapWith({});
  map.redirects = { ...map.redirects, '/wt/': 'https://example.com/wt/' };
  assert.throws(() => validateMap(map), /\/wt\//);
});

test('validateMap rejects a to origin other than hexokit.com', () => {
  assert.throws(() => validateMap(mapWith({ to: 'https://example.com' })), /to must be 'https:\/\/hexokit\.com'/);
});

test('validateMap rejects a redirects key with a dot segment', () => {
  const map = mapWith({});
  map.redirects = { ...map.redirects, '/../../outside/': 'https://hexokit.com/../../outside/' };
  assert.throws(() => validateMap(map), /dot segment/);
});

test('validateMap rejects a keep path used as a redirects key', () => {
  const map = mapWith({});
  map.redirects = { ...map.redirects, '/install/': 'https://hexokit.com/install' };
  assert.throws(() => validateMap(map), /keep/);
});

test('validateMap rejects rules without the identity catch-all', () => {
  const map = mapWith({ rules: SAMPLE_MAP.rules.slice(0, -1) });
  assert.throws(() => validateMap(map), /identity catch-all/);
});

test('validateMap rejects a broken equivalence invariant', () => {
  const map = mapWith({});
  map.redirects = { ...map.redirects, '/wt/': 'https://hexokit.com/elsewhere/wt/' };
  assert.throws(() => validateMap(map), /equivalence invariant.*\/wt\//);
});

test('checkFloor returns every missing path and nothing else', () => {
  const floor = '# comment\n\n/\n/run-kit/\n/fab-kit/fkf/\n/install\n/versions.json\n/tools/wt/readme/\n';
  assert.deepEqual(checkFloor(SAMPLE_MAP, floor), ['/fab-kit/fkf/']);
});

test('validateByteCopy accepts good copies and rejects the failures they exist to prevent', () => {
  validateByteCopy('/install', '#!/bin/sh\necho hi\n');
  validateByteCopy('/versions.json', JSON.stringify({ schema: 1, tools: { 'run-kit': { version: '1.0.0' } } }));
  validateByteCopy('/llms.txt', '# hexokit\n');

  assert.throws(() => validateByteCopy('/install', '<html>404</html>'), /\/install.*#!\/bin\/sh/);
  assert.throws(() => validateByteCopy('/versions.json', '<html>404</html>'), /\/versions\.json/);
  assert.throws(() => validateByteCopy('/versions.json', JSON.stringify({ schema: 1, tools: {} })), /tools/);
  assert.throws(() => validateByteCopy('/versions.json', JSON.stringify({ schema: 1, tools: ['run-kit'] })), /tools/);
  assert.throws(() => validateByteCopy('/llms.txt', '<html>404</html>'), /llms\.txt/);
  assert.throws(() => validateByteCopy('/llms.txt', ''), /llms\.txt/);
});

test('renderStub carries all four redirect mechanisms with the escaped target', () => {
  const target = 'https://hexokit.com/wt/readme/';
  const html = renderStub(target);
  assert.match(html, new RegExp(`<meta http-equiv="refresh" content="0; url=${target}">`));
  assert.match(html, new RegExp(`<link rel="canonical" href="${target}">`));
  assert.match(html, new RegExp(`<a href="${target}">${target}</a>`));
  assert.match(html, new RegExp(`<script>location\\.replace\\(${JSON.stringify(target)}\\)</script>`));
  assert.match(html, /<title>Moved to hexokit\.com<\/title>/);
  assert.match(html, /:root\{color-scheme:light dark\}/);
  assert.match(html, /a:focus-visible/);
  assert.doesNotMatch(html, /noindex/);
  assert.doesNotMatch(html, /src=|@import|url\(http/);
});

test('renderStub escapes a hostile target in HTML and JSON contexts', () => {
  const target = 'https://hexokit.com/x/"<script>&/';
  const html = renderStub(target);
  assert.ok(!html.includes(`content="0; url=${target}"`), 'raw target must not appear in an attribute');
  assert.match(html, /&quot;&lt;script&gt;&amp;/);
  assert.match(html, /location\.replace\("https:\/\/hexokit\.com\/x\/\\"\\u003cscript>&\/"\)/);
});

test('render404 embeds the fetched map and its inline script resolves the sample paths', () => {
  const html = render404(SAMPLE_MAP.to, SAMPLE_MAP.rules);
  assert.match(html, /const MAP = \{/);
  assert.match(html, /function canonicalPath/);
  assert.match(html, /function applyRules/);
  // No-JS fallback: a plain link to the hexokit.com root.
  assert.match(html, new RegExp(`<a id="target" href="${SAMPLE_MAP.to}/">${SAMPLE_MAP.to}/</a>`));

  const script = html.match(/<script>\n([\s\S]*?)\n<\/script>/)[1];
  const cases = [
    ['/tools/run-kit/gui', '', '', 'https://hexokit.com/docs/gui/'],
    ['/tools/wt/readme', '', '', 'https://hexokit.com/wt/readme/'],
    ['/getting-started/install/', '', '', 'https://hexokit.com/toolkit/install/'],
    ['/foo.png', '', '', 'https://hexokit.com/foo.png'],
    ['/never-existed/', '?a=1', '#frag', 'https://hexokit.com/never-existed/?a=1#frag'],
  ];
  for (const [pathname, search, hash, expected] of cases) {
    const link = {};
    const replaced = [];
    const context = {
      location: { pathname, search, hash, replace: (url) => replaced.push(url) },
      document: { getElementById: () => link },
    };
    vm.runInNewContext(script, context);
    assert.deepEqual(replaced, [expected], `location.replace for ${pathname}`);
    assert.equal(link.href, expected);
    assert.equal(link.textContent, expected);
  }
});

test('renderSecurityTxt names shll.ai as canonical and expires 6 months out', () => {
  const now = new Date('2026-09-12T09:13:00.000Z');
  const text = renderSecurityTxt(now);
  const lines = text.split('\n');
  assert.deepEqual(lines, [
    'Contact: https://github.com/sahil87/.github/security/advisories/new',
    'Expires: 2027-03-12T09:13:00.000Z',
    'Canonical: https://shll.ai/.well-known/security.txt',
    'Policy: https://github.com/sahil87/.github/blob/main/SECURITY.md',
    'Preferred-Languages: en',
    '',
  ]);
});

/** Build a minimal mock DOM for testing the Linear OAuth callback script hermetically. */
function makeOAuthDom(url, { clipboardWrite, execCommandResult = true } = {}) {
  const parsed = new URL(url);
  const elements = new Map();
  const makeEl = (id, { hidden = false, textContent = '' } = {}) => {
    const listeners = new Map();
    const el = {
      id,
      hidden,
      value: '',
      textContent,
      className: '',
      attributes: {},
      selected: false,
      focused: false,
      set innerHTML(_) {
        throw new Error(`innerHTML must never be used (touched on #${id})`);
      },
      setAttribute(name, val) {
        this.attributes[name] = val;
      },
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      async trigger(type) {
        const fn = listeners.get(type);
        if (fn) await fn();
      },
      focus() {
        this.focused = true;
      },
      select() {
        this.selected = true;
      },
      setSelectionRange() {},
    };
    elements.set(id, el);
    return el;
  };

  makeEl('view-success', { hidden: true });
  makeEl('view-error', { hidden: true });
  makeEl('view-empty', { hidden: false });
  makeEl('callback-url');
  makeEl('copy-url', { textContent: 'Copy callback URL' });
  makeEl('copy-url-status');
  makeEl('auth-code');
  makeEl('copy-code', { textContent: 'Copy code' });
  makeEl('copy-code-status');
  makeEl('state-row', { hidden: true });
  makeEl('auth-state');
  makeEl('error-code');
  makeEl('error-description', { hidden: true });

  const appended = [];
  const execCommands = [];
  const replaceStateCalls = [];
  const locationObj = {
    href: parsed.href,
    pathname: parsed.pathname,
    search: parsed.search,
    hash: parsed.hash,
  };
  const historyObj = {
    replaceState(state, title, nextUrl) {
      replaceStateCalls.push([{ ...state }, title, nextUrl]);
      locationObj.search = '';
      locationObj.hash = '';
      locationObj.href = `${parsed.origin}${nextUrl}`;
    },
  };
  const documentObj = {
    getElementById: (id) => {
      if (!elements.has(id)) throw new Error(`unexpected getElementById('${id}')`);
      return elements.get(id);
    },
    createElement: (tag) => makeEl(`created-${tag}-${appended.length}`),
    body: {
      appendChild(node) {
        appended.push(node);
      },
      removeChild(node) {
        node.removed = true;
      },
    },
    execCommand(cmd) {
      execCommands.push(cmd);
      return execCommandResult;
    },
  };
  const navigatorObj = clipboardWrite ? { clipboard: { writeText: clipboardWrite } } : {};
  const context = {
    window: { location: locationObj },
    location: locationObj,
    history: historyObj,
    document: documentObj,
    navigator: navigatorObj,
    URLSearchParams,
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  return { context, elements, replaceStateCalls, appended, execCommands };
}

test('renderLinearOAuthCallback enforces strict CSP, noindex, no external requests, and no unsafe sinks', () => {
  const html = renderLinearOAuthCallback();
  assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${LINEAR_OAUTH_CALLBACK_CSP}">`));
  assert.ok(html.includes('<meta name="robots" content="noindex, nofollow">'));
  assert.match(html, /:root\{color-scheme:light dark/);
  assert.match(html, /<details id="raw-code-details">/);
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/);
  assert.match(html, /Linear authorization complete — copy the callback URL below and paste it back into HexoKit or Grid/);

  // Zero external requests, zero external assets/fonts, no auto-redirect.
  assert.doesNotMatch(html, /\bsrc=|href="https?:|@import|url\(/i);
  assert.doesNotMatch(html, /http-equiv="refresh"|location\.replace|location\.assign|location\.href\s*=|window\.open/i);
  assert.doesNotMatch(html, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon/);

  // Zero HTML injection sinks.
  assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
});

test('renderLinearOAuthCallback script handles success, scrubs URL after capture, and copies via clipboard', async () => {
  const html = renderLinearOAuthCallback();
  const script = html.match(/<script>\n([\s\S]*?)\n<\/script>/)[1];
  const fullUrl = 'https://shll.ai/oauth/linear/callback/?code=lin_code_123&state=st_456';
  const copied = [];
  const dom = makeOAuthDom(fullUrl, {
    clipboardWrite: async (text) => {
      copied.push(text);
    },
  });

  vm.runInNewContext(script, dom.context);

  assert.deepEqual(dom.replaceStateCalls, [[{}, '', '/oauth/linear/callback/']]);
  assert.equal(dom.context.window.location.search, '');
  assert.equal(dom.elements.get('view-success').hidden, false);
  assert.equal(dom.elements.get('view-error').hidden, true);
  assert.equal(dom.elements.get('view-empty').hidden, true);
  assert.equal(dom.elements.get('callback-url').value, fullUrl);
  assert.equal(dom.elements.get('auth-code').value, 'lin_code_123');
  assert.equal(dom.elements.get('auth-state').textContent, 'st_456');
  assert.equal(dom.elements.get('state-row').hidden, false);

  await dom.elements.get('callback-url').trigger('click');
  assert.equal(dom.elements.get('callback-url').selected, true);

  await dom.elements.get('copy-url').trigger('click');
  assert.deepEqual(copied, [fullUrl]);
  assert.equal(dom.elements.get('copy-url').textContent, 'Copied!');

  await dom.elements.get('copy-code').trigger('click');
  assert.deepEqual(copied, [fullUrl, 'lin_code_123']);
  assert.equal(dom.elements.get('copy-code').textContent, 'Copied!');
});

test('renderLinearOAuthCallback falls back to textarea copy when navigator.clipboard is unavailable or rejects', async () => {
  const html = renderLinearOAuthCallback();
  const script = html.match(/<script>\n([\s\S]*?)\n<\/script>/)[1];
  const fullUrl = 'https://shll.ai/oauth/linear/callback/?code=fallback_code';
  const dom = makeOAuthDom(fullUrl, {
    clipboardWrite: async () => {
      throw new Error('clipboard denied');
    },
  });

  vm.runInNewContext(script, dom.context);
  await dom.elements.get('copy-url').trigger('click');

  assert.deepEqual(dom.execCommands, ['copy']);
  assert.equal(dom.appended.length, 1);
  assert.equal(dom.appended[0].value, fullUrl);
  assert.equal(dom.appended[0].removed, true);
  assert.equal(dom.elements.get('copy-url').textContent, 'Copied!');
});

test('renderLinearOAuthCallback handles error responses and empty direct visits safely', () => {
  const html = renderLinearOAuthCallback();
  const script = html.match(/<script>\n([\s\S]*?)\n<\/script>/)[1];

  const errDom = makeOAuthDom(
    'https://shll.ai/oauth/linear/callback/?error=access_denied&error_description=User+cancelled+authorization',
  );
  vm.runInNewContext(script, errDom.context);
  assert.deepEqual(errDom.replaceStateCalls, [[{}, '', '/oauth/linear/callback/']]);
  assert.equal(errDom.elements.get('view-error').hidden, false);
  assert.equal(errDom.elements.get('view-success').hidden, true);
  assert.equal(errDom.elements.get('view-empty').hidden, true);
  assert.equal(errDom.elements.get('error-code').textContent, 'access_denied');
  assert.equal(errDom.elements.get('error-description').textContent, 'User cancelled authorization');
  assert.equal(errDom.elements.get('error-description').hidden, false);

  const errNoDescDom = makeOAuthDom('https://shll.ai/oauth/linear/callback/?error=server_error');
  vm.runInNewContext(script, errNoDescDom.context);
  assert.equal(errNoDescDom.elements.get('error-code').textContent, 'server_error');
  assert.equal(errNoDescDom.elements.get('error-description').hidden, true);

  const emptyDom = makeOAuthDom('https://shll.ai/oauth/linear/callback/');
  vm.runInNewContext(script, emptyDom.context);
  assert.deepEqual(emptyDom.replaceStateCalls, []);
  assert.equal(emptyDom.elements.get('view-empty').hidden, false);
  assert.equal(emptyDom.elements.get('view-success').hidden, true);
  assert.equal(emptyDom.elements.get('view-error').hidden, true);
});

test('renderLinearOAuthCallback renders XSS payloads strictly via textContent and .value', () => {
  const html = renderLinearOAuthCallback();
  const script = html.match(/<script>\n([\s\S]*?)\n<\/script>/)[1];

  const xssCode = '<img src=x onerror=alert(1)>';
  const xssState = '"><script>alert(2)</script>';
  const codeUrl = `https://shll.ai/oauth/linear/callback/?code=${encodeURIComponent(xssCode)}&state=${encodeURIComponent(xssState)}`;
  const codeDom = makeOAuthDom(codeUrl);
  vm.runInNewContext(script, codeDom.context);
  assert.equal(codeDom.elements.get('auth-code').value, xssCode);
  assert.equal(codeDom.elements.get('auth-state').textContent, xssState);
  assert.equal(codeDom.elements.get('callback-url').value, codeUrl);

  const xssErr = '<script>alert(3)</script>';
  const xssDesc = '<svg onload=alert(4)>';
  const errUrl = `https://shll.ai/oauth/linear/callback/?error=${encodeURIComponent(xssErr)}&error_description=${encodeURIComponent(xssDesc)}`;
  const errDom = makeOAuthDom(errUrl);
  vm.runInNewContext(script, errDom.context);
  assert.equal(errDom.elements.get('error-code').textContent, xssErr);
  assert.equal(errDom.elements.get('error-description').textContent, xssDesc);
});

const INTEGRATION_ROUTES = {
  '/shll-ai-redirects.json': JSON.stringify(SAMPLE_MAP),
  '/install': '#!/bin/sh\necho install\n',
  '/versions.json': JSON.stringify({ schema: 1, generated_at: '2026-09-12T00:00:00.000Z', tools: { 'run-kit': { version: '1.0.0' } } }),
  '/llms.txt': '# hexokit\n',
  '/llms-full.txt': '# hexokit full\n',
};

const INTEGRATION_FLOOR = '# small floor matching the sample map\n/\n/run-kit/\n/tools/wt/readme/\n/install\n/versions.json\n';

/** Serve INTEGRATION_ROUTES (404 otherwise) on an ephemeral localhost port. */
async function serveRoutes(routes) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    const body = routes[req.url];
    if (body === undefined) {
      res.writeHead(404).end('not found');
    } else {
      res.writeHead(200).end(body);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}`, requests };
}

async function listFiles(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path.join(dir, entry.name), rel)));
    } else {
      files.push(rel);
    }
  }
  return files.sort();
}

const execFileAsync = promisify(execFile);

/** Run the real build CLI in a child process (async — the in-process HTTP
 *  server needs the event loop free to answer). Never rejects. */
async function runBuild(args) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [BUILD, ...args], { encoding: 'utf8' });
    return { status: 0, stdout, stderr };
  } catch (err) {
    return { status: err.code ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? String(err) };
  }
}

test('integration: build emits exactly the R6 file set plus the local Linear OAuth callback page', async (t) => {
  const { server, origin, requests } = await serveRoutes(INTEGRATION_ROUTES);
  const tmp = await mkdtemp(path.join(tmpdir(), 'shll-ai-stub-'));
  t.after(async () => {
    server.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const out = path.join(tmp, 'dist');
  const floor = path.join(tmp, 'floor.txt');
  await writeFile(floor, INTEGRATION_FLOOR);

  const result = await runBuild(['--origin', origin, '--out', out, '--floor', floor]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /6 stubs, 4 byte copies, rules: 8/);

  const expected = [
    '.well-known/security.txt',
    '404.html',
    'CNAME',
    'getting-started/install/index.html',
    'index.html',
    'install',
    'llms-full.txt',
    'llms.txt',
    LINEAR_OAUTH_CALLBACK_PATH,
    'robots.txt',
    'run-kit/gui/index.html',
    'run-kit/index.html',
    'tools/wt/readme/index.html',
    'versions.json',
    'wt/index.html',
  ];
  assert.deepEqual(await listFiles(out), expected);

  assert.equal(await readFile(path.join(out, 'CNAME'), 'utf8'), 'shll.ai\n');
  assert.equal(await readFile(path.join(out, 'robots.txt'), 'utf8'), 'User-agent: *\nAllow: /\n');
  assert.equal(await readFile(path.join(out, 'install'), 'utf8'), INTEGRATION_ROUTES['/install']);
  const stub = await readFile(path.join(out, 'tools', 'wt', 'readme', 'index.html'), 'utf8');
  assert.match(stub, /content="0; url=https:\/\/hexokit\.com\/wt\/readme\/"/);
  const notFound = await readFile(path.join(out, '404.html'), 'utf8');
  assert.match(notFound, /"to":"https:\/\/hexokit\.com"/);

  // Linear OAuth callback page is emitted locally, never fetched from hexokit.com.
  assert.ok(requests.every((reqPath) => !reqPath.startsWith('/oauth/')), `unexpected origin request: ${requests.join(', ')}`);
  const callbackHtml = await readFile(path.join(out, LINEAR_OAUTH_CALLBACK_PATH), 'utf8');
  assert.equal(callbackHtml, renderLinearOAuthCallback());
  assert.ok(callbackHtml.includes(`<meta http-equiv="Content-Security-Policy" content="${LINEAR_OAUTH_CALLBACK_CSP}">`));
  assert.ok(callbackHtml.includes('<meta name="robots" content="noindex, nofollow">'));
});

test('integration: a 3xx from the origin fails the build — redirects are never followed', async (t) => {
  const server = http.createServer((req, res) => {
    res.writeHead(302, { location: 'http://127.0.0.1:1/' }).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const tmp = await mkdtemp(path.join(tmpdir(), 'shll-ai-stub-'));
  t.after(async () => {
    server.close();
    await rm(tmp, { recursive: true, force: true });
  });

  const result = await runBuild(['--origin', origin, '--out', path.join(tmp, 'dist'), '--floor', path.join(tmp, 'floor.txt')]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /HTTP 302/);
});

test('integration: a 404 map fails closed and writes nothing', async (t) => {
  const { server, origin } = await serveRoutes({}); // every route 404s
  const tmp = await mkdtemp(path.join(tmpdir(), 'shll-ai-stub-'));
  t.after(async () => {
    server.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const out = path.join(tmp, 'dist');

  const result = await runBuild(['--origin', origin, '--out', out, '--floor', path.join(tmp, 'floor.txt')]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, new RegExp(`${origin}/shll-ai-redirects\\.json.*HTTP 404`));
  assert.deepEqual(await readdir(tmp), []); // nothing written
});

test('integration: an HTML /install body fails the build naming the shebang check', async (t) => {
  const { server, origin } = await serveRoutes({ ...INTEGRATION_ROUTES, '/install': '<html>404</html>' });
  const tmp = await mkdtemp(path.join(tmpdir(), 'shll-ai-stub-'));
  t.after(async () => {
    server.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const out = path.join(tmp, 'dist');
  const floor = path.join(tmp, 'floor.txt');
  await writeFile(floor, INTEGRATION_FLOOR);

  const result = await runBuild(['--origin', origin, '--out', out, '--floor', floor]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /\/install.*#!\/bin\/sh/);
  assert.deepEqual(await readdir(tmp), ['floor.txt']); // dist/ never created
});

test('integration: a floor regression fails the build listing the missing path', async (t) => {
  const { server, origin } = await serveRoutes(INTEGRATION_ROUTES);
  const tmp = await mkdtemp(path.join(tmpdir(), 'shll-ai-stub-'));
  t.after(async () => {
    server.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const out = path.join(tmp, 'dist');
  const floor = path.join(tmp, 'floor.txt');
  await writeFile(floor, `${INTEGRATION_FLOOR}/fab-kit/fkf/\n`);

  const result = await runBuild(['--origin', origin, '--out', out, '--floor', floor]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /floor check failed[\s\S]*\/fab-kit\/fkf\//);
});
