#!/usr/bin/env tsx
/**
 * OpenAPI coverage check.
 *
 * Compares the routes actually registered on the Express app against the
 * paths documented in `backend/src/docs/openapi.yaml`.
 *
 * Usage (from repo root):
 *   pnpm tsx scripts/check-openapi-coverage.ts
 *
 * Exit codes:
 *   0 - every registered Express route is documented in the OpenAPI spec
 *       (stale/documented-but-removed routes are reported as warnings only)
 *   1 - one or more registered Express routes are missing from the spec
 */

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const BACKEND_ROOT = path.join(REPO_ROOT, 'backend');
const OPENAPI_PATH = path.join(BACKEND_ROOT, 'src', 'docs', 'openapi.yaml');

// Test-safe environment so importing the app factory does not require real
// configuration (DB URLs, secrets, etc.).
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'openapi-coverage-check-secret';

type RouteEntry = string; // "METHOD /normalized/path"

interface LayerLike {
  name?: string;
  route?: {
    path?: string | string[];
    methods?: Record<string, boolean>;
  };
  handle?: {
    stack?: LayerLike[];
  };
  regexp?: RegExp;
  path?: string;
}

/**
 * Normalize a route path so Express params and OpenAPI templates compare equal.
 *   /jobs/:id            -> /jobs/{param}
 *   /jobs/:jobType/:id   -> /jobs/{param}/{param}
 *   /jobs/{jobId}        -> /jobs/{param}
 */
function normalizePath(rawPath: string): string {
  let p = rawPath.trim();
  if (!p.startsWith('/')) p = `/${p}`;

  // Collapse duplicate slashes.
  p = p.replace(/\/{2,}/g, '/');

  // Normalize Express params (:id, :jobType?, :id(\d+)) and OpenAPI templates ({id}).
  p = p.replace(/\/:([A-Za-z0-9_]+)(\([^)]*\))?\??/g, '/{param}');
  p = p.replace(/\/\{[^}]+\}/g, '/{param}');

  // Strip trailing slash (except for root).
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);

  return p;
}

/**
 * Best-effort extraction of the mount path prefix from an Express layer.
 * Express stores the mount path in `layer.path` (v4.17+) or encodes it in
 * `layer.regexp` (older versions / complex patterns).
 */
function getMountPrefix(layer: LayerLike): string {
  if (typeof layer.path === 'string' && layer.path.length > 0) {
    return layer.path;
  }

  const regexp = layer.regexp;
  if (!regexp) return '';

  const source = regexp.source;
  // Fast path: Express' "match anything" router regexp.
  if (source === '^\\/?(?=\\/|$)') return '';

  // Extract literal segments from patterns like:
  //   ^\/api\/v1\/?(?=\/|$)
  //   ^\/jobs\/?(?=\/|$)
  const match = source.match(/^\^\\\/(.*?)\\\/\?\(\?=\\\/\|\$\)$/);
  if (match && match[1]) {
    const segments = match[1]
      .split('\\/')
      .filter((s) => s.length > 0 && !s.startsWith('(') && !s.includes('?'));
    if (segments.length > 0) {
      return `/${segments.join('/')}`;
    }
  }

  return '';
}

function joinPaths(prefix: string, routePath: string): string {
  const a = prefix.replace(/\/+$/, '');
  const b = routePath.startsWith('/') ? routePath : `/${routePath}`;
  const joined = `${a}${b}`;
  return joined.length === 0 ? '/' : joined;
}

function collectRoutes(
  stack: LayerLike[] | undefined,
  prefix: string,
  out: Set<RouteEntry>,
): void {
  if (!Array.isArray(stack)) return;

  for (const layer of stack) {
    if (!layer) continue;

    // A route layer: layer.route exists with methods + path.
    if (layer.route) {
      const route = layer.route;
      const methods = route.methods || {};
      const routePaths = Array.isArray(route.path)
        ? route.path
        : [route.path ?? ''];

      for (const routePath of routePaths) {
        const full = joinPaths(prefix, routePath || '');
        const normalized = normalizePath(full);
        for (const method of Object.keys(methods)) {
          if (!methods[method]) continue;
          if (method === '_all') continue;
          out.add(`${method.toUpperCase()} ${normalized}`);
        }
      }
      continue;
    }

    // A mounted router: layer.handle.stack exists.
    if (layer.handle && Array.isArray(layer.handle.stack)) {
      const mountPrefix = getMountPrefix(layer);
      const nextPrefix = mountPrefix
        ? joinPaths(prefix, mountPrefix)
        : prefix;
      collectRoutes(layer.handle.stack, nextPrefix, out);
    }
  }
}

/**
 * Minimal YAML parser sufficient to extract `paths` -> path -> method keys
 * from openapi.yaml. Avoids a hard dependency on a YAML library while still
 * handling the indentation-based structure of OpenAPI documents.
 */
function extractOpenApiRoutes(yamlText: string): Set<RouteEntry> {
  const routes = new Set<RouteEntry>();
  const lines = yamlText.split(/\r?\n/);

  const HTTP_METHODS = new Set([
    'get',
    'put',
    'post',
    'delete',
    'options',
    'head',
    'patch',
    'trace',
  ]);

  let inPaths = false;
  let pathsIndent = -1;
  let currentPath: string | null = null;
  let currentPathIndent = -1;

  for (const rawLine of lines) {
    // Strip comments (naive: only when not inside quotes).
    const line = rawLine.replace(/\s+#.*$/, '');
    if (line.trim().length === 0) continue;

    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();

    if (!inPaths) {
      if (/^paths\s*:\s*$/.test(trimmed)) {
        inPaths = true;
        pathsIndent = indent;
      }
      continue;
    }

    // Left the `paths` block.
    if (indent <= pathsIndent && !trimmed.startsWith('#')) {
      // A new top-level key (e.g. `components:`).
      if (/^[A-Za-z0-9_-]+\s*:/.test(trimmed)) {
        inPaths = false;
        currentPath = null;
        continue;
      }
    }

    // A path key, e.g. `  /jobs/{id}:`
    const pathMatch = trimmed.match(/^(['"]?)(\/[^'"]*)\1\s*:\s*$/);
    if (pathMatch && indent > pathsIndent) {
      currentPath = pathMatch[2];
      currentPathIndent = indent;
      continue;
    }

    // A method key under the current path, e.g. `    get:`
    if (currentPath && indent > currentPathIndent) {
      const methodMatch = trimmed.match(/^([A-Za-z]+)\s*:\s*$/);
      if (methodMatch) {
        const method = methodMatch[1].toLowerCase();
        if (HTTP_METHODS.has(method)) {
          routes.add(`${method.toUpperCase()} ${normalizePath(currentPath)}`);
        }
      }
    }
  }

  return routes;
}

async function main(): Promise<void> {
  // Load the OpenAPI spec first so we fail fast on a missing file.
  if (!fs.existsSync(OPENAPI_PATH)) {
    console.error(`OpenAPI spec not found at: ${OPENAPI_PATH}`);
    process.exit(1);
  }
  const yamlText = fs.readFileSync(OPENAPI_PATH, 'utf8');
  const documentedRoutes = extractOpenApiRoutes(yamlText);

  // Import the Express app factory from the backend workspace.
  const appModulePath = path.join(BACKEND_ROOT, 'src', 'app.ts');
  if (!fs.existsSync(appModulePath)) {
    console.error(`Express app factory not found at: ${appModulePath}`);
    process.exit(1);
  }

  const appModule = await import(appModulePath);
  const buildApp =
    appModule.default ??
    appModule.buildApp ??
    appModule.createApp ??
    appModule.app;

  let app: any;
  if (typeof buildApp === 'function') {
    app = await buildApp();
  } else if (buildApp && typeof buildApp === 'object') {
    app = buildApp;
  } else {
    console.error(
      'Could not find an Express app factory export in backend/src/app.ts ' +
        '(expected a default export, buildApp, createApp, or app).',
    );
    process.exit(1);
  }

  const expressRoutes = new Set<RouteEntry>();
  const router = app._router ?? app.router;
  collectRoutes(router?.stack, '', expressRoutes);

  const undocumented: RouteEntry[] = [];
  for (const route of expressRoutes) {
    if (!documentedRoutes.has(route)) undocumented.push(route);
  }

  const stale: RouteEntry[] = [];
  for (const route of documentedRoutes) {
    if (!expressRoutes.has(route)) stale.push(route);
  }

  undocumented.sort();
  stale.sort();

  console.log('OpenAPI coverage report');
  console.log('========================');
  console.log(`Express routes:    ${expressRoutes.size}`);
  console.log(`Documented routes: ${documentedRoutes.size}`);
  console.log('');

  if (undocumented.length > 0) {
    console.log(`Undocumented routes (${undocumented.length}):`);
    for (const route of undocumented) {
      console.log(`  - ${route}`);
    }
    console.log('');
  } else {
    console.log('Undocumented routes: none');
    console.log('');
  }

  if (stale.length > 0) {
    console.log(
      `Stale documented routes (in OpenAPI but not registered) (${stale.length}):`,
    );
    for (const route of stale) {
      console.log(`  - ${route}`);
    }
    console.log('');
  } else {
    console.log('Stale documented routes: none');
    console.log('');
  }

  if (undocumented.length > 0) {
    console.error(
      `FAIL: ${undocumented.length} registered Express route(s) are missing from openapi.yaml.`,
    );
    process.exit(1);
  }

  if (stale.length > 0) {
    console.warn(
      `WARN: ${stale.length} documented route(s) are no longer registered in Express.`,
    );
  }

  console.log('PASS: all registered Express routes are documented in openapi.yaml.');
  process.exit(0);
}

main().catch((err) => {
  console.error('OpenAPI coverage check failed with an unexpected error:');
  console.error(err);
  process.exit(1);
});