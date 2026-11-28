#!/usr/bin/env node
/**
 * Push the working tree to GitHub through the Git Data API.
 *
 * Why not `git push`: this machine can reach api.github.com but not github.com:443
 * (TCP timeout), so the smart-HTTP transport never completes. The REST API works,
 * and every commit it creates is a normal commit — the repo stays clonable.
 *
 * Usage:
 *   node tools/push.mjs                 # push current tree to main
 *   node tools/push.mjs "commit message"
 *   GH_REPO=owner/name GH_BRANCH=main node tools/push.mjs
 *
 * Auth: reuses the token from `gh auth token` (needs the `repo` scope).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const REPO = process.env.GH_REPO || 'Marshall-Jimmy/snowline-studio';
const BRANCH = process.env.GH_BRANCH || 'main';
const MESSAGE = process.argv[2] || `Update from local · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;

const SKIP_DIRS = new Set(['.git', 'node_modules', '.idea', '.vscode', 'data']);
const SKIP_FILE = [
  /^\.DS_Store$/i,
  /^Thumbs\.db$/i,
  /\.log$/i,
  /^probe.*\.png$/i,
  /^crop-.*\.png$/i,
  /^test-.*\.png$/i,
  /^export-test\./i,
  /^live-.*\.png$/i,
];
// data/ holds per-machine runtime state; keep only the placeholder.
const ALLOW_IN_DATA = /^data\/\.gitkeep$/;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = path.relative(ROOT, path.join(dir, entry.name)).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) {
        if (entry.name === 'data' && fs.existsSync(path.join(dir, entry.name, '.gitkeep'))) out.push('data/.gitkeep');
        continue;
      }
      walk(path.join(dir, entry.name), out);
    } else {
      if (SKIP_FILE.some(re => re.test(entry.name))) continue;
      if (rel.startsWith('data/') && !ALLOW_IN_DATA.test(rel)) continue;
      if (/\.(png|jpg|jpeg|gif|webp|zip|mp4)$/i.test(rel) && /^(probe|test|final|crop)/i.test(entry.name)) continue;
      out.push(rel);
    }
  }
  return out;
}

const token = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
if (!token) throw new Error('No GitHub token. Run: gh auth login');

async function api(endpoint, init = {}) {
  const res = await fetch(`https://api.github.com${endpoint}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      'User-Agent': 'snowline-push',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${init.method || 'GET'} ${endpoint} → ${res.status} ${text.slice(0, 400)}`);
  return data;
}

async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await fn(items[i], i);
    }
  }));
  return results;
}

const files = walk(ROOT).sort();
console.log(`→ ${REPO}@${BRANCH}: ${files.length} files`);

// GitHub refuses the Git Data API on a repo with zero commits, so seed one.
async function ensureInitialized() {
  try {
    await api(`/repos/${REPO}/git/ref/heads/${BRANCH}`);
  } catch (err) {
    // 404 = no branch yet; 409 = repository has zero commits. Both need a seed.
    if (!/40[49]/.test(err.message)) throw err;
    await api(`/repos/${REPO}/contents/.gitkeep`, {
      method: 'PUT',
      body: JSON.stringify({
        message: 'chore: initialize repository',
        content: Buffer.from('').toString('base64'),
        branch: BRANCH,
      }),
    });
    console.log('  seeded initial commit');
  }
}
await ensureInitialized();

// 1. blobs
let done = 0;
const entries = await pool(files, 8, async file => {
  const buf = fs.readFileSync(path.join(ROOT, file));
  const blob = await api(`/repos/${REPO}/git/blobs`, {
    method: 'POST',
    body: JSON.stringify({ content: buf.toString('base64'), encoding: 'base64' }),
  });
  done += 1;
  process.stdout.write(`\r  uploading ${done}/${files.length}`);
  return { path: file, mode: '100644', type: 'blob', sha: blob.sha };
});
process.stdout.write('\n');

// 2. tree (full snapshot: files missing from this list are dropped in the new commit)
const tree = await api(`/repos/${REPO}/git/trees`, {
  method: 'POST',
  body: JSON.stringify({ tree: entries }),
});

// 3. parent commit, if the branch already exists (GH_ROOT=1 starts a fresh history)
let parent = null;
if (!process.env.GH_ROOT) {
  try {
    const ref = await api(`/repos/${REPO}/git/ref/heads/${BRANCH}`);
    parent = ref.object.sha;
  } catch (err) {
    if (!/40[49]/.test(err.message)) throw err;
  }
}

// 4. commit
const commit = await api(`/repos/${REPO}/git/commits`, {
  method: 'POST',
  body: JSON.stringify({
    message: MESSAGE,
    tree: tree.sha,
    parents: parent ? [parent] : [],
  }),
});

// 5. move (or create) the branch
try {
  await api(`/repos/${REPO}/git/refs/heads/${BRANCH}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: commit.sha, force: true }),
  });
} catch (err) {
  if (!/42[12]|404/.test(err.message)) throw err;
  await api(`/repos/${REPO}/git/refs`, {
    method: 'POST',
    body: JSON.stringify({ ref: `refs/heads/${BRANCH}`, sha: commit.sha }),
  });
}

console.log(`✓ ${commit.sha.slice(0, 7)} pushed`);
console.log(`  https://github.com/${REPO}/commit/${commit.sha}`);
