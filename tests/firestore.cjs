// Run against a disposable local Firestore emulator. See tests/README.md.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing');
const { deleteField } = require('firebase/firestore');

const projectId = 'demo-typewriter';
const host = '127.0.0.1';
const port = 8787;
const adminId = 'vW2BVmvIxQap7mYBhzUU1l7P0VH3';
const firebaseDir = path.dirname(require.resolve('firebase/package.json'));
const token = (uid, guest = false) => ({
  sub: uid, email_verified: !guest, firebase: { sign_in_provider: guest ? 'anonymous' : 'password' }
});
const makePage = (id, number, text, updatedAt = 100) => ({
  id, number, chunks: [{ id: 'c', text, timestamp: '2026-12-01T12:30:00.000Z' }],
  createdAt: 1, updatedAt
});
const makeBook = (id, length, text = 'two words') => ({
  id, title: 'Test ' + id, createdAt: 1, updatedAt: 100,
  pages: Array.from({ length }, (_, i) => makePage('p' + i, i + 1, text))
});

let env, browser;
const errors = [];
const profile = (uid, guest = false) => env.authenticatedContext(uid, token(uid, guest)).firestore();
const seed = (uid, data) => env.withSecurityRulesDisabled(async context => {
  await context.firestore().doc('users/' + uid).set(data);
});
const user = (uid, guest = false) => ({
  uid, isAnonymous: guest, emailVerified: !guest,
  providerData: guest ? [] : [{ providerId: 'password' }]
});

async function device(uid, { guest = false, hash = '', books = null, signIn = true } = {}) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const network = page.network = [];
  page.pauses = [];
  page.on('pageerror', e => { console.error(e); errors.push(e.message); });
  page.on('console', msg => {
    if (msg.text().includes('[Firestore] Sync paused')) page.pauses.push(msg.text());
    if (msg.type() === 'error' || msg.text().includes('[Firestore]') || msg.text().includes('[Station]')) {
      console.log(uid, msg.text().slice(0, 300));
    }
  });
  page.on('request', req => {
    if (req.url().startsWith('http://' + host + ':' + port) && req.postData()) {
      network.push(decodeURIComponent(req.postData()));
    }
  });
  // Run the real app and browser SDK, stubbing only auth and the external CDNs.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === host && url.port === String(port) && /^\/(google\.firestore|v1)/.test(url.pathname)) return route.continue();
    const name = path.basename(url.pathname) || 'index.html';
    if (/^firebase-(app|firestore)-compat.js$/.test(name)) {
      return route.fulfill({ path: path.join(firebaseDir, name), contentType: 'application/javascript' });
    }
    if (name === 'app.js') {
      const options = uid ? { mockUserToken: token(uid, guest) } : {};
      const setup = `firebase.initializeApp({projectId: '${projectId}', apiKey: 'demo', appId: 'demo'});
        firebase.firestore().settings({ experimentalForceLongPolling: true });
        firebase.firestore().useEmulator('${host}', ${port}, ${JSON.stringify(options)});
        firebase.auth = () => ({onAuthStateChanged(cb) {window.login = cb}});\n`;
      return route.fulfill({ body: setup + fs.readFileSync(name), contentType: 'application/javascript' });
    }
    if (['index.html', 'style.css', 'firestore-storage.js', 'text-worker.js'].includes(name)) {
      return route.fulfill({ path: name });
    }
    return route.fulfill({ body: '', contentType: 'application/javascript' });
  });
  await page.goto('http://127.0.0.1:8787/' + hash);
  page.login = async () => page.evaluate(async ({ identity, books }) => {
    if (books) {
      await idbSet('user:' + identity.uid + ':typewriter_books', books);
      localStorage.setItem('user:' + identity.uid + ':typewriter_current_page_id', books[0].pages[0].id);
    }
    login(identity);
    await storageHydration;
  }, { identity: user(uid, guest), books });
  if (uid && signIn) await page.login();
  return page;
}

async function ready(page, count) {
  try {
    await page.waitForFunction(n => firestoreSession?.ready && state.books.length === n, count, { timeout: 30000 });
    await page.evaluate(() => firestoreSession.queue);
  } catch (e) {
    console.error(await page.evaluate(() => [state.books.length, syncStatusText, firestoreSession?.ready]));
    throw e;
  }
}

async function rules() {
  const owner = profile('owner'), other = profile('other'), admin = profile(adminId), guest = profile('guest', true);
  const userDoc = owner.doc('users/owner');
  const books = [makeBook('test', 2)];
  await assertFails(userDoc.set({ books }));
  await seed('owner', { books, previousCloudBooksBackup: books });
  await userDoc.set({ settings: {} }, { merge: true });
  await assertFails(userDoc.update({ books: [] }));
  await userDoc.update({ books: deleteField(), previousCloudBooksBackup: deleteField(), schemaVersion: 2 });
  await assertFails(userDoc.set({ books }, { merge: true }));
  await assertFails(userDoc.set({ previousCloudBooksBackup: books }, { merge: true }));
  await assertFails(guest.doc('users/guest/books/b').set({}));
  await assertFails(other.doc('users/owner/books/b').get());
  const unverified = env.authenticatedContext('unverified', { ...token('unverified'), email_verified: false });
  await assertFails(unverified.firestore().doc('users/unverified').get());
  const page = { ownerUid: 'owner', isGuest: false, number: 1, wordCount: 1, firstChunkAt: null, chunks: [{ text: 'test' }] };
  const doc = 'station/test/pages/one';
  await owner.doc(doc).set(page);
  await assertFails(other.doc(doc).set({ ...page, ownerUid: 'other' }));
  await assertFails(other.doc(doc).update({ chunks: [] }));
  await assertFails(other.doc(doc).delete());
  await assertFails(other.doc(doc + '2').set(page));
  await assertFails(admin.doc(doc).update({ ownerUid: adminId }));
  await admin.doc(doc).update({ chunks: [] });
  assert.equal((await admin.doc(doc).get()).data().ownerUid, 'owner');
  await admin.doc(doc).delete();
  await admin.doc(doc).set(page);
  await owner.doc(doc).delete();
  await guest.doc(doc).set({ ...page, ownerUid: 'guest', isGuest: true });
  await assertFails(guest.doc(doc).update({ isGuest: false }));
  await guest.doc(doc).delete();
  console.log('PASS rules, verified owner, guest, admin and legacy guard');
}

async function large() {
  const uid = 'large';
  const account = profile(uid).doc('users/' + uid);
  const books = [makeBook('journal', 463, 'word '.repeat(550)), makeBook('long', 1001),
    ...Array.from({ length: 20 }, (_, i) => makeBook('b' + i, 2))];
  const a = await device(uid, { books });
  await ready(a, 22);
  await a.waitForFunction(() => syncStatusText.includes('Firestore Synced'), null, { timeout: 45000 });
  const root = (await account.get()).data();
  assert.equal(root.schemaVersion, 2);
  assert(!('books' in root));
  const b = await device(uid);
  await ready(b, 22);
  const counts = await b.evaluate(() => state.books.map(b => [b.id, b.pages.length, getBookTotalWordCount(b)]));
  assert.deepEqual(counts.sort(), books.map(b => [b.id, b.pages.length, b.pages.length * (b.id === 'journal' ? 550 : 2)]).sort());
  console.log('PASS 22 books, 1,504 pages, two isolated Chromium profiles');
  await a.waitForFunction(() => !firestoreSession.backingUp);
  await b.evaluate(() => { activeTypewriterTimer = setTimeout(() => {}, 30000); });
  a.network.length = 0;
  await a.evaluate(async () => {
    const page = getActiveBook().pages[0];
    page.chunks[0].text += 'EDIT';
    page.updatedAt++;
    await executeFirestoreSync();
  });
  const writes = a.network.filter(r => r.includes('writes') && r.includes('documents/'));
  const paths = writes.flatMap(r => [...r.matchAll(/documents\/([^"]+)/g)].map(m => m[1]));
  assert.deepEqual(paths.sort(), ['users/large/books/journal', 'users/large/books/journal/pages/p0']);
  await b.waitForFunction(() => !firestoreSession.ready);
  assert(!await b.evaluate(() => getActiveBook().pages[0].chunks[0].text.endsWith('EDIT')));
  await b.evaluate(() => cancelTypewriterAnimation());
  await b.waitForFunction(() => getActiveBook().pages[0].chunks[0].text.endsWith('EDIT'));
  console.log('PASS single-page network writes and live cross-device read');
  await b.close();
  const backups = await account.collection('safety_backups').get();
  assert.equal(backups.size, 1);
  assert(backups.docs[0].data().partCount > 1);
  assert.equal(await a.evaluate(async () => {
    const doc = (await CloudStore.listBackups(firestoreSession.ref))[0];
    const restored = await CloudStore.restore(doc);
    return restored.books.reduce((n, b) => n + CloudStore.metadata(b).wordCount, 0);
  }), 463 * 550 + 1041 * 2);
  assert(await a.evaluate(() => pushStationSnapshot(getActiveBook(), { publish: true })));
  const published = profile(uid).doc('station/journal');
  const header = (await published.get()).data();
  assert.equal(header.pageIndex.length, 463);
  assert(!('pages' in header));
  assert.equal((await published.collection('pages').get()).size, 463);
  const reader = await device(null, { hash: '#/station/' });
  await reader.locator('.station-card-header').click();
  await reader.locator('.station-content-row').first().waitFor();
  assert.equal(await reader.locator('.station-content-row').count(), 463);
  assert(!reader.network.some(r => r.includes('"collectionId":"pages"') || r.includes('journal/pages/')));
  await reader.locator('.station-content-row').first().click();
  await reader.waitForFunction(() => document.querySelector('#station-page-1 .station-ink')?.textContent.includes('EDIT'));
  const ranges = reader.network.filter(r => r.includes('"collectionId":"pages"'));
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].match(/journal\/pages\/p/g).length, 20);
  assert.equal(await reader.locator('.station-page:not([data-loading])').count(), 20);
  await reader.evaluate(() => document.querySelector('#station-page-100').scrollIntoView());
  await reader.waitForFunction(() => document.querySelector('#station-page-100 .station-ink')?.textContent.includes('word'));
  assert(await a.evaluate(async () => {
    const book = getActiveBook();
    book.stationPublished = true;
    book.stationLive = true;
    return await pushStationSnapshot(book, { isLive: true }) &&
      await pushStationSnapshot(book, { updatedAt: null, liveDraft: 'Draft text' });
  }));
  await reader.waitForFunction(() => document.querySelector('.station-live-draft')?.textContent === 'Draft text');
  assert(await a.evaluate(() => {
    const book = getActiveBook();
    book.pages.pop();
    return pushStationSnapshot(book, { isLive: false });
  }));
  assert(!(await published.collection('pages').doc('p462').get()).exists);
  assert(await a.evaluate(() => deleteStationSnapshot(getActiveBook())));
  assert(!(await published.get()).exists);
  assert((await published.collection('pages').get()).empty);
  console.log('PASS large backup, 463-page publish, metadata-only network, 20-page reader ranges, live draft, replace and unpublish');
  await reader.close();

  await a.close();
}

async function migration() {
  const uid = 'legacy';
  const remote = [makeBook('legacy', 3), makeBook('other', 1)];
  delete remote[0].pages[0].updatedAt;
  delete remote[0].updatedAt;
  await seed(uid, { books: remote, previousCloudBooksBackup: remote, activeBookId: 'legacy', currentPageId: 'p0' });
  const root = profile(uid).doc('users/' + uid);
  const fresh = await device(uid);
  await ready(fresh, 2);
  assert.equal(await fresh.evaluate(() => state.books[0].pages.length), 3);
  assert('books' in (await root.get()).data());
  assert((await root.collection('books').get()).empty);
  await fresh.close();
  const local = makeBook('legacy', 2);
  local.title = 'Local';
  local.pages[0].chunks[0].text = 'newest local';
  local.pages[1].updatedAt = 1;
  local.pages[1].chunks[0].text = 'older local';
  local.pages.push(makePage('big', 4, '🐘月 '.repeat(145000)));
  const a = await device(uid, { books: [local] });
  await ready(a, 2);
  assert.deepEqual(await a.evaluate(() => [
    getActiveBook().title,
    ...getActiveBook().pages.map(p => p.chunks[0].text.slice(0, 12))
  ]), ['Local', 'newest local', 'two words', 'two words', '🐘月 '.repeat(3)]);
  const data = (await root.get()).data();
  assert.equal(data.schemaVersion, 2);
  assert(!('books' in data || 'previousCloudBooksBackup' in data));
  const book = root.collection('books').doc('legacy');
  assert.equal((await book.get()).data().wordCount, 145006);
  const big = book.collection('pages').doc('big');
  const partCount = (await big.get()).data().partCount;
  assert(partCount >= 2);
  assert.equal((await big.collection('parts').get()).size, partCount);
  await a.close();
  const b = await device(uid);
  await ready(b, 2);
  assert(await b.evaluate(() => getActiveBook().pages.at(-1).chunks[0].text === '🐘月 '.repeat(145000)));
  await b.evaluate(async () => {
    const p = getActiveBook().pages.at(-1);
    p.chunks[0].text = 'small';
    p.updatedAt++;
    await executeFirestoreSync();
  });
  assert(!(await big.get()).data().partCount);
  assert((await big.collection('parts').get()).empty);
  await b.close();
  const c = await device(uid);
  await ready(c, 2);
  assert.equal(await c.evaluate(() => getActiveBook().pages.at(-1).chunks[0].text), 'small');
  await c.close();
  console.log('PASS read-only default, legacy union and timestamps, word counts, Unicode overflow, shrink and reload');

  const same = [makeBook('race', 12), makeBook('second', 1)];
  await seed('race', { books: same });
  const pair = await Promise.all([0, 1].map(() => device('race', { books: same, signIn: false })));
  await Promise.all(pair.map(d => d.login()));
  for (const d of pair) {
    await ready(d, 2);
    assert.deepEqual(await d.evaluate(() => [state.books.reduce((n, b) => n + b.pages.length, 0),
      state.books.reduce((n, b) => n + getBookTotalWordCount(b), 0), syncStatusText.includes('paused')]), [13, 26, false]);
    assert.deepEqual(d.pauses, []);
    await d.close();
  }
  assert(!('books' in (await profile('race').doc('users/race').get()).data()));
  console.log('PASS concurrent migration, identical counts');

  await seed('fail', { books: same });
  const failed = await device('fail', { books: same, signIn: false });
  await failed.evaluate(() => {
    // Drop a page from the server response during the verification pass.
    const query = firebase.firestore.Query.prototype;
    const get = query.get;
    query.get = async function(...args) {
      const snapshot = await get.apply(this, args);
      if (snapshot.docs.some(d => d.id === 'p11')) {
        return { docs: snapshot.docs.slice(1) };
      }
      return snapshot;
    };
  });
  await failed.login();
  await failed.waitForFunction(() => syncStatusText.includes('paused'));
  const failRoot = profile('fail').doc('users/fail');
  assert('books' in (await failRoot.get()).data());
  await failed.close();
  const retry = await device('fail', { books: same });
  await ready(retry, 2);
  assert.equal((await failRoot.get()).data().schemaVersion, 2);
  await retry.close();
  console.log('PASS missing read-back page holds legacy field until successful retry');
}

async function deletion() {
  const uid = 'offline';
  const root = profile(uid).doc('users/offline');
  const books = [makeBook('kept', 5), makeBook('lost', 2), makeBook('many', 605)];
  const a = await device(uid, { books });
  await ready(a, 3);
  await a.waitForFunction(() => localStorage.getItem(getStorageKey('typewriter_last_cloud_backup_time')));
  await a.context().setOffline(true);
  await a.waitForFunction(() => !navigator.onLine);
  await a.evaluate(async () => {
    state.books = state.books.filter(b => b.id !== 'lost');
    const kept = state.books.find(b => b.id === 'kept');
    kept.pages.splice(2, 1);
    kept.pages.forEach((p, i) => { p.number = i + 1; });
    saveStorage();
    await flushIndexedDBSaveSync();
  });
  await a.reload();
  await a.evaluate(async identity => { login(identity); await storageHydration; }, user(uid));
  assert.deepEqual(await a.evaluate(() => state.books.map(b => b.pages.length)), [4, 605]);
  await a.context().setOffline(false);
  await ready(a, 2);
  await a.waitForFunction(() => firestoreSession.base.size === 2 && firestoreSession.base.get('kept').pages.size === 4);
  const b = await device(uid);
  await ready(b, 2);
  assert.deepEqual(await b.evaluate(() => state.books.find(b => b.id === 'kept').pages.map(p => [p.id, p.number])),
    [['p0', 1], ['p1', 2], ['p3', 3], ['p4', 4]]);
  await b.close();
  assert(!(await root.collection('books').doc('lost').get()).exists);
  assert((await root.collection('books/lost/pages').get()).empty);
  console.log('PASS offline page and book removal, reload, reconnect, second profile order');

  assert(await a.evaluate(() => pushStationSnapshot(state.books.find(b => b.id === 'many'), { publish: true })));
  const station = profile(uid).doc('station/many');
  const library = root.collection('books').doc('many');
  // Fail the second page-delete batch independently for both trees.
  await a.evaluate(async () => {
    const batch = db.batch.bind(db);
    const seen = new Map();
    db.batch = () => {
      const result = batch();
      const del = result.delete.bind(result);
      let tree;
      result.delete = ref => {
        if (ref.path.includes('/many/pages/')) tree = ref.path.split('/')[0];
        return del(ref);
      };
      const commit = result.commit.bind(result);
      result.commit = async () => {
        if (tree && seen.has(tree)) throw new Error('Injected delete interruption');
        if (tree) seen.set(tree, true);
        await commit();
      };
      return result;
    };
    await deleteStationSnapshot({ id: 'many', stationPublished: true });
    state.books = state.books.filter(b => b.id !== 'many');
    await executeFirestoreSync();
  });
  for (const ref of [library, station]) {
    assert((await ref.get()).exists);
    const count = (await ref.collection('pages').get()).size;
    assert(count > 0 && count < 605);
  }
  assert(await a.evaluate(async () => (await idbGet(getStorageKey('firestore_baseline'))).get('many').deleting));
  assert(await a.evaluate(async () => (await idbGet(stationDeleteKey(currentUser.uid))).includes('many')));
  assert(await a.evaluate(() => syncStatusText.includes('Injected delete interruption')));
  await a.reload();
  await a.evaluate(identity => login(identity), user(uid));
  await ready(a, 1);
  await a.waitForFunction(() => !stationDeletionPending('many') && !firestoreSession.base.has('many'));
  for (const ref of [library, station]) {
    assert(!(await ref.get()).exists);
    assert((await ref.collection('pages').get()).empty);
  }
  assert((await root.collection('safety_backups').where('reason', '==', 'Cloud Pre-Overwrite Safety Backup').get()).size >= 2);
  await a.close();
  console.log('PASS pages-first interruption, durable book and Station tombstones, retry and pre-delete backups');
}

async function backups() {
  const uid = 'backups';
  const root = profile(uid).doc('users/backups');
  const a = await device(uid, { books: [makeBook('initial', 1)] });
  await ready(a, 1);
  await a.waitForFunction(() => localStorage.getItem(getStorageKey('typewriter_last_cloud_backup_time')));
  const refs = root.collection('safety_backups');
  const initial = (await refs.get()).docs[0].ref;
  const report = await a.evaluate(async () => {
    const ref = firestoreSession.ref;
    const books = sanitizeBooksForCloudSync(state.books);
    const text = '🙂"朝\n'.repeat(120000);
    books[0].pages[0].chunks[0].text = text;
    const batch = db.batch.bind(db);
    let stopped = false;
    db.batch = () => {
      const result = batch();
      const commit = result.commit.bind(result);
      result.commit = async () => {
        await commit();
        throw new Error('Injected interruption after parts');
      };
      return result;
    };
    try { await writeCloudBackup(ref, books, 'auto_daily', 'interrupted'); }
    catch (e) { stopped = e.message.includes('Injected'); }
    db.batch = batch;
    const before = await CloudStore.listBackups(ref);
    const prior = await CloudStore.restore(before[0]);
    const id = await writeCloudBackup(ref, books, 'auto_daily', 'unicode');
    const doc = await ref.collection('safety_backups').doc(id).get();
    const parts = await doc.ref.collection('parts').get();
    const sizes = parts.docs.map(doc => CloudStore.estimatePayloadByteSize(doc.data()));
    const restored = await CloudStore.restore(doc);
    await parts.docs[0].ref.delete();
    let refused = false;
    try { await CloudStore.restore(doc); } catch (error) { refused = true; }
    return { stopped, manifests: before.length, prior: prior.books[0].id, sizes, refused,
      intact: restored.books[0].pages[0].chunks[0].text === text };
  });
  assert(report.sizes.length > 1 && report.sizes.every(n => n <= 900 * 1024));
  assert(report.stopped && report.refused && report.intact);
  assert.equal(report.prior, 'initial');
  assert.equal(report.manifests, 1);
  await a.evaluate(async () => {
    for (let i = 0; i < 10; i++) {
      await writeCloudBackup(firestoreSession.ref, state.books, 'full_reset', 'backup ' + i);
    }
  });
  assert.equal((await refs.get()).size, 10);
  assert(!(await initial.get()).exists);
  assert((await initial.collection('parts').get()).empty);
  const old = await refs.add({ type: 'full_reset', books: [makeBook('old', 2, 'recovered text')], clientTimestamp: Date.now() });
  await a.evaluate(async id => {
    const doc = await firestoreSession.ref.collection('safety_backups').doc(id).get();
    openBackupInspectModal(await CloudStore.restore(doc), 'Cloud Backup', true);
    executeBackupRestore();
    await firestoreSession.queue;
  }, old.id);
  assert.equal((await root.collection('books/old/pages').doc('p1').get()).data().chunks[0].text, 'recovered text');
  assert(!('books' in (await root.get()).data()));
  await a.close();
  console.log('PASS byte limits, backup interruption, exact parts, retention, inline restore through v2');
}

async function guards() {
  await seed('future', { schemaVersion: 3 });
  const future = await device('future', { books: [makeBook('old-client', 1)] });
  await future.waitForFunction(() => syncStatusText.includes('reload'));
  await future.evaluate(async () => {
    saveStorage();
    await executeFirestoreSync(true);
    renderAll();
  });
  assert((await profile('future').collection('users/future/books').get()).empty);
  assert(await future.evaluate(() => syncStatusText.includes('reload')));
  await future.close();

  const guest = await device('guest', { guest: true });
  assert(await guest.evaluate(async () => {
    createNewBook('guest-only');
    return !firestoreSession && await pushStationSnapshot(getActiveBook(), { publish: true });
  }));
  assert(!guest.network.some(r => r.includes('users/guest')));
  assert(await guest.evaluate(() => deleteStationSnapshot({ ...getActiveBook(), stationPublished: true })));
  await guest.close();

  const a = await device('error', { books: [makeBook('one', 2)] });
  await ready(a, 1);
  await a.waitForFunction(() => localStorage.getItem(getStorageKey('typewriter_last_cloud_backup_time')));
  const messages = await a.evaluate(async () => {
    const batch = db.batch.bind(db);
    let pending;
    db.batch = () => {
      const result = batch();
      result.commit = async () => {
        pending = DOM.syncStatus.textContent;
        throw new Error('Injected failed commit');
      };
      return result;
    };
    getActiveBook().pages[0].chunks[0].text = 'different';
    await executeFirestoreSync();
    renderAll();
    const failed = DOM.syncStatus.textContent;
    db.batch = batch;
    await executeFirestoreSync();
    const succeeded = DOM.syncStatus.textContent;
    state.settings.offlineMode = true;
    saveStorage();
    renderAll();
    return { pending, failed, succeeded, skipped: DOM.syncStatus.textContent };
  });
  assert.match(messages.pending, /Syncing/);
  assert.match(messages.failed, /Injected failed commit/);
  assert.match(messages.succeeded, /Firestore Synced/);
  assert.match(messages.skipped, /Offline/);
  await a.close();
  console.log('PASS guest library and Station, future schema, pending, failed, confirmed and skipped status');
}

async function recovery() {
  const uid = 'repair';
  const root = profile(uid).doc('users/repair');
  const a = await device(uid, { books: [makeBook('repair', 3)] });
  await ready(a, 1);
  await a.waitForFunction(() => localStorage.getItem(getStorageKey('typewriter_last_cloud_backup_time')));
  const changed = makeBook('repair', 510, 'revised page text');
  await a.evaluate(async incoming => {
    const batch = db.batch.bind(db);
    let attempts = 0;
    db.batch = () => {
      const result = batch();
      if (++attempts === 2) result.commit = () => Promise.reject(new Error('Injected partial save'));
      return result;
    };
    // Simulate termination after the first commit, before listeners can repair it.
    firestoreSession.stopPages();
    firestoreSession.stopBooks();
    getActiveBook().pages = incoming.pages;
    await executeFirestoreSync();
  }, changed);
  const ref = root.collection('books').doc('repair');
  assert.equal((await ref.get()).data().pageCount, 3);
  assert.equal((await ref.collection('pages').get()).size, 450);
  await a.reload();
  await a.evaluate(identity => login(identity), user(uid));
  await ready(a, 1);
  assert.equal(await a.evaluate(() => getActiveBook().pages.length), 510);
  await a.waitForFunction(() => firestoreSession.base.get('repair')?.pages.size === 510);
  await a.evaluate(() => firestoreSession.queue);
  assert.equal((await ref.get()).data().pageCount, 510);
  assert.equal((await ref.collection('pages').get()).size, 510);

  await a.evaluate(async () => {
    const book = getActiveBook();
    book.title = 'first note';
    book.pages = [{ id: 'p0', number: 1, chunks: [] }];
    await executeFirestoreSync();
  });
  assert.equal(await a.evaluate(() => getActiveBook().pages.length), 510);
  assert.equal((await ref.get()).data().pageCount, 510);
  await a.close();
  console.log('PASS interrupted multi-batch edit and same-ID blank local guard');
}

async function stationAdmin() {
  const account = profile('writer');
  const book = makeBook('curated', 2);
  book.pages[1].chunks[0].text = 'large '.repeat(175000);
  const owner = await device('writer', { books: [book] });
  await ready(owner, 1);
  await owner.waitForFunction(() => localStorage.getItem(getStorageKey('typewriter_last_cloud_backup_time')));
  assert(await owner.evaluate(() => pushStationSnapshot(getActiveBook(), { publish: true })));
  const parent = account.doc('station/curated');
  const page = parent.collection('pages').doc('p1');
  const part = page.collection('parts').doc('0');
  assert.equal((await part.get()).data().ownerUid, 'writer');
  await assertFails(profile('intruder').doc(part.path).delete());
  assert(await owner.evaluate(async () => {
    const data = (await db.doc('station/curated').get()).data();
    const pages = await readStationRange('curated', data, 0);
    return pages[1].chunks[0].text === getActiveBook().pages[1].chunks[0].text;
  }));
  const admin = await device(adminId, { books: [makeBook('curated', 3, 'admin revision')] });
  await ready(admin, 1);
  await admin.waitForFunction(() => localStorage.getItem(getStorageKey('typewriter_last_cloud_backup_time')));
  assert(await admin.evaluate(() => pushStationSnapshot(getActiveBook(), { publish: true })));
  assert.equal((await parent.get()).data().ownerUid, 'writer');
  const docs = (await parent.collection('pages').get()).docs;
  assert.equal(docs.length, 3);
  for (const doc of docs) {
    assert.equal(doc.data().ownerUid, 'writer');
    assert.equal(doc.data().isGuest, false);
    assert.equal(doc.data().chunks[0].text, 'admin revision');
  }
  assert((await page.collection('parts').get()).empty);
  await admin.evaluate(() => { location.hash = '#/admin'; });
  await admin.getByText(/3 pages · updated/).first().waitFor();
  assert(await admin.evaluate(() => deleteStationSnapshot({ id: 'curated', stationPublished: true })));
  assert(!(await parent.get()).exists);
  assert((await parent.collection('pages').get()).empty);
  await admin.close();
  await owner.close();
  console.log('PASS Station overflow, admin listing, edit, new page, original stamps, shrink and delete');
}

async function stationPagehide() {
  const uid = 'publisher';
  const writer = await device(uid, { books: [makeBook('air', 3), makeBook('quiet', 2)] });
  await ready(writer, 2);
  await writer.waitForFunction(() => localStorage.getItem(getStorageKey('typewriter_last_cloud_backup_time')));
  const stations = profile(uid).collection('station');
  const snapshot = async id => {
    const ref = stations.doc(id);
    const doc = await ref.get();
    assert(doc.exists, id + ' must stay published');
    const pages = await ref.collection('pages').get();
    return { header: doc.data(), pages: pages.docs.map(d => [d.id, d.data()]) };
  };
  const goLive = () => writer.evaluate(async () => {
    DOM.draftInput.value = 'unfinished draft';
    toggleStationLive();
    return stationJobs.get('air');
  });
  await writer.evaluate(async () => {
    for (const id of ['quiet', 'air']) {
      state.activeBookId = id;
      await publishActiveBook();
      closeStationShareConfirmation();
    }
    await executeFirestoreSync();
  });
  assert(await goLive());
  const quiet = await snapshot('quiet');
  const live = await snapshot('air');
  assert.equal(quiet.header.isLive, false);
  assert.equal(live.header.isLive, true);
  assert.equal(live.header.liveDraft, 'unfinished draft');
  assert.equal(live.pages.length, 3);

  const hide = () => writer.evaluate(async () => {
    // Pending live timers must not put text back after the close update.
    scheduleStationDraftPush();
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    await Promise.all([...stationJobs.values()]);
    const key = stationDeleteKey(currentUser.uid);
    return {
      published: state.books.every(book => book.stationPublished && !book.stationLive),
      deletes: [...SafeStorage.getJSON(key, []), ...await idbGet(key, [])]
    };
  });
  const checkOffAir = async before => {
    const after = await snapshot('air');
    assert(after.header.lastWrite.toMillis() > before.header.lastWrite.toMillis());
    assert.deepEqual(after, {
      ...before, header: { ...before.header, isLive: false, liveDraft: '', lastWrite: after.header.lastWrite }
    });
    assert.deepEqual(await snapshot('quiet'), quiet);
  };
  writer.network.length = 0;
  assert.deepEqual(await hide(), { published: true, deletes: [] });
  const writes = writer.network.filter(request => request.includes('"writes"'));
  const paths = writes.flatMap(request => [...request.matchAll(/documents\/(station\/[^"]+)/g)].map(match => match[1]));
  assert.deepEqual(paths, ['station/air']);
  await checkOffAir(live);
  await writer.reload();
  await writer.evaluate(identity => login(identity), user(uid));
  await ready(writer, 2);
  await writer.evaluate(() => reconcileStationPublishState());
  await checkOffAir(live);

  // A real tab can disappear before the metadata update reaches Firestore.
  assert(await goLive());
  const again = await snapshot('air');
  assert(again.header.isLive);
  await writer.context().setOffline(true);
  await writer.waitForFunction(() => !navigator.onLine);
  assert.deepEqual(await hide(), { published: true, deletes: [] });
  await writer.reload();
  await writer.evaluate(async identity => { login(identity); await storageHydration; }, user(uid));
  await writer.context().setOffline(false);
  await ready(writer, 2);
  await writer.waitForFunction(() => !localStorage.getItem(stationStopKey(currentUser.uid)));
  await writer.evaluate(() => reconcileStationPublishState());
  assert(await writer.evaluate(() => state.books.every(book => book.stationPublished && !book.stationLive)));
  await checkOffAir(again);

  // Deleting private copies is not an explicit Station unpublish either.
  writer.on('dialog', dialog => dialog.accept());
  await writer.evaluate(async () => {
    state.activeBookId = 'air';
    deleteCurrentBook();
    await DOM.btnClearAll.onclick();
    await Promise.all([...stationJobs.values()]);
  });
  assert(await writer.evaluate(() => !state.books.some(book => ['air', 'quiet'].includes(book.id))));
  await checkOffAir(again);
  await writer.close();
  console.log('PASS pagehide, reload and offline reconnect leave both publications intact and only end the live stream');
}

async function stationEmpty() {
  const uid = 'empty-writer';
  const writer = await device(uid);
  await ready(writer, 0);
  const ref = profile(uid).doc('station/empty');
  assert(await writer.evaluate(async book => {
    state.books = [book];
    state.activeBookId = book.id;
    state.currentPageId = null;
    await publishActiveBook();
    return Boolean(getActiveBook().stationPublished);
  }, makeBook('empty', 0)));
  const header = (await ref.get()).data();
  assert.equal(header.pageCount, 0);
  assert.equal(header.wordCount, 0);
  assert.deepEqual(header.pageIndex, []);
  assert((await ref.collection('pages').get()).empty);
  const reader = await device(null, { hash: '#/station/empty' });
  await reader.locator('.station-manuscript').waitFor({ state: 'attached' });
  assert.equal(await reader.locator('.station-header h1').textContent(), 'Test empty');
  assert.equal(await reader.locator('.station-page, .station-off-air').count(), 0);
  assert(!reader.network.some(r => r.includes('"collectionId":"pages"') || r.includes('empty/pages/')));
  await writer.evaluate(() => executeFirestoreSync());
  await writer.reload();
  await writer.evaluate(identity => login(identity), user(uid));
  await ready(writer, 1);
  await writer.evaluate(() => reconcileStationPublishState());
  assert.equal(await writer.evaluate(() => getActiveBook().pages.length), 0);
  writer.once('dialog', dialog => dialog.accept());
  await writer.evaluate(() => unpublishActiveBook());
  await reader.locator('.station-off-air').waitFor();
  assert(!(await ref.get()).exists);
  assert((await ref.collection('pages').get()).empty);
  await reader.close();
  await writer.close();
  console.log('PASS zero-page publish, empty reader, reload and explicit unpublish');
}

async function idbRecovery() {
  const uid = 'reopen';
  const writer = await device(uid, { books: [makeBook('local', 1)] });
  await ready(writer, 1);
  await writer.waitForFunction(() => localStorage.getItem(getStorageKey('typewriter_last_cloud_backup_time')));
  // Explicit close() does not dispatch a close event. Each caller must handle a
  // cached handle that starts throwing between acquisition and transaction().
  const result = await writer.evaluate(async () => {
    const books = getStorageKey('typewriter_books');
    const close = async () => (await getIndexedDBInstance()).close();
    const page = getActiveBook().pages[0];
    page.chunks[0].text = 'saved after close';
    page.updatedAt++;
    await close();
    const saved = await flushIndexedDBSaveSync();
    await close();
    const local = await idbGet(books);
    await idbSet('temporary', true);
    await close();
    const removed = await idbRemove('temporary');
    const gone = await idbGet('temporary', 'missing');
    await close();
    await executeFirestoreSync();
    const status = syncStatusText;
    const base = await idbGet(getStorageKey('firestore_baseline'));
    const disk = await idbGet(books);
    return {
      saved, local: local?.[0].pages[0].chunks[0].text, removed, gone, status,
      checkpoint: !!disk && !CloudStore.changed(sanitizeBooksForCloudSync(disk)[0], base?.get('local'))
    };
  });
  assert.deepEqual(result, {
    saved: true, local: 'saved after close', removed: true, gone: 'missing',
    status: '☁️ Firestore Synced', checkpoint: true
  });
  const remote = await profile(uid).doc('users/reopen/books/local/pages/p0').get();
  assert.equal(remote.data().chunks[0].text, 'saved after close');
  assert.deepEqual(writer.pauses, []);

  assert(await writer.evaluate(async () => {
    const old = await getIndexedDBInstance();
    old.close();
    old.dispatchEvent(new Event('close'));
    const fresh = await getIndexedDBInstance();
    old.dispatchEvent(new Event('close'));
    if (fresh === old || await getIndexedDBInstance() !== fresh) return false;
    // A second client upgrades the database. The app must release its handle.
    await new Promise((resolve, reject) => {
      const req = indexedDB.open(fresh.name, fresh.version + 1);
      req.onblocked = () => reject(new Error('upgrade blocked by stale connection'));
      req.onerror = () => reject(req.error);
      req.onsuccess = () => { req.result.close(); resolve(); };
    });
    return (await getIndexedDBInstance()).version === fresh.version + 1 &&
      (await idbGet(getStorageKey('typewriter_books')))[0].pages[0].chunks[0].text === 'saved after close';
  }));
  assert.deepEqual(await writer.evaluate(async () => {
    const original = IDBDatabase.prototype.transaction;
    let attempts = 0;
    IDBDatabase.prototype.transaction = function (...args) {
      if (this.name !== IDB_DATABASE_NAME) return original.apply(this, args);
      attempts++;
      throw new DOMException('injected closed connection', 'InvalidStateError');
    };
    try {
      return [await idbSet('fail', 1), attempts];
    } finally {
      IDBDatabase.prototype.transaction = original;
    }
  }), [false, 2]);
  assert(await writer.evaluate(() => idbSet('next', true)));
  await writer.close();
  console.log('PASS closed IndexedDB handles, atomic checkpoint and sync without reload, version change and retry limit');
}

async function behindEditor(inline) {
  const id = inline ? 'legacy-stream' : 'indexed-stream';
  const uid = 'author-' + id;
  const account = profile(uid);
  const publication = account.doc('station/' + id);
  const privateBook = account.doc('users/' + uid + '/books/' + id);
  const journal = makeBook(id, 463, 'two words ');
  journal.pages[461].chunks[0].text = 'penultimate entry';
  journal.pages[462].chunks[0].text = 'newest entry';
  const local = { ...journal, pages: journal.pages.slice(0, 461) };
  await seed(uid, { books: [local], activeBookId: id });
  const owner = { ownerUid: uid, isGuest: false };
  const header = {
    ...owner, title: journal.title, stationName: '', isLive: false, liveDraft: '',
    updatedAt: new Date(), lastWrite: new Date(), lastUpdateAddedPages: 2
  };
  const pages = journal.pages.map(({ number, chunks }) => ({
    number, chunks: chunks.map(({ text, timestamp }) => ({ text, timestamp }))
  }));
  // Repetition on the last shared page is intentional.
  pages[460].chunks.push({ ...pages[460].chunks[0], timestamp: '2026-12-02T00:00:00Z' });
  if (inline) {
    await env.withSecurityRulesDisabled(context =>
      context.firestore().doc(publication.path).set({ ...header, pages }));
  } else {
    const pageIndex = pages.map(({ number, chunks }, i) => ({
      pageId: journal.pages[i].id, number, wordCount: chunks.length * 2, firstChunkAt: chunks[0].timestamp
    }));
    const batch = account.batch();
    pageIndex.forEach(({ pageId, ...fields }, i) => {
      batch.set(publication.collection('pages').doc(pageId), { ...owner, ...fields, chunks: pages[i].chunks });
    });
    batch.set(publication, { ...header, pageIndex, pageCount: 463, wordCount: 928 });
    await batch.commit();
  }
  local.pages[0].description = 'private note';
  local.pages[0].chunks.push({ id: 'mine', text: ' private revision', timestamp: 199 });
  local.pages[0].updatedAt++;
  const writer = await device(uid, { books: [local] });
  await ready(writer, 1);
  await writer.waitForFunction(() => getActiveBook().stationPublished);
  assert.equal((await privateBook.get()).data().pageCount, 461);
  const exportBook = async () => {
    const download = writer.waitForEvent('download');
    await writer.evaluate(() => exportManuscript('json'));
    return JSON.parse(fs.readFileSync(await (await download).path(), 'utf8')).book;
  };
  assert.equal((await exportBook()).pages.length, 461);
  assert.equal(await writer.evaluate(() => getBookTotalWordCount(getActiveBook())), 924);
  const before = (await publication.get()).data();
  const bodies = async () => (await publication.collection('pages').get()).docs.map(d => [d.id, d.data()]);
  const original = await bodies();
  writer.network.length = 0;
  const pushed = await writer.evaluate(() => pushStationSnapshot(getActiveBook(), { isLive: false }));
  const after = (await publication.get()).data();
  assert.equal((after.pages || after.pageIndex).length, 463, 'a stale push truncated Station');
  assert.equal(pushed, false);
  assert.match(await writer.evaluate(() => stationWriteErrorMessage()), /Safety Archive.*merge/i);
  assert.equal(await writer.evaluate(() => pushStationSnapshot(getActiveBook(), { publish: true })), false);
  assert.equal(await writer.evaluate(() => {
    toggleStationLive();
    return stationJobs.get(getActiveBook().id);
  }), false);
  assert(!await writer.evaluate(() => getActiveBook().stationLive));
  assert.deepEqual((await publication.get()).data(), before);
  assert.deepEqual(await bodies(), original);

  // Use the actual archive button and in-app merge dialog, then download
  // the export.
  await writer.evaluate(() => openSafetyArchiveModal());
  await writer.locator('.btn-restore-station').click();
  await writer.locator('[data-testid="dialog-merge"]').click();
  await writer.waitForFunction(() => getActiveBook().pages.length === 463 && syncStatusText.includes('Firestore Synced'));
  const restored = await exportBook();
  assert.equal(restored.pages.length, 463);
  assert.equal(restored.pages[0].description, 'private note');
  assert.equal(restored.pages[0].chunks[1].text, ' private revision');
  assert.equal(restored.pages[460].chunks.length, 2);
  assert.deepEqual(restored.pages.slice(-2).map(p => p.chunks[0].text), ['penultimate entry', 'newest entry']);
  if (!inline) assert.deepEqual(restored.pages.slice(-2).map(p => p.id), ['p461', 'p462']);
  assert.equal((await privateBook.get()).data().pageCount, 463);
  assert.equal((await privateBook.get()).data().wordCount, 930);
  assert.equal(await writer.evaluate(() => getBookTotalWordCount(getActiveBook())), 930);
  assert.equal((await privateBook.collection('pages').get()).size, 463);
  assert(!writer.network.some(r => r.includes('"writes"') && r.includes('documents/station/')));
  await writer.reload();
  await writer.evaluate(identity => login(identity), user(uid));
  await ready(writer, 1);
  await writer.waitForFunction(() => getActiveBook().stationPublished);
  assert.equal(await writer.evaluate(() => getActiveBook().pages.at(-1).chunks[0].text), 'newest entry');
  assert(await writer.evaluate(() => pushStationSnapshot(getActiveBook(), { isLive: false })));
  assert.equal((await publication.get()).data().pageCount, 463);
  assert.equal((await publication.collection('pages').get()).size, 463);
  await writer.close();
  console.log('PASS', id, '461-page migration and export, protected 463-page Station, merge, export, reload and safe update');
}

async function stationLegacyRecovery() { await behindEditor(true); }
async function stationPageRecovery() { await behindEditor(false); }

async function localAhead() {
  const uid = 'durable-writer';
  const journal = makeBook('durable-journal', 463);
  await seed(uid, { books: [{ ...journal, pages: journal.pages.slice(0, 461) }] });
  const writer = await device(uid, { books: [journal] });
  await ready(writer, 1);
  await writer.waitForFunction(() => localStorage.getItem(getStorageKey('typewriter_last_cloud_backup_time')));
  const account = profile(uid);
  const privateBook = account.doc('users/' + uid + '/books/' + journal.id);
  assert.equal((await privateBook.get()).data().pageCount, 463);
  assert.equal((await privateBook.collection('pages').get()).size, 463);
  // A Station write can beat private sync even in the same tab. A rollback
  // of that page cannot be treated as an intentional private deletion.
  const result = await writer.evaluate(async page => {
    const book = getActiveBook();
    book.pages.at(-1).chunks.push({ id: 'extra', text: ' only on Station', timestamp: 205 });
    book.pages.push(page);
    const published = await pushStationSnapshot(book, { publish: true });
    book.stationPublished = true;
    book.pages.pop();
    const stale = await pushStationSnapshot(book, { isLive: false });
    // This time the missing page ID has a private checkpoint, but its newest
    // committed text has only reached Station.
    book.pages.pop();
    book.pages.push(page);
    const staleVersion = await pushStationSnapshot(book, { isLive: false });
    return [published, stale, staleVersion];
  }, makePage('pending', 464, 'only on air'));
  assert.deepEqual(result, [true, false, false]);
  const station = account.doc('station/' + journal.id);
  assert.equal((await station.get()).data().pageCount, 464);
  assert.equal((await station.collection('pages').doc('p462').get()).data().chunks[1].text, ' only on Station');
  assert.equal((await station.collection('pages').doc('pending').get()).data().chunks[0].text, 'only on air');
  await writer.close();
  console.log('PASS 463 local vs 461 legacy migration, same-session protection of an unconfirmed Station-only page');
}

async function stationRace() {
  const uid = 'concurrent-writer';
  const journal = makeBook('race-book', 2);
  const writer = await device(uid, { books: [journal] });
  await ready(writer, 1);
  await writer.waitForFunction(() => localStorage.getItem(getStorageKey('typewriter_last_cloud_backup_time')));
  await writer.evaluate(() => publishActiveBook());
  const other = profile(uid);
  const publication = other.doc('station/race-book');
  const first = (await publication.get()).data();
  const pages = publication.collection('pages');
  // A second device commits just after the first device checks its cached
  // publication, before its local page removal reaches the server.
  await writer.exposeFunction('advanceStation', async () => {
    const entry = { number: 3, wordCount: 2, firstChunkAt: null };
    const batch = other.batch();
    batch.set(pages.doc('p2'), { ...entry, ownerUid: uid, isGuest: false,
      chunks: [{ text: 'later page', timestamp: null }] });
    batch.update(publication, {
      pageIndex: [...first.pageIndex, { pageId: 'p2', ...entry }], wordCount: 6, pageCount: 3, updatedAt: new Date()
    });
    await batch.commit();
  });
  assert.equal(await writer.evaluate(async () => {
    const run = db.runTransaction.bind(db);
    db.runTransaction = async callback => {
      db.runTransaction = run;
      await window.advanceStation();
      return run(callback);
    };
    const book = getActiveBook();
    book.pages.pop();
    return pushStationSnapshot(book, { isLive: false });
  }), false);
  const advanced = (await publication.get()).data();
  assert.equal(advanced.pageCount, 3);
  assert((await pages.doc('p1').get()).exists);
  assert.equal((await pages.doc('p2').get()).data().chunks[0].text, 'later page');
  // Neither equal counts with different IDs nor identical IDs with stale text
  // make a replacement safe.
  for (const id of ['different-id', 'p2']) {
    assert.equal(await writer.evaluate(async pages => {
      const book = getActiveBook();
      book.pages = pages;
      return pushStationSnapshot(book, { isLive: false });
    }, [...journal.pages, makePage(id, 3, 'older page')]), false);
  }
  assert.deepEqual((await publication.get()).data(), advanced);
  assert.equal((await pages.doc('p2').get()).data().chunks[0].text, 'later page');
  await writer.close();
  console.log('PASS concurrent Station revision, equal counts with different IDs, same ID with newer text');
}

async function dialogs() {
  const uid = 'dialogs-writer';
  const writer = await device(uid, { books: [makeBook('main', 1)] });
  await ready(writer, 1);
  const dlg = writer.locator('[data-testid="inapp-dialog"]');
  const input = writer.locator('[data-testid="dialog-input"]');
  const message = writer.locator('[data-testid="dialog-message"]');
  const titles = () => writer.evaluate(() => state.books.map(b => b.title));
  const openNewBook = () => writer.evaluate(() => document.getElementById('btn-new-book').click());

  // The titled createNewBook path creates its book with no dialog at all.
  await writer.evaluate(() => createNewBook('first note', false, false));
  assert.equal(await writer.evaluate(() => state.books.length), 2);
  assert.equal(await dlg.isVisible(), false);
  assert((await titles()).includes('first note'));

  // Cancel creates nothing, and the input carries the Book N default.
  await openNewBook();
  await dlg.waitFor({ state: 'visible' });
  assert.equal(await message.textContent(), 'Enter a name for your new book slot:');
  assert.equal(await input.inputValue(), 'Book 3');
  await writer.locator('[data-testid="dialog-cancel"]').click();
  await dlg.waitFor({ state: 'hidden' });
  assert.equal(await writer.evaluate(() => state.books.length), 2);

  // Escape also cancels, and does not leak to the app's ESC menu toggle.
  await openNewBook();
  await dlg.waitFor({ state: 'visible' });
  await writer.keyboard.press('Escape');
  await dlg.waitFor({ state: 'hidden' });
  assert.equal(await writer.evaluate(() => state.books.length), 2);
  assert.equal(await writer.evaluate(() => overlayOpen), false);

  // A second dialog request while one is open resolves as Cancel and does
  // not replace or stack over the open dialog.
  await openNewBook();
  await dlg.waitFor({ state: 'visible' });
  assert.equal(await writer.evaluate(() => showInAppConfirm('Second dialog')), false);
  assert.equal(await message.textContent(), 'Enter a name for your new book slot:');
  await writer.locator('[data-testid="dialog-cancel"]').click();
  await dlg.waitFor({ state: 'hidden' });
  assert.equal(await writer.evaluate(() => state.books.length), 2);

  // Confirming a whitespace-only name creates nothing.
  await openNewBook();
  await dlg.waitFor({ state: 'visible' });
  await input.fill('   ');
  await writer.locator('[data-testid="dialog-confirm"]').click();
  await dlg.waitFor({ state: 'hidden' });
  assert.equal(await writer.evaluate(() => state.books.length), 2);

  // Confirm creates the book under the trimmed name.
  await openNewBook();
  await dlg.waitFor({ state: 'visible' });
  await input.fill('  Dialog Book  ');
  await writer.locator('[data-testid="dialog-confirm"]').click();
  await dlg.waitFor({ state: 'hidden' });
  assert((await titles()).includes('Dialog Book'));

  // Enter in the input confirms too.
  await openNewBook();
  await dlg.waitFor({ state: 'visible' });
  await input.fill('Enter Book');
  await input.press('Enter');
  await dlg.waitFor({ state: 'hidden' });
  assert((await titles()).includes('Enter Book'));
  console.log('PASS dialogs create-book: titled path without dialog, cancel, escape, single instance, empty name, confirm and Enter');

  // Publish the seeded book, then give it one unpushed commit.
  await writer.evaluate(async () => {
    state.activeBookId = 'main';
    state.currentPageId = getActiveBook().pages[0].id;
    await publishActiveBook();
    closeStationShareConfirmation();
  });
  assert(await writer.evaluate(() => getActiveBook().stationPublished));
  const stationRef = profile(uid).doc('station/main');
  const lastUpdate = await writer.evaluate(() => getActiveBook().lastStationUpdate);
  await writer.evaluate(() => {
    const book = getActiveBook();
    book.pages[0].chunks.push({ id: 'late', text: 'fresh words', timestamp: new Date(Date.now() + 60000).toISOString() });
    book.pages[0].updatedAt++;
  });
  assert.equal(await writer.evaluate(() => getUnpushedCommitCount(getActiveBook())), 1);
  const openUpdate = () => writer.evaluate(() => document.getElementById('btn-update-station').click());

  // Cancel pushes nothing: the Station copy and lastStationUpdate stay put.
  const stationBefore = (await stationRef.get()).data();
  await openUpdate();
  await dlg.waitFor({ state: 'visible' });
  assert.equal(await message.textContent(), 'Push 1 new commit to the public Station?');
  await writer.locator('[data-testid="dialog-cancel"]').click();
  await dlg.waitFor({ state: 'hidden' });
  assert.equal(await writer.evaluate(() => getActiveBook().lastStationUpdate), lastUpdate);
  assert.deepEqual((await stationRef.get()).data(), stationBefore);

  // Confirm pushes the new commit to the Station.
  await openUpdate();
  await dlg.waitFor({ state: 'visible' });
  await writer.locator('[data-testid="dialog-confirm"]').click();
  await dlg.waitFor({ state: 'hidden' });
  await writer.waitForFunction(prev => getActiveBook().lastStationUpdate > prev, lastUpdate);
  const pushedPage = await stationRef.collection('pages').doc('p0').get();
  assert(pushedPage.data().chunks.some(c => c.text === 'fresh words'));
  console.log('PASS dialogs update-station: cancel pushes nothing, confirm pushes the commit');

  // Restore over the existing local book: cancel, merge, replace, and
  // Enter (which must merge, never replace).
  const localChunks = () => writer.evaluate(() => {
    const book = state.books.find(b => b.id === 'main');
    return book.pages.map(p => p.chunks.map(c => c.text));
  });
  const stationData = pages => ({ title: 'Test main', stationName: '', isLive: false, pages });
  const restore = data => writer.evaluate(d => { window.pendingRestore = restoreBookFromStation('main', d); }, data);
  const v1 = stationData([
    { pageId: 'p0', number: 1, chunks: [
      { text: 'two words', timestamp: '2026-12-01T12:30:00.000Z' },
      { text: 'merged extra', timestamp: '2026-12-03T12:30:00.000Z' }
    ] },
    { pageId: 'p1', number: 2, chunks: [{ text: 'second page text', timestamp: '2026-12-03T12:30:00.000Z' }] }
  ]);

  // Cancel changes nothing.
  const localBefore = await localChunks();
  assert.deepEqual(localBefore, [['two words', 'fresh words']]);
  await restore(v1);
  await dlg.waitFor({ state: 'visible' });
  assert.match(await message.textContent(), /A book with title "Test main" already exists locally\./);
  await writer.locator('[data-testid="dialog-cancel"]').click();
  await dlg.waitFor({ state: 'hidden' });
  await writer.evaluate(() => window.pendingRestore);
  assert.deepEqual(await localChunks(), localBefore);

  // Merge appends the missing chunk and page, keeps local-only text, and
  // does not push anything to the Station.
  const stationBeforeMerge = (await stationRef.get()).data();
  await restore(v1);
  await dlg.waitFor({ state: 'visible' });
  await writer.locator('[data-testid="dialog-merge"]').click();
  await dlg.waitFor({ state: 'hidden' });
  await writer.evaluate(() => window.pendingRestore);
  assert.deepEqual(await localChunks(), [['two words', 'fresh words', 'merged extra'], ['second page text']]);
  assert.deepEqual((await stationRef.get()).data(), stationBeforeMerge);

  // Replace overwrites the local book with the Station copy.
  await restore(stationData([
    { pageId: 'p0', number: 1, chunks: [{ text: 'replacement text', timestamp: '2026-12-04T12:30:00.000Z' }] }
  ]));
  await dlg.waitFor({ state: 'visible' });
  await writer.locator('[data-testid="dialog-replace"]').click();
  await dlg.waitFor({ state: 'hidden' });
  await writer.evaluate(() => window.pendingRestore);
  assert.deepEqual(await localChunks(), [['replacement text']]);

  // Enter merges, never replaces: Merge is the focused button, and the
  // Station copy omits the local-only chunk, so a replace would drop it.
  await restore(stationData([
    { pageId: 'p0', number: 1, chunks: [{ text: 'enter merged', timestamp: '2026-12-05T12:30:00.000Z' }] }
  ]));
  await dlg.waitFor({ state: 'visible' });
  assert.equal(await writer.evaluate(() => document.activeElement?.dataset.testid), 'dialog-merge');
  await writer.keyboard.press('Enter');
  await dlg.waitFor({ state: 'hidden' });
  await writer.evaluate(() => window.pendingRestore);
  assert.deepEqual(await localChunks(), [['replacement text', 'enter merged']]);
  await writer.close();
  console.log('PASS dialogs restore: cancel changes nothing, merge appends without pushing, replace overwrites, Enter merges');
}

async function main() {
  env = await initializeTestEnvironment({
    projectId, firestore: { host, port, rules: fs.readFileSync('firestore.rules', 'utf8') }
  });
  await env.clearFirestore();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
  const tests = [
    rules, large, migration, deletion, backups, guards, recovery, stationAdmin,
    stationPagehide, stationEmpty, idbRecovery, stationLegacyRecovery, stationPageRecovery,
    localAhead, stationRace, dialogs
  ];
  for (const test of tests) {
    if (process.argv.length === 2 || process.argv.includes(test.name)) await test();
  }
  assert.deepEqual(errors, []);
}

main().catch(e => { console.error(e); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  await env?.cleanup();
});
