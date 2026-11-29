const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const REPO_ROOT = path.resolve(__dirname, '..');

function loadTsModuleCjs(entryRelativePath) {
  const entryPath = path.join(REPO_ROOT, entryRelativePath);
  const result = esbuild.buildSync({
    entryPoints: [entryPath],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    define: {
      'import.meta.env': JSON.stringify({
        VITE_PUSH_RECOVERY_API_URL: '',
      }),
    },
  });

  const code = result.outputFiles[0].text;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code);
  fn(mod.exports, require, mod, entryPath, path.dirname(entryPath));
  return mod.exports;
}

async function run() {
  // 1. Validate community-events.json
  const eventsRaw = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'data', 'community-events.json'),
    'utf-8'
  );
  const events = JSON.parse(eventsRaw);
  assert.equal(Array.isArray(events), true, 'community-events.json must be an array');
  assert.equal(events.length, 12, 'Expected 12 seeded community events');
  const eventIds = new Set();
  for (const evt of events) {
    assert.ok(evt.id && typeof evt.id === 'string', 'Event missing string id');
    assert.equal(eventIds.has(evt.id), false, `Duplicate event id: ${evt.id}`);
    eventIds.add(evt.id);
    assert.match(evt.date, /^\d{4}-\d{2}-\d{2}$/, `Invalid event date for ${evt.id}`);
    assert.ok(String(evt.title || '').trim().length > 0, `Empty title for ${evt.id}`);
    assert.ok(String(evt.description || '').trim().length > 0, `Empty description for ${evt.id}`);
    assert.ok(String(evt.createdAt || '').trim().length > 0, `Empty createdAt for ${evt.id}`);
  }

  // 2. Validate embeddedMeetingsSeed.ts
  const { EMBEDDED_RECOVERY_MEETINGS } = loadTsModuleCjs('src/data/embeddedMeetingsSeed.ts');
  assert.equal(Array.isArray(EMBEDDED_RECOVERY_MEETINGS), true);
  assert.equal(EMBEDDED_RECOVERY_MEETINGS.length, 51, 'Expected 51 embedded recovery meetings');
  const meetingIds = new Set();
  for (const m of EMBEDDED_RECOVERY_MEETINGS) {
    assert.ok(m.id && typeof m.id === 'string');
    assert.equal(meetingIds.has(m.id), false, `Duplicate meeting id: ${m.id}`);
    meetingIds.add(m.id);
    assert.ok(Number.isInteger(m.day) && m.day >= 0 && m.day <= 6, `Invalid day for ${m.id}`);
    assert.ok(String(m.time || '').trim().length > 0, `Missing time for ${m.id}`);
    assert.ok(String(m.fellowship || '').trim().length > 0, `Missing fellowship for ${m.id}`);
  }

  // 3. Validate src/types/event.ts
  const { getEventCategories } = loadTsModuleCjs('src/types/event.ts');
  assert.deepEqual(
    getEventCategories({
      id: 'e1',
      title: 'T1',
      date: '2026-11-27',
      description: 'D',
      createdAt: '2026-11-27T00:00:00Z',
    }),
    ['Community']
  );
  assert.deepEqual(
    getEventCategories({
      id: 'e2',
      title: 'T2',
      date: '2026-11-27',
      category: 'Recovery',
      description: 'D',
      createdAt: '2026-11-27T00:00:00Z',
    }),
    ['Recovery']
  );
  assert.deepEqual(
    getEventCategories({
      id: 'e3',
      title: 'T3',
      date: '2026-11-27',
      categories: ['Recovery', 'Health'],
      category: 'Community',
      description: 'D',
      createdAt: '2026-11-27T00:00:00Z',
    }),
    ['Recovery', 'Health']
  );

  // 4. Validate src/types/auth.ts
  const { isSuperUserEmail, createAuthUser } = loadTsModuleCjs('src/types/auth.ts');
  assert.equal(isSuperUserEmail('rfannin25@gmail.com'), true);
  assert.equal(isSuperUserEmail('other@example.com'), false);
  const unverifiedOwner = createAuthUser('rfannin25@gmail.com', 'Owner', undefined, true, {
    emailVerified: false,
    provider: 'firebase',
  });
  assert.equal(unverifiedOwner.isSuperUser, false);
  const verifiedOwner = createAuthUser('rfannin25@gmail.com', 'Owner', undefined, true, {
    emailVerified: true,
    provider: 'firebase',
  });
  assert.equal(verifiedOwner.isSuperUser, true);

  // 5. Validate pushRecoveryApi.ts offline fallback with mock localStorage
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      store.set(k, String(v));
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
  const { fetchMeetings } = loadTsModuleCjs('src/services/pushRecoveryApi.ts');
  const fallbackMeetings = await fetchMeetings();
  assert.equal(fallbackMeetings.length, 51, 'Offline fallback should return all 51 embedded meetings');

  // 6. Static check for zero legacy superuser password constant in src/ & netlify/
  const scanRoots = [path.join(REPO_ROOT, 'src'), path.join(REPO_ROOT, 'netlify')];
  const codeFiles = [];
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|mts|js|mjs|cjs)$/.test(entry.name)) codeFiles.push(full);
    }
  }
  scanRoots.forEach(walk);
  assert.ok(codeFiles.length > 0);
  const legacyConst = 'SUPER_USER_' + 'PASSWORD';
  for (const file of codeFiles) {
    const content = fs.readFileSync(file, 'utf-8');
    assert.equal(content.includes(legacyConst), false, `Found forbidden ${legacyConst} in ${file}`);
  }

  console.log('CCR verification checks passed (events=12, meetings=51, auth, offline fallback, zero legacy password).');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
