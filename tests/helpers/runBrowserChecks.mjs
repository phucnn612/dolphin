// Runs the checks() of a parser-only *.browser.mjs suite under Node, with the mini DOM instead of Chromium.
// Usage: node tests/helpers/runBrowserChecks.mjs tests/question-types-import.browser.mjs
// Suites that render React (rich-code.browser.mjs, rich-editor.browser.mjs) still need Playwright.
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../..', import.meta.url));
const { installMiniDom } = await import('./miniDom.mjs');
installMiniDom();
const src = readFileSync(process.argv[2], 'utf8');
const start = src.indexOf('const checks = async () => {');
let depth = 0, i = src.indexOf('{', start), end = i;
for (; end < src.length; end++) { if (src[end] === '{') depth++; else if (src[end] === '}' && --depth === 0) break; }
const body = src.slice(i + 1, end).replace(/await import\(/g, 'await __load(');
const server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent', optimizeDeps: { noDiscovery: true, include: [] } });
const __load = (p) => server.ssrLoadModule(p);
try { console.log(await new Function('__load', `return (async () => {${body}})()`)(__load)); }
catch (e) { console.error('FAILED:', e.message); process.exitCode = 1; }
finally { await server.close(); }
