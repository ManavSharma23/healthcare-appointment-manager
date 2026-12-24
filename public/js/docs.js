import { initThemeToggle } from './dom.js';

initThemeToggle('themeToggleBtn');

/**
 * Lightweight, dependency-free parser for our structured OpenAPI 3.0 YAML subset.
 * Keeps Helmet CSP strict (script-src 'self') with zero third-party CDN bundles.
 */
function parseOpenApiPaths(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const meta = { title: 'PulseCare API', version: '1.0.0', description: '' };
  const endpoints = [];

  let section = '';
  let currentPath = '';
  let currentOp = null;
  let currentStatus = null;
  let inResponses = false;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = line.search(/\S/);
    const trimmed = line.trim();

    if (indent === 0) {
      section = trimmed.replace(/:$/, '');
      currentPath = '';
      currentOp = null;
      inResponses = false;
      continue;
    }

    if (section === 'info') {
      if (trimmed.startsWith('title:')) meta.title = trimmed.slice(6).trim();
      else if (trimmed.startsWith('version:')) meta.version = trimmed.slice(8).trim();
      else if (trimmed.startsWith('description:')) meta.description = trimmed.slice(12).trim();
      continue;
    }

    if (section === 'paths') {
      if (indent === 2 && trimmed.startsWith('/')) {
        currentPath = trimmed.replace(/:$/, '');
        currentOp = null;
        inResponses = false;
      } else if (indent === 4 && /^(get|post|put|patch|delete):$/i.test(trimmed)) {
        currentOp = {
          path: currentPath,
          method: trimmed.slice(0, -1).toUpperCase(),
          summary: '',
          auth: 'Public',
          responses: [],
        };
        endpoints.push(currentOp);
        inResponses = false;
        currentStatus = null;
      } else if (currentOp) {
        if (indent === 6 && trimmed.startsWith('summary:')) {
          currentOp.summary = trimmed.slice(8).trim();
        } else if (indent === 6 && trimmed.startsWith('security:')) {
          if (trimmed.includes('bearerAuth')) currentOp.auth = 'Bearer JWT';
          else if (trimmed.includes('cronSecret')) currentOp.auth = 'x-cron-secret / OIDC';
        } else if (indent === 6 && trimmed === 'responses:') {
          inResponses = true;
        } else if (inResponses && indent === 8 && /^'?(\d{3})'?:$/.test(trimmed)) {
          currentStatus = { code: trimmed.replace(/[':]/g, ''), description: '' };
          currentOp.responses.push(currentStatus);
        } else if (
          inResponses &&
          currentStatus &&
          indent === 10 &&
          trimmed.startsWith('description:')
        ) {
          currentStatus.description = trimmed.slice(12).trim();
        }
      }
    }
  }

  return { meta, endpoints };
}

function methodBadgeClass(method) {
  if (method === 'GET') return 'badge badge-teal';
  if (method === 'POST') return 'badge badge-amber';
  if (method === 'PATCH' || method === 'PUT') return 'badge badge-slate';
  return 'badge status-cancelled';
}

function renderEndpoints(listEl, endpoints, query, methodFilter) {
  listEl.replaceChildren();
  const q = query.trim().toLowerCase();
  const filtered = endpoints.filter((ep) => {
    if (methodFilter && ep.method !== methodFilter) return false;
    if (!q) return true;
    return (
      ep.path.toLowerCase().includes(q) ||
      ep.method.toLowerCase().includes(q) ||
      ep.summary.toLowerCase().includes(q) ||
      ep.auth.toLowerCase().includes(q)
    );
  });

  if (!filtered.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No endpoints match your filter.';
    listEl.appendChild(empty);
    return;
  }

  for (const ep of filtered) {
    const card = document.createElement('details');
    card.className = 'card docs-endpoint';

    const summary = document.createElement('summary');
    summary.className = 'docs-summary';

    const left = document.createElement('div');
    left.className = 'docs-left';

    const methodBadge = document.createElement('span');
    methodBadge.className = methodBadgeClass(ep.method);
    methodBadge.textContent = ep.method;

    const pathEl = document.createElement('code');
    pathEl.className = 'docs-path';
    pathEl.textContent = ep.path;

    const descEl = document.createElement('span');
    descEl.className = 'muted';
    descEl.textContent = ep.summary;

    left.append(methodBadge, pathEl, descEl);

    const authBadge = document.createElement('span');
    authBadge.className = ep.auth === 'Public' ? 'badge badge-slate' : 'badge badge-teal';
    authBadge.textContent = ep.auth;

    summary.append(left, authBadge);
    card.appendChild(summary);

    const body = document.createElement('div');
    body.className = 'docs-body stack-xs';
    const respTitle = document.createElement('strong');
    respTitle.className = 'label';
    respTitle.textContent = 'Responses';
    body.appendChild(respTitle);

    const ul = document.createElement('ul');
    ul.className = 'compact-list';
    for (const r of ep.responses) {
      const li = document.createElement('li');
      const code = document.createElement('code');
      code.textContent = r.code;
      li.append(code, document.createTextNode(` — ${r.description}`));
      ul.appendChild(li);
    }
    body.appendChild(ul);
    card.appendChild(body);
    listEl.appendChild(card);
  }
}

(async () => {
  const metaEl = document.getElementById('docsMeta');
  const verEl = document.getElementById('docsVersion');
  const listEl = document.getElementById('docsList');
  const searchEl = document.getElementById('docsSearch');
  const methodEl = document.getElementById('docsMethodFilter');

  try {
    const res = await fetch('/docs/openapi.yaml');
    if (!res.ok) throw new Error(`Failed to load spec (${res.status})`);
    const yaml = await res.text();
    const { meta, endpoints } = parseOpenApiPaths(yaml);

    metaEl.textContent = `${meta.description} (${endpoints.length} endpoints documented)`;
    verEl.textContent = `v${meta.version}`;

    const refresh = () => renderEndpoints(listEl, endpoints, searchEl.value, methodEl.value);
    searchEl.addEventListener('input', refresh);
    methodEl.addEventListener('change', refresh);
    refresh();
  } catch (err) {
    metaEl.textContent = err.message;
  }
})();
