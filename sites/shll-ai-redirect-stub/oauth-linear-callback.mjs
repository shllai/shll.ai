/**
 * oauth-linear-callback.mjs — local static Linear OAuth 2.0 PKCE copy-code
 * callback page emitted at `dist/oauth/linear/callback/index.html` for
 * `https://shll.ai/oauth/linear/callback/` (shared by HexoKit and Grid).
 *
 * Security invariants:
 * - Zero external network requests, zero external assets/fonts, no auto-redirect.
 * - Strict CSP (`default-src 'none'` with inline style/script only) and `noindex, nofollow`.
 * - Query string is scrubbed immediately via `history.replaceState` after reading.
 * - All query parameters are rendered strictly via `textContent` / `.value` (never `innerHTML`).
 */

/** Output path under `dist/` for the Linear OAuth callback page. */
export const LINEAR_OAUTH_CALLBACK_PATH = 'oauth/linear/callback/index.html';

/** Strict Content-Security-Policy meta value for the OAuth callback page. */
export const LINEAR_OAUTH_CALLBACK_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'";

const CALLBACK_CSS = `:root{color-scheme:light dark;--bg:#f8f9fa;--card:#fff;--border:#d0d7de;--fg:#1f2328;--muted:#59636e;--field-bg:#f3f4f6;--accent:#1f2328;--accent-fg:#fff;--danger:#cf222e}@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--card:#161b22;--border:#30363d;--fg:#e6edf3;--muted:#8b949e;--field-bg:#0d1117;--accent:#e6edf3;--accent-fg:#0d1117;--danger:#f85149}}*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;min-height:100vh;padding:2rem 1rem;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:14px/1.6 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace}main{width:100%;max-width:40rem;background:var(--card);border:1px solid var(--border);border-radius:10px;padding:1.5rem}.eyebrow{margin:0 0 .5rem;font-size:.75rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}h1{margin:0 0 .75rem;font-size:1.15rem;line-height:1.35}p{margin:0 0 1rem}.muted{color:var(--muted)}.error-title{color:var(--danger)}label{display:block;margin:0 0 .35rem;font-size:.8rem;color:var(--muted)}textarea,input[type="text"]{width:100%;padding:.65rem .75rem;border:1px solid var(--border);border-radius:6px;background:var(--field-bg);color:var(--fg);font:inherit;font-size:.85rem;line-height:1.45;resize:none;word-break:break-all}.actions{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem;margin:.85rem 0 0}button{appearance:none;cursor:pointer;border:1px solid var(--border);border-radius:6px;padding:.55rem .95rem;font:inherit;font-weight:600;background:var(--field-bg);color:var(--fg)}button.primary{background:var(--accent);color:var(--accent-fg);border-color:var(--accent)}button:focus-visible,textarea:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid currentColor;outline-offset:2px}.status{font-size:.8rem;color:var(--muted)}details{margin-top:1.25rem;padding-top:1rem;border-top:1px solid var(--border)}summary{cursor:pointer;color:var(--muted);font-size:.85rem}.details-body{margin-top:.85rem}.meta{margin:.75rem 0 0;font-size:.8rem;color:var(--muted);word-break:break-all}.error-box{padding:.75rem;border:1px solid var(--border);border-radius:6px;background:var(--field-bg);margin:0 0 1rem;word-break:break-word}.error-code{margin:0;font-weight:600;color:var(--danger)}.error-desc{margin:.35rem 0 0}.sr-copy{position:fixed;top:-9999px;left:-9999px;opacity:0}noscript p{margin-top:1rem;padding:.75rem;border:1px solid var(--border);border-radius:6px;background:var(--field-bg)}`;

const CALLBACK_BODY = `<main>
  <p class="eyebrow">shll.ai · Linear OAuth</p>

  <section id="view-success" hidden>
    <h1>Linear authorization complete</h1>
    <p>Linear authorization complete — copy the callback URL below and paste it back into HexoKit or Grid.</p>
    <label for="callback-url">Callback URL</label>
    <textarea id="callback-url" readonly rows="3" spellcheck="false" autocomplete="off" aria-label="Callback URL"></textarea>
    <div class="actions">
      <button id="copy-url" class="primary" type="button">Copy callback URL</button>
      <span id="copy-url-status" class="status" role="status" aria-live="polite"></span>
    </div>
    <details id="raw-code-details">
      <summary>Copy raw authorization code instead</summary>
      <div class="details-body">
        <label for="auth-code">Authorization code</label>
        <input id="auth-code" type="text" readonly spellcheck="false" autocomplete="off" aria-label="Authorization code">
        <div class="actions">
          <button id="copy-code" type="button">Copy code</button>
          <span id="copy-code-status" class="status" role="status" aria-live="polite"></span>
        </div>
        <p id="state-row" class="meta" hidden>state: <span id="auth-state"></span></p>
      </div>
    </details>
  </section>

  <section id="view-error" hidden>
    <h1 class="error-title">Linear authorization failed</h1>
    <div class="error-box">
      <p id="error-code" class="error-code"></p>
      <p id="error-description" class="error-desc" hidden></p>
    </div>
    <p class="muted">Return to HexoKit or Grid and retry connecting Linear.</p>
  </section>

  <section id="view-empty">
    <h1>Linear OAuth callback</h1>
    <p>This is the Linear OAuth callback endpoint for HexoKit and Grid.</p>
    <p class="muted">It should be reached from an app's Connect flow — return to HexoKit or Grid to start connecting Linear.</p>
  </section>

  <noscript>
    <p>JavaScript is disabled. If you arrived here from Linear, copy the full URL from your browser address bar and paste it into HexoKit or Grid.</p>
  </noscript>
</main>`;

const CALLBACK_SCRIPT = `(function () {
  const fullUrl = window.location.href;
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const state = params.get('state');
  const error = params.get('error');
  const errorDescription = params.get('error_description');

  if (window.location.search || window.location.hash) {
    try {
      history.replaceState({}, '', window.location.pathname);
    } catch {
      // Ignore environments where history.replaceState is restricted.
    }
  }

  const successView = document.getElementById('view-success');
  const errorView = document.getElementById('view-error');
  const emptyView = document.getElementById('view-empty');

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.className = 'sr-copy';
    ta.setAttribute('readonly', '');
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    if (typeof ta.setSelectionRange === 'function') {
      ta.setSelectionRange(0, text.length);
    }
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    } finally {
      document.body.removeChild(ta);
    }
    return ok;
  }

  async function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to textarea fallback.
      }
    }
    return fallbackCopy(text);
  }

  function wireSelectOnClick(field) {
    const selectAll = function () {
      field.select();
      if (typeof field.setSelectionRange === 'function') {
        field.setSelectionRange(0, field.value.length);
      }
    };
    field.addEventListener('click', selectAll);
    field.addEventListener('focus', selectAll);
  }

  function wireCopyButton(button, statusEl, field, value, defaultLabel) {
    let resetTimer = null;
    button.addEventListener('click', async function () {
      const copied = await copyText(value);
      if (resetTimer !== null) clearTimeout(resetTimer);
      if (copied) {
        button.textContent = 'Copied!';
        statusEl.textContent = 'Copied to clipboard.';
      } else {
        field.focus();
        field.select();
        button.textContent = defaultLabel;
        statusEl.textContent = 'Press Ctrl/Cmd+C to copy.';
      }
      resetTimer = setTimeout(function () {
        button.textContent = defaultLabel;
        statusEl.textContent = '';
        resetTimer = null;
      }, 2000);
    });
  }

  if (error) {
    emptyView.hidden = true;
    successView.hidden = true;
    errorView.hidden = false;
    document.getElementById('error-code').textContent = error;
    if (errorDescription) {
      const descEl = document.getElementById('error-description');
      descEl.textContent = errorDescription;
      descEl.hidden = false;
    }
    return;
  }

  if (code) {
    emptyView.hidden = true;
    errorView.hidden = true;
    successView.hidden = false;

    const urlField = document.getElementById('callback-url');
    urlField.value = fullUrl;
    wireSelectOnClick(urlField);

    const codeField = document.getElementById('auth-code');
    codeField.value = code;
    wireSelectOnClick(codeField);

    if (state) {
      document.getElementById('auth-state').textContent = state;
      document.getElementById('state-row').hidden = false;
    }

    wireCopyButton(
      document.getElementById('copy-url'),
      document.getElementById('copy-url-status'),
      urlField,
      fullUrl,
      'Copy callback URL',
    );
    wireCopyButton(
      document.getElementById('copy-code'),
      document.getElementById('copy-code-status'),
      codeField,
      code,
      'Copy code',
    );
    return;
  }

  successView.hidden = true;
  errorView.hidden = true;
  emptyView.hidden = false;
})();`;

/** Render the static Linear OAuth 2.0 PKCE copy-code callback page. */
export function renderLinearOAuthCallback() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta http-equiv="Content-Security-Policy" content="${LINEAR_OAUTH_CALLBACK_CSP}">
<title>Linear OAuth Callback — shll.ai</title>
<style>${CALLBACK_CSS}</style>
</head>
<body>
${CALLBACK_BODY}
<script>
${CALLBACK_SCRIPT}
</script>
</body>
</html>
`;
}
