#!/usr/bin/env node
// Builds reports/summary.html from the JUnit files and run-*.json (scrubbed inputs only).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const reports = join(process.cwd(), 'reports');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rows = [];
const failures = [];
const junitDir = join(reports, 'junit');
for (const f of existsSync(junitDir) ? readdirSync(junitDir).filter((x) => x.endsWith('.xml')) : []) {
  const xml = readFileSync(join(junitDir, f), 'utf8');
  const m = /<testsuites[^>]*tests="(\d+)"[^>]*failures="(\d+)"[^>]*errors="(\d+)"/.exec(xml) || /<testsuites[^>]*tests="(\d+)"[^>]*failures="(\d+)"/.exec(xml);
  rows.push({ file: f, tests: m?.[1] ?? '?', failures: m?.[2] ?? '?', errors: m?.[3] ?? '0' });
  for (const t of xml.matchAll(/<testcase[^>]*name="([^"]*)"[^>]*>\s*<failure/g)) failures.push(`${f}: ${t[1]}`);
}
const runs = existsSync(reports) ? readdirSync(reports).filter((x) => /^run-.*\.json$/.test(x)).map((x) => JSON.parse(readFileSync(join(reports, x), 'utf8'))) : [];
const red = failures.length > 0 || rows.some((r) => r.failures !== '0' || r.errors !== '0');
const html = `<!doctype html><meta charset="utf-8"><title>dq_e2e_flows ${red ? 'RED' : 'green'}</title>
<style>body{font:14px system-ui;margin:2rem}td,th{border:1px solid #ccc;padding:4px 8px}table{border-collapse:collapse}.red{color:#b00}.green{color:#070}</style>
<h1 class="${red ? 'red' : 'green'}">dq_e2e_flows: ${red ? 'RED' : 'green'}</h1>
${runs.map((r) => `<p>${esc(r.suite)}: run <b>${esc(r.runId)}</b> → ${esc(r.target)} (${esc(r.backend)}, backend commit ${esc(r.backendVersion?.commit)})${(r.warnings || []).map((w) => `<br>warning: ${esc(w)}`).join('')}</p>`).join('')}
<table><tr><th>suite</th><th>tests</th><th>failures</th><th>errors</th></tr>${rows.map((r) => `<tr><td>${esc(r.file)}</td><td>${r.tests}</td><td>${r.failures}</td><td>${r.errors}</td></tr>`).join('')}</table>
${failures.length ? `<h2>Failures</h2><ul>${failures.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
<p>Playwright report: playwright-html/index.html · recordings (scrubbed): recordings/</p>`;
writeFileSync(join(reports, 'summary.html'), html);
console.log(`[summary] ${red ? 'RED' : 'green'}: ${rows.map((r) => `${r.file} ${r.tests}/${r.failures}`).join(', ')}`);
process.exitCode = 0;
