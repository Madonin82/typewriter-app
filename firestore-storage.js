// Firestore compat SDK. Keep the editor, IndexedDB manuscripts and exports in their
// existing shape. Only this boundary knows about page documents and JSON parts.
const CloudStore = (() => {
  const server = { source: 'server' };
  const maxBytes = 900 * 1024;
  const timestamp = () => firebase.firestore.FieldValue.serverTimestamp();
  const remove = () => firebase.firestore.FieldValue.delete();

  function checkVersion(data) {
    if (Number(data?.schemaVersion) > 2) throw new Error('Please reload to update');
  }

  function estimatePayloadByteSize(value) {
    return new Blob([typeof value === 'string' ? value : JSON.stringify(value)]).size;
  }

  // Stable across Firestore's map key ordering. Include every synced field (even
  // without a timestamp change), but don't keep another copy of the text in IDB.
  function hash(value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value, (_, v) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
      return Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]]));
    });
    let a = 0x811c9dc5, b = 0x9e3779b9;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      a = Math.imul(a ^ code, 16777619);
      b = Math.imul(b ^ code, 0x5bd1e995);
    }
    return [text.length, a >>> 0, b >>> 0].join('-');
  }

  function splitJSON(value, stamps = {}) {
    const text = JSON.stringify(value);
    const parts = [];
    let start = 0;
    while (start < text.length) {
      // Include the wrapper and escaping of JSON *inside* the part string.
      let end = Math.min(text.length, start + maxBytes);
      for (;;) {
        if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
        const part = { ...stamps, data: text.slice(start, end) };
        const size = estimatePayloadByteSize(part);
        if (size <= maxBytes) {
          parts.push(part);
          start = end;
          break;
        }
        end = start + Math.floor((end - start) * (maxBytes - 64) / size);
        if (end <= start) throw new Error('Part metadata too large');
      }
    }
    return { parts, partsHash: hash(text) };
  }

  function joinParts(docs, header) {
    const { partCount, partsHash } = header;
    if (!Number.isSafeInteger(partCount) || partCount < 1 || docs.length !== partCount) {
      throw new Error('Incomplete Firestore parts');
    }
    const text = docs.map((doc, i) => {
      const part = doc.data();
      if (doc.id !== String(i) || typeof part?.data !== 'string' ||
          (header.ownerUid && (part.ownerUid !== header.ownerUid || part.isGuest !== header.isGuest))) {
        throw new Error('Missing or invalid Firestore part ' + i);
      }
      return part.data;
    }).join('');
    if (partsHash && hash(text) !== partsHash) throw new Error('Firestore parts changed during read');
    return JSON.parse(text);
  }

  function encodePage(page) {
    if (estimatePayloadByteSize(page) <= maxBytes) return { body: page, parts: [] };
    const { chunks, ...fields } = page;
    const stamps = page.ownerUid ? { ownerUid: page.ownerUid, isGuest: page.isGuest } : {};
    const { parts, partsHash } = splitJSON(chunks, stamps);
    return { body: { ...fields, chunks: [], partCount: parts.length, partsHash }, parts };
  }

  async function readPage(doc, options = server) {
    if (!doc.exists) throw new Error('Page unavailable');
    const { partCount = 0, partsHash, ...page } = doc.data();
    if (partCount !== 0) {
      if (!Number.isSafeInteger(partCount) || partCount < 1) throw new Error('Invalid page part count');
      const parts = doc.ref.collection('parts');
      const docs = await Promise.all(Array.from({ length: partCount }, (_, i) => parts.doc(String(i)).get(options)));
      page.chunks = joinParts(docs, doc.data());
    }
    if (!Array.isArray(page.chunks)) throw new Error('Invalid page content');
    return page;
  }

  function words(page) {
    const text = page.chunks.map(c => typeof c === 'string' ? c : c.text).join('').trim();
    return text ? text.split(/\s+/).length : 0;
  }

  function metadata(book) {
    const { pages, ...fields } = book;
    return { ...fields, pageCount: pages.length, wordCount: pages.reduce((n, p) => n + words(p), 0) };
  }

  function byId(items) {
    const map = new Map(items.map(item => [item.id, item]));
    if (map.size !== items.length || [...map.keys()].some(id => !id || typeof id !== 'string' || id.includes('/'))) {
      throw new Error('Missing, duplicate or invalid document ID');
    }
    return map;
  }

  function baseline(book) {
    const pages = new Map();
    for (const [id, page] of byId(book.pages)) {
      const encoded = encodePage(page);
      const digest = hash(page);
      pages.set(id, {
        hash: digest, wireHash: encoded.parts.length ? hash(encoded.body) : digest, partCount: encoded.parts.length
      });
    }
    return { hash: hash(metadata(book)), pages };
  }

  function changed(book, base) {
    return !base || base.hash !== hash(metadata(book)) || base.pages.size !== book.pages.length ||
      book.pages.some(p => base.pages.get(p.id)?.hash !== hash(p));
  }

  // Compare raw timestamps before any local schema defaults. An offline change
  // wins over its unchanged base. Without a base, keep the newer of both copies.
  function latest(local, remote, baseHash) {
    if (!remote) return local;
    if (!local) return remote;
    if (baseHash && hash(local) === baseHash) return remote;
    if (baseHash && hash(remote) === baseHash) return local;
    const a = local.updatedAt || 0, b = remote.updatedAt || 0;
    // Older builds did not advance updatedAt on every commit. For a tie
    // preserve a cloud continuation of the same forward-only draft.
    if (!baseHash && a === b && local.chunks && remote.chunks) {
      const text = page => page.chunks.map(c => c.text).join('');
      const left = text(local), right = text(remote);
      if (right.length > left.length && right.startsWith(left)) return remote;
    }
    return a >= b ? local : remote;
  }

  function mergeBook(local, remote, base) {
    if (!local || !remote) return local || remote;
    const localPages = byId(local.pages);
    const remotePages = byId(remote.pages);
    const pages = [];
    for (const id of new Set([...localPages.keys(), ...remotePages.keys()])) {
      const a = localPages.get(id), b = remotePages.get(id);
      const old = base?.pages.get(id);
      // A missing local page with a known base is a pending deletion. A
      // remote deletion may remove only an unmodified local copy.
      if (old && (!a || (!b && hash(a) === old.hash))) continue;
      pages.push(latest(a, b, old?.hash));
    }
    const fields = latest(metadata(local), metadata(remote), base?.hash);
    const { pageCount, wordCount, ...book } = fields;
    pages.sort((a, b) => a.number - b.number);
    return { ...book, pages };
  }

  function mergeLibraries(...libraries) {
    const result = new Map();
    for (const library of libraries) {
      for (const [id, book] of byId(library)) result.set(id, mergeBook(book, result.get(id)));
    }
    return [...result.values()];
  }

  async function readBook(doc, strict = true) {
    const { pageCount, wordCount, ...fields } = doc.data();
    const snapshot = await doc.ref.collection('pages').orderBy('number').get(server);
    const pages = await Promise.all(snapshot.docs.map(d => readPage(d)));
    const book = { ...fields, pages };
    if (doc.id !== book.id || pages.some((p, i) => p.id !== snapshot.docs[i].id) ||
        (strict && (pageCount !== pages.length || wordCount !== metadata(book).wordCount))) {
      throw new Error('Incomplete cloud book. Sync will retry.');
    }
    return book;
  }

  // A group normally commits atomically (including parts and stale part
  // deletes). Bound both write count and request size, not just document size.
  function batches(groups) {
    const result = [];
    let batch = [], size = 0;
    const flush = () => {
      if (batch.length) result.push(batch);
      batch = [];
      size = 0;
    };
    const maxRequest = 6 * 1024 * 1024;
    for (const group of groups) {
      const sizes = group.map(op => (op.data ? estimatePayloadByteSize(op.data) : 0) + 512);
      if (batch.length + group.length > 450 || size + sizes.reduce((a, b) => a + b, 0) > maxRequest) flush();
      group.forEach((op, i) => {
        if (batch.length >= 450 || size + sizes[i] > maxRequest) flush();
        batch.push(op);
        size += sizes[i];
      });
    }
    flush();
    return result;
  }

  function apply(batch, ops) {
    for (const { ref, data, merge } of ops) {
      if (!data) batch.delete(ref);
      else if (merge) batch.set(ref, data, { merge: true });
      else batch.set(ref, data);
    }
  }

  async function commit(db, groups, check = () => {}, beforeSplit) {
    const requests = batches(groups);
    if (requests.length > 1 && beforeSplit) await beforeSplit();
    for (const ops of requests) {
      check();
      const batch = db.batch();
      apply(batch, ops);
      await batch.commit();
    }
  }

  // A second publisher can advance the index after preflight. Bind each
  // bounded batch to the exact Station snapshot that the editor checked.
  async function publish(db, snapshot, groups, removed, check) {
    for (const ops of batches(groups)) {
      await db.runTransaction(async tx => {
        const current = await tx.get(snapshot.ref);
        if (!snapshot.isEqual(current)) throw new Error('Station changed during publication. Retry the update.');
        // An interrupted push can also leave a newer body under the old index.
        for (const { ref, data } of ops) {
          if (data || ref.parent.id !== 'pages') continue;
          const page = await tx.get(ref);
          if (!page.exists || hash(page.data()) !== removed.get(ref.id)?.hash) {
            throw new Error('Station page changed. Check Safety Archive before updating.');
          }
        }
        check();
        apply(tx, ops);
      });
    }
  }

  function pageOps(ref, page, oldCount = 0) {
    const { body, parts } = page ? encodePage(page) : { body: null, parts: [] };
    const partRef = i => ref.collection('parts').doc(String(i));
    const ops = parts.map((data, i) => ({ ref: partRef(i), data }));
    for (let i = parts.length; i < oldCount; i++) ops.push({ ref: partRef(i) });
    ops.push({ ref, data: body });
    return ops;
  }

  function bookOps(ref, book, base) {
    const pages = byId(book.pages);
    const groups = [];
    for (const [id, page] of pages) {
      const old = base?.pages.get(id);
      if (old?.hash !== hash(page)) groups.push(pageOps(ref.collection('pages').doc(id), page, old?.partCount));
    }
    for (const [id, old] of base?.pages || []) {
      if (!pages.has(id)) groups.push(pageOps(ref.collection('pages').doc(id), null, old.partCount));
    }
    const data = metadata(book);
    if (groups.length || base?.hash !== hash(data)) groups.push([{ ref, data }]);
    return groups;
  }

  // Always enumerate what actually remains on the server. A retry may follow
  // an acknowledged prefix of the deletes, or even a lost final acknowledgement.
  async function deleteTree(db, ref, check) {
    const pages = ref.collection('pages');
    const snapshot = await pages.get(server);
    await commit(db, snapshot.docs.map(d => pageOps(d.ref, null, d.data().partCount)), check);
    const empty = async () => (await pages.limit(1).get(server)).empty;
    if (!await empty()) throw new Error('Concurrent page write during deletion');
    const parent = await ref.get(server);
    check();
    if (parent.exists) await ref.delete();
    if ((await ref.get(server)).exists || !await empty()) throw new Error('Deletion incomplete');
  }

  async function listBackups(user) {
    const snapshot = await user.collection('safety_backups').get(server);
    const time = d => d.data().clientTimestamp || d.data().createdAt?.toMillis?.() || 0;
    return snapshot.docs.sort((a, b) => time(b) - time(a));
  }

  async function backup(db, user, books, fields) {
    const ref = user.collection('safety_backups').doc();
    const { parts, partsHash } = splitJSON(books);
    const totals = books.map(metadata);
    const stats = {
      books: books.length,
      words: totals.reduce((sum, b) => sum + b.wordCount, 0),
      pages: totals.reduce((sum, b) => sum + b.pageCount, 0)
    };
    const groups = parts.map((data, i) => [{ ref: ref.collection('parts').doc(String(i)), data }]);
    await commit(db, groups);
    await ref.set({
      ...fields, stats, totalBooks: books.length, partCount: parts.length, partsHash,
      clientTimestamp: Date.now(), backupDate: new Date().toISOString(), createdAt: timestamp()
    });
    for (const old of (await listBackups(user)).slice(10)) {
      const docs = (await old.ref.collection('parts').get(server)).docs;
      await commit(db, [...docs.map(part => [{ ref: part.ref }]), [{ ref: old.ref }]]);
    }
    return ref.id;
  }

  async function restore(doc) {
    const data = doc.data();
    let books = data.books || (data.book && [data.book]);
    if ('partCount' in data) {
      const snapshot = await doc.ref.collection('parts').get(server);
      books = joinParts(snapshot.docs.sort((a, b) => Number(a.id) - Number(b.id)), data);
    }
    if (!Array.isArray(books) || !books.length || (data.totalBooks && data.totalBooks !== books.length)) {
      throw new Error('Backup is incomplete');
    }
    return { ...data, books };
  }

  // Concurrent migrations optimistically serialize each batch through a tiny,
  // temporary revision document. A losing client re-reads staged pages and
  // merges again. No lock or timeout can strand a crashed client's account.
  async function migrate(db, user, local, defaults, sanitize, check) {
    const marker = user.collection('sync').doc('migration');
    const books = user.collection('books');
    const retry = new Error('Migration advanced on another device');
    for (;;) {
      check();
      const revision = (await marker.get(server)).data()?.revision || 0;
      const root = (await user.get(server)).data();
      checkVersion(root);
      if (root?.schemaVersion === 2 || !Array.isArray(root?.books)) return root;
      const legacy = sanitize(root.books);
      const staged = await Promise.all((await books.get(server)).docs.map(doc => readBook(doc, false)));
      const merged = mergeLibraries(legacy, staged, local);
      const previous = byId(staged);
      let expected = revision;
      const write = ops => db.runTransaction(async tx => {
        const current = (await tx.get(marker)).data()?.revision || 0;
        const data = (await tx.get(user)).data();
        check();
        checkVersion(data);
        if (data?.schemaVersion === 2 || current !== expected ||
            !Array.isArray(data?.books) || hash(data.books) !== hash(root.books)) throw retry;
        if (ops) {
          apply(tx, ops);
          tx.set(marker, { revision: expected + 1 });
        } else {
          const metadata = {
            settings: data.settings ?? defaults.settings,
            activeBookId: data.activeBookId ?? defaults.activeBookId,
            currentPageId: data.currentPageId ?? defaults.currentPageId,
            stationReadPositions: data.stationReadPositions ?? defaults.stationReadPositions,
            lastWriteId: defaults.lastWriteId, schemaVersion: 2
          };
          tx.update(user, {
            ...metadata, books: remove(), previousCloudBooksBackup: remove(), lastSynced: timestamp()
          });
          tx.delete(marker);
          return metadata;
        }
      });
      try {
        const groups = merged.flatMap(book => {
          const prior = previous.get(book.id);
          const base = prior && baseline(prior);
          const ops = bookOps(books.doc(book.id), book, base);
          // Until the root is promoted all these docs are staging data.
          // Make even a partial, local-only book discoverable on retry.
          if (ops.length) ops.unshift(ops.pop());
          else ops.push([{ ref: books.doc(book.id), data: metadata(book) }]);
          return ops;
        });
        for (const ops of batches(groups)) {
          await write(ops);
          expected++;
        }
        const verified = await Promise.all((await books.get(server)).docs.map(doc => readBook(doc)));
        const actual = byId(verified);
        // readBook verifies stored page and word counts against the bodies.
        // Also compare each page, so equal-length text corruption cannot pass.
        if (actual.size !== merged.length || merged.some(book => {
          const found = actual.get(book.id);
          return !found || changed(book, baseline(found));
        })) throw new Error('Migration verification failed. Legacy library retained.');
        return await write(null);
      } catch (error) {
        // A listener-backed get() can still reflect the pre-transaction
        // snapshot while another device's commit is propagating.
        const latest = await db.runTransaction(async tx => (await tx.get(user)).data());
        if (latest?.schemaVersion === 2) return latest;
        if (error !== retry && ((await marker.get(server)).data()?.revision || 0) === expected) throw error;
      }
    }
  }

  return {
    migrate, server, timestamp, checkVersion, estimatePayloadByteSize, hash, readPage, words, metadata, byId,
    baseline, changed, mergeBook, readBook, commit, publish,
    pageOps, bookOps, deleteTree, listBackups, backup, restore
  };
})();
