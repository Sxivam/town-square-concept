// Reads data/pay-config.json and data/ugc-brief.json at request time (never cached across edits),
// so a changed brief or pay rule is picked up without a redeploy of code.
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './http.js';

function readJSON(name) {
  const file = path.join(process.cwd(), 'data', name);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  try {
    return JSON.parse(raw);
  } catch {
    console.error(`[config] data/${name} is not valid JSON`);
    return null;
  }
}

export function readPay() {
  const pay = readJSON('pay-config.json');
  if (!pay || !pay.ugc || !pay.ugc.tracks) throw new HttpError(500, 'pay config is missing. data/pay-config.json needs a ugc block.');
  return pay;
}

// null when the brief file is not there yet
export function readBrief() {
  const brief = readJSON('ugc-brief.json');
  if (!brief || !Array.isArray(brief.formats)) return null;
  return brief;
}

export function requireBrief() {
  const brief = readBrief();
  if (!brief) throw new HttpError(503, 'the brief is not published yet. try again soon.');
  return brief;
}

export const dbMode = () => (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY ? 'live' : 'mock');
export const claudeMode = () => (process.env.ANTHROPIC_API_KEY ? 'live' : 'mock');

// every rule that applies to a format: its own rules, then the global ones
export function rulesFor(brief, formatId) {
  const fmt = (brief.formats || []).find((f) => f.id === formatId);
  if (!fmt) return null;
  const own = (fmt.rules || []).map((r) => ({ ...r, scope: 'format' }));
  const global = (brief.global_rules || []).map((r) => ({ ...r, scope: 'global' }));
  const seen = new Set();
  const rules = [...own, ...global].filter((r) => r && r.id && !seen.has(r.id) && seen.add(r.id));
  return { format: fmt, rules };
}

export function angleFor(brief, personaId, formatId) {
  const p = (brief.personas || []).find((x) => x.id === personaId);
  return (p && p.angles && p.angles[formatId]) || null;
}
