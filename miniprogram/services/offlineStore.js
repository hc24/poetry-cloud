// Offline packs, single-poet cache and random-access reads.
// Contract: docs/contracts.md sections 7, 8, 10.1, type OfflineStore.

const C = require('../shared/constants');
const F = require('../shared/formats');
const { createSha256 } = require('../shared/sha256');
const loader = require('../data/loader');

const QUOTA_BYTES = 200 * 1024 * 1024;
const QUOTA_RESERVE = 8 * 1024 * 1024;
const HASH_SLICE = 1 << 20;

function offlineError(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

/**
 * @param {object} deps
 * @param {any} deps.wx
 * @param {{POETRY_BASE_URL:string, DATA_VERSION:number, SMALL_PACK_MAX_BYTES:number, RANGE_CHUNK_BYTES:number, SINGLE_CACHE_LIMIT_BYTES:number}} deps.config
 * @param {() => (import('../types/contracts').StarsData|null)} deps.getStars - null until loaded
 * @param {() => Promise<import('../types/contracts').StarsData>} [deps.loadStars]
 * @param {() => Promise<Uint8Array>} deps.getSelectedPack
 * @param {{ decompress(b: Uint8Array): Uint8Array }} deps.fzstd
 * @returns {import('../types/contracts').OfflineStore & { getCatalogs(): Promise<any[]>, releaseCatalogs(): void, hasServer(): boolean,
 *   packForDynasty(d:number): string, packEntries(): import('../types/contracts').PackEntry[], isReady(id: string): boolean }}
 */
function createOfflineStore(deps) {
  const { wx, config, fzstd } = deps;
  const fs = wx.getFileSystemManager();
  const dataVersion = config.DATA_VERSION;
  const root = `${wx.env.USER_DATA_PATH}/syu/v${dataVersion}`;
  const baseUrl = config.POETRY_BASE_URL ? F.dataBaseUrl(config.POETRY_BASE_URL, dataVersion) : '';
  const stateKey = C.STORAGE_KEYS.offlineState(dataVersion);
  const singlesKey = C.STORAGE_KEYS.singlesIndex(dataVersion);
  const SELECTED = C.PACK_IDS.FAMOUS_SELECTED;

  let manifest = null;
  let initialized = null;
  /** @type {{ packs: Record<string, { status: 'ready' | 'partial', bytes: number }> }} */
  let persisted = { packs: {} };
  let singles = {};
  const live = {};
  const listeners = { statechange: [], dynastymask: [] };
  const readers = new Map();
  let catalogs = null;
  const queue = [];
  let active = null;
  let lastMask = -1;

  /* ---------------- file helpers ---------------- */

  function exists(path) {
    try {
      fs.accessSync(path);
      return true;
    } catch (e) {
      return false;
    }
  }
  function sizeOf(path) {
    try {
      return fs.statSync(path).size;
    } catch (e) {
      return -1;
    }
  }
  function mkdirp(dir) {
    if (!exists(dir)) {
      try {
        fs.mkdirSync(dir, true);
      } catch (e) {
        if (!exists(dir)) throw e;
      }
    }
  }
  function dirOf(path) {
    return path.slice(0, path.lastIndexOf('/'));
  }
  function unlink(path) {
    try {
      fs.unlinkSync(path);
    } catch (e) {
      /* already gone */
    }
  }
  function readRange(path, position, length) {
    return new Uint8Array(fs.readFileSync(path, undefined, position, length));
  }
  function localPath(rel) {
    return `${root}/${rel}`;
  }

  /* ---------------- network helpers ---------------- */

  function request(opts) {
    let task = null;
    const promise = new Promise((resolve, reject) => {
      task = wx.request(
        Object.assign({}, opts, {
          success: resolve,
          fail: (e) => reject(offlineError('NETWORK', (e && e.errMsg) || 'request failed')),
        })
      );
    });
    return { promise, abort: () => task && task.abort && task.abort() };
  }

  function downloadFile(url, filePath, onProgress) {
    let task = null;
    const promise = new Promise((resolve, reject) => {
      task = wx.downloadFile({
        url,
        filePath,
        timeout: 120000,
        success: resolve,
        fail: (e) => reject(offlineError('NETWORK', (e && e.errMsg) || 'download failed')),
      });
      if (task && task.onProgressUpdate) task.onProgressUpdate(onProgress);
    });
    return { promise, abort: () => task && task.abort && task.abort() };
  }

  /* ---------------- state ---------------- */

  function save() {
    wx.setStorageSync(stateKey, persisted);
  }
  function saveSingles() {
    wx.setStorageSync(singlesKey, singles);
  }
  function emit(event, payload) {
    listeners[event].slice().forEach((cb) => cb(payload));
  }

  function packEntries() {
    if (manifest) return manifest.packs;
    return [{ id: SELECTED, kind: C.PACK_KIND.SELECTED, name: '名家精选', path: 'packs/famous-selected.bin', bytes: 0, sha256: '', poets: 0, poems: 0, complete: false, hasCatalog: true }];
  }
  function entryOf(id) {
    return packEntries().find((p) => p.id === id) || null;
  }

  /** @returns {import('../types/contracts').PackState} */
  function stateOf(entry) {
    if (entry.id === SELECTED) return { id: entry.id, status: 'ready', bytesDone: entry.bytes, bytesTotal: entry.bytes, builtin: true };
    const l = live[entry.id];
    if (l) return { id: entry.id, status: l.status, bytesDone: l.bytesDone, bytesTotal: entry.bytes, builtin: false, error: l.error };
    const p = persisted.packs[entry.id];
    if (p && p.status === 'ready') return { id: entry.id, status: 'ready', bytesDone: entry.bytes, bytesTotal: entry.bytes, builtin: false };
    if (p && p.status === 'partial') return { id: entry.id, status: 'paused', bytesDone: p.bytes, bytesTotal: entry.bytes, builtin: false };
    return { id: entry.id, status: 'none', bytesDone: 0, bytesTotal: entry.bytes, builtin: false };
  }

  function notify(id) {
    const entry = entryOf(id);
    if (entry) emit('statechange', stateOf(entry));
    const mask = readyDynastyMask();
    if (mask !== lastMask) {
      lastMask = mask;
      emit('dynastymask', { mask });
    }
  }

  function isReady(id) {
    return id === SELECTED || (persisted.packs[id] && persisted.packs[id].status === 'ready');
  }

  function readyDynastyMask() {
    let mask = 0;
    for (const d of C.DYNASTIES) if (isReady(C.PACK_IDS.dynasty(d.slug))) mask |= 1 << d.code;
    return mask;
  }

  /* ---------------- init and manifest ---------------- */

  function init() {
    if (!initialized) {
      initialized = (async () => {
        mkdirp(root);
        persisted = Object.assign({ packs: {} }, wx.getStorageSync(stateKey) || {});
        singles = wx.getStorageSync(singlesKey) || {};
        const cached = localPath('manifest.json');
        if (exists(cached)) {
          try {
            const m = JSON.parse(fs.readFileSync(cached, 'utf8'));
            if (m.dataVersion === dataVersion) manifest = m;
          } catch (e) {
            unlink(cached);
          }
        }
        for (const [id, p] of Object.entries(persisted.packs)) {
          const entry = manifest && entryOf(id);
          const finalPath = entry ? localPath(entry.path) : '';
          if (p.status === 'ready' && (!entry || sizeOf(finalPath) !== entry.bytes)) delete persisted.packs[id];
          if (p.status === 'partial') {
            const part = entry ? sizeOf(finalPath + '.part') : -1;
            if (part < 0) delete persisted.packs[id];
            else p.bytes = part;
          }
        }
        save();
        lastMask = readyDynastyMask();
        if (baseUrl) getManifest({ refresh: true }).catch(() => {});
      })();
    }
    return initialized;
  }

  async function getManifest(opts = {}) {
    if (!baseUrl) throw offlineError('NO_SERVER', '未配置诗库服务器');
    if (manifest && !opts.refresh) return manifest;
    const { promise } = request({ url: baseUrl + 'manifest.json', method: 'GET', responseType: 'text', dataType: 'text', timeout: 15000 });
    let res;
    try {
      res = await promise;
    } catch (err) {
      if (manifest) return manifest;
      throw err;
    }
    if (res.statusCode !== 200) {
      if (manifest) return manifest;
      throw offlineError('HTTP', `manifest HTTP ${res.statusCode}`);
    }
    const m = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    if (m.dataVersion !== dataVersion) throw offlineError('VERSION', `服务器数据版本 v${m.dataVersion} 与小程序 v${dataVersion} 不一致`);
    manifest = m;
    mkdirp(root);
    fs.writeFileSync(localPath('manifest.json'), JSON.stringify(m), 'utf8');
    packEntries().forEach((e) => notify(e.id));
    return m;
  }

  /* ---------------- downloads ---------------- */

  async function usedBytes() {
    let total = 0;
    for (const entry of packEntries()) {
      if (entry.id === SELECTED) continue;
      const s = stateOf(entry);
      if (s.status === 'ready') total += entry.bytes;
      else total += s.bytesDone;
    }
    for (const v of Object.values(singles)) total += v.b;
    return total;
  }

  async function verifyFile(path, expected) {
    const size = sizeOf(path);
    const h = createSha256();
    for (let o = 0; o < size; o += HASH_SLICE) {
      h.update(readRange(path, o, Math.min(HASH_SLICE, size - o)));
      if (o % (8 * HASH_SLICE) === 0) await new Promise((r) => setTimeout(r, 0));
    }
    return h.hex() === expected;
  }

  async function runDownload(entry, job) {
    const url = baseUrl + entry.path;
    const finalPath = localPath(entry.path);
    const part = finalPath + '.part';
    mkdirp(dirOf(finalPath));
    const l = (live[entry.id] = { status: 'downloading', bytesDone: Math.max(0, sizeOf(part)), error: undefined });
    notify(entry.id);

    if (entry.bytes < config.SMALL_PACK_MAX_BYTES) {
      unlink(part);
      const dl = downloadFile(url, part, (p) => {
        l.bytesDone = Math.round(((p && p.progress) || 0) * entry.bytes / 100);
        notify(entry.id);
      });
      job.abort = dl.abort;
      const res = await dl.promise;
      if (job.paused) return;
      if (res.statusCode !== 200) throw offlineError('HTTP', `HTTP ${res.statusCode}`);
    } else {
      let offset = Math.max(0, sizeOf(part));
      if (offset > entry.bytes) {
        unlink(part);
        offset = 0;
      }
      while (offset < entry.bytes) {
        if (job.paused) return;
        const end = Math.min(entry.bytes, offset + config.RANGE_CHUNK_BYTES) - 1;
        const r = request({ url, method: 'GET', header: { Range: `bytes=${offset}-${end}` }, responseType: 'arraybuffer', timeout: 60000 });
        job.abort = r.abort;
        const res = await r.promise;
        if (job.paused) return;
        const data = res.data;
        if (res.statusCode === 206) {
          if (offset === 0) fs.writeFileSync(part, data);
          else fs.appendFileSync(part, data);
          offset += data.byteLength;
        } else if (res.statusCode === 200 && data.byteLength === entry.bytes) {
          fs.writeFileSync(part, data);
          offset = data.byteLength;
        } else {
          throw offlineError('HTTP', `HTTP ${res.statusCode}`);
        }
        persisted.packs[entry.id] = { status: 'partial', bytes: offset };
        save();
        l.bytesDone = offset;
        notify(entry.id);
      }
    }

    l.status = 'verifying';
    l.bytesDone = entry.bytes;
    notify(entry.id);
    if (sizeOf(part) !== entry.bytes || !(await verifyFile(part, entry.sha256))) {
      unlink(part);
      delete persisted.packs[entry.id];
      save();
      throw offlineError('CHECKSUM', '校验失败，已删除，请重新下载');
    }
    loader.decodePackHeader(readRange(part, 0, F.PACK_HEADER_BYTES));
    unlink(finalPath);
    fs.renameSync(part, finalPath);
    persisted.packs[entry.id] = { status: 'ready', bytes: entry.bytes };
    save();
    readers.delete(entry.id);
    catalogs = null;
  }

  function pump() {
    if (active || queue.length === 0) return;
    const job = queue.shift();
    active = job;
    const entry = entryOf(job.id);
    runDownload(entry, job)
      .then(
        () => {
          delete live[job.id];
          if (job.paused) {
            const done = sizeOf(localPath(entry.path) + '.part');
            if (done > 0) persisted.packs[job.id] = { status: 'partial', bytes: done };
            save();
          }
          active = null;
          notify(job.id);
          job.resolve();
        },
        (err) => {
          if (job.paused) {
            delete live[job.id];
            active = null;
            notify(job.id);
            job.resolve();
            return;
          }
          live[job.id] = { status: 'error', bytesDone: 0, error: { code: err.code || 'NETWORK', message: err.message } };
          active = null;
          notify(job.id);
          job.reject(err);
        }
      )
      .then(pump);
  }

  async function download(packId) {
    await init();
    const entry = entryOf(packId);
    if (!entry) throw offlineError('CORRUPT', `unknown pack ${packId}`);
    if (packId === SELECTED || isReady(packId)) return;
    if (!baseUrl) throw offlineError('NO_SERVER', '未配置诗库服务器');
    if (active && active.id === packId) return active.promise;
    const queued = queue.find((j) => j.id === packId);
    if (queued) return queued.promise;
    const s = stateOf(entry);
    const remaining = entry.bytes - (s.status === 'paused' ? s.bytesDone : 0);
    if ((await usedBytes()) + remaining > QUOTA_BYTES - QUOTA_RESERVE) throw offlineError('QUOTA', '本地空间不足（上限 200MB）');
    const job = { id: packId, paused: false, abort: null };
    job.promise = new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
    });
    queue.push(job);
    live[packId] = { status: 'queued', bytesDone: s.bytesDone, error: undefined };
    notify(packId);
    pump();
    return job.promise;
  }

  function pause(packId) {
    const qi = queue.findIndex((j) => j.id === packId);
    if (qi >= 0) {
      const [job] = queue.splice(qi, 1);
      delete live[packId];
      job.resolve();
      notify(packId);
      return;
    }
    if (active && active.id === packId) {
      active.paused = true;
      if (active.abort) active.abort();
      live[packId] = { status: 'paused', bytesDone: (live[packId] && live[packId].bytesDone) || 0, error: undefined };
      notify(packId);
    }
  }

  async function remove(packId) {
    await init();
    pause(packId);
    const entry = entryOf(packId);
    if (!entry || packId === SELECTED) return;
    unlink(localPath(entry.path));
    unlink(localPath(entry.path) + '.part');
    delete persisted.packs[packId];
    delete live[packId];
    save();
    readers.delete(packId);
    catalogs = null;
    notify(packId);
  }

  /* ---------------- reading ---------------- */

  async function openReader(packId) {
    if (readers.has(packId)) return readers.get(packId);
    let readAt;
    if (packId === SELECTED) {
      const bytes = await deps.getSelectedPack();
      readAt = (o, n) => bytes.subarray(o, o + n);
    } else {
      const path = localPath(entryOf(packId).path);
      readAt = (o, n) => readRange(path, o, n);
    }
    const header = loader.decodePackHeader(readAt(0, F.PACK_HEADER_BYTES));
    const head = loader.decodePackHead(readAt(0, header.headBytes));
    const reader = { head, readAt };
    readers.set(packId, reader);
    return reader;
  }

  async function readFrame(packId, poetIdHash) {
    const reader = await openReader(packId);
    const e = reader.head.find(poetIdHash);
    if (!e) return null;
    return loader.decodePoetFrame(fzstd.decompress(reader.readAt(e.frameOffset, e.frameBytes)));
  }

  function packForDynasty(d) {
    return C.PACK_IDS.dynasty(C.DYNASTIES[d].slug);
  }

  function touchSingle(poetId, bytes, dynasty) {
    singles[poetId] = { b: bytes, t: Date.now(), d: dynasty };
    let total = 0;
    for (const v of Object.values(singles)) total += v.b;
    if (total > config.SINGLE_CACHE_LIMIT_BYTES) {
      const order = Object.entries(singles).sort((a, b) => a[1].t - b[1].t);
      for (const [id, v] of order) {
        if (total <= config.SINGLE_CACHE_LIMIT_BYTES * 0.8 || id === poetId) break;
        unlink(localPath(F.singlePoetPath(v.d, id)));
        total -= v.b;
        delete singles[id];
      }
    }
    saveSingles();
  }

  function validSingle(frame, poetId, poemCount) {
    return frame && frame.id === poetId && frame.complete && frame.poems.length === poemCount;
  }

  /** @returns {Promise<import('../types/contracts').PoetPoemsResult>} */
  async function getPoetPoems(poetIndex, opts = {}) {
    await init();
    const stars = deps.getStars() || (deps.loadStars ? await deps.loadStars() : null);
    if (!stars) throw new Error('stars not loaded');
    const hash = stars.poetIdHash[poetIndex];
    const poetId = stars.poetIdAt(poetIndex);
    const dynasty = stars.dynasty[poetIndex];
    const famous = (stars.flags[poetIndex] & C.POET_FLAG.FAMOUS) !== 0;

    for (const id of [packForDynasty(dynasty), famous ? C.PACK_IDS.FAMOUS_FULL : null]) {
      if (id && isReady(id)) {
        const frame = await readFrame(id, hash).catch(() => null);
        if (frame) return { source: 'pack', complete: true, poems: frame.poems };
      }
    }

    const rel = F.singlePoetPath(dynasty, poetId);
    const cachedPath = localPath(rel);
    if (exists(cachedPath)) {
      try {
        const frame = loader.decodePoetFrame(fzstd.decompress(new Uint8Array(fs.readFileSync(cachedPath))));
        if (validSingle(frame, poetId, stars.poemCounts[poetIndex])) {
          touchSingle(poetId, sizeOf(cachedPath), dynasty);
          return { source: 'single', complete: true, poems: frame.poems };
        }
      } catch (e) {
        /* fall through and refetch */
      }
      unlink(cachedPath);
      delete singles[poetId];
    }

    let networkError = null;
    if (opts.allowNetwork !== false && baseUrl) {
      try {
        const res = await request({ url: baseUrl + rel, method: 'GET', responseType: 'arraybuffer', timeout: 20000 }).promise;
        if (res.statusCode !== 200) throw offlineError('HTTP', `HTTP ${res.statusCode}`);
        const bytes = new Uint8Array(res.data);
        const frame = loader.decodePoetFrame(fzstd.decompress(bytes));
        if (!validSingle(frame, poetId, stars.poemCounts[poetIndex])) throw offlineError('CORRUPT', '诗人文件校验失败');
        mkdirp(dirOf(cachedPath));
        fs.writeFileSync(cachedPath, res.data);
        touchSingle(poetId, bytes.length, dynasty);
        return { source: 'single', complete: true, poems: frame.poems };
      } catch (err) {
        networkError = err;
      }
    }

    if (stars.flags[poetIndex] & C.POET_FLAG.IN_SELECTED) {
      const frame = await readFrame(SELECTED, hash).catch(() => null);
      if (frame) return { source: 'selected', complete: false, poems: frame.poems };
    }
    if (networkError) throw networkError;
    throw offlineError(baseUrl ? 'NETWORK' : 'NO_SERVER', baseUrl ? '需要联网获取诗作' : '未配置诗库服务器');
  }

  /* ---------------- catalogs for search ---------------- */

  async function getCatalogs() {
    await init();
    if (catalogs) return catalogs;
    const out = [];
    for (const entry of packEntries()) {
      if (!isReady(entry.id)) continue;
      const reader = await openReader(entry.id);
      const h = reader.head;
      if (!h.hasCatalog) continue;
      const catalog = loader.decodeCatalog(fzstd.decompress(reader.readAt(h.catalogOffset, h.catalogBytes)));
      out.push({ packId: entry.id, kind: entry.kind, dynasty: entry.dynasty, complete: entry.complete, catalog });
    }
    catalogs = out;
    return out;
  }

  function releaseCatalogs() {
    catalogs = null;
  }

  return {
    init,
    getManifest,
    listPacks: () => packEntries().map(stateOf),
    download,
    pause,
    remove,
    readyDynastyMask,
    getPoetPoems,
    async storageUsage() {
      await init();
      return { usedBytes: await usedBytes(), quotaBytes: QUOTA_BYTES };
    },
    on(event, cb) {
      listeners[event].push(cb);
      return () => {
        const i = listeners[event].indexOf(cb);
        if (i >= 0) listeners[event].splice(i, 1);
      };
    },
    getCatalogs,
    releaseCatalogs,
    hasServer: () => !!baseUrl,
    packForDynasty,
    packEntries,
    isReady,
  };
}

let instance = null;

function getOfflineStore() {
  if (!instance) {
    const data = require('../data/index');
    instance = createOfflineStore({
      wx,
      config: require('../config'),
      getStars: data.getStars,
      loadStars: data.loadStars,
      getSelectedPack: data.getSelectedPack,
      fzstd: require('../vendor/fzstd'),
    });
    instance.init();
  }
  return instance;
}

module.exports = { getOfflineStore, createOfflineStore, offlineError };
