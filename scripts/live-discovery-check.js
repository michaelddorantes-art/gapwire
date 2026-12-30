#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { buildLiveCheckReport, etNow, formatLiveCheckReport } from '../src/liveCheck.js';

const LIMIT = 6;
const BASE_URL = String(process.env.GAPWIRE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const WEBHOOK_URL = String(process.env.ALERT_WEBHOOK_URL || '').trim();
const REPORT_PATH = String(process.env.CHECK_REPORT_PATH || '').trim();
const TIMEOUT_MS = Number(process.env.CHECK_TIMEOUT_MS) || 60_000;

async function sendWebhook(text) {
  try {
    const response = await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return `Webhook returned HTTP ${response.status}.`;
    return null;
  } catch (error) {
    return `Webhook failed: ${error?.message || error}`;
  }
}

const et = etNow();
const url = `${BASE_URL}/api/discover?limit=${LIMIT}`;
let payload = null;
const requestFailures = [];

try {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`HTTP ${response.status}${body?.error ? `: ${body.error}` : ''}`);
  if (!body || typeof body !== 'object') throw new Error('API did not return JSON.');
  payload = body;
} catch (error) {
  requestFailures.push(`Request failed: ${error?.message || error}`);
}

const report = buildLiveCheckReport({ payload, requestFailures, et, url });
let text = formatLiveCheckReport(report);

if (WEBHOOK_URL) {
  const webhookError = await sendWebhook(text);
  if (webhookError) {
    report.failures.push(webhookError);
    report.status = 'FAIL';
    text = formatLiveCheckReport(report);
  }
}

console.log(text);

if (REPORT_PATH) {
  try {
    writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  } catch (error) {
    console.error(`Could not write report: ${error?.message || error}`);
    if (report.status === 'PASS') process.exitCode = 1;
  }
}

if (report.status === 'FAIL') process.exitCode = 1;
