// Node implementation of the subset of the wx API used by miniprogram/services.
import fs from 'node:fs';
import http from 'node:http';
import { dirname } from 'node:path';

function toArrayBuffer(buf) {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function toBuffer(data, encoding) {
  if (typeof data === 'string') return Buffer.from(data, encoding || 'utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

export function createWxMock({ userDataPath, storage = new Map(), onRequest } = {}) {
  const fsm = {
    accessSync(p) {
      fs.accessSync(p);
    },
    mkdirSync(p, recursive) {
      fs.mkdirSync(p, { recursive: !!recursive });
    },
    statSync(p) {
      const s = fs.statSync(p);
      return { size: s.size, isFile: () => s.isFile(), isDirectory: () => s.isDirectory() };
    },
    readFileSync(p, encoding, position, length) {
      if (encoding) return fs.readFileSync(p, encoding);
      if (position === undefined) return toArrayBuffer(fs.readFileSync(p));
      const fd = fs.openSync(p, 'r');
      try {
        const buf = Buffer.alloc(length);
        const n = fs.readSync(fd, buf, 0, length, position);
        return toArrayBuffer(buf.subarray(0, n));
      } finally {
        fs.closeSync(fd);
      }
    },
    writeFileSync(p, data, encoding) {
      fs.writeFileSync(p, toBuffer(data, encoding));
    },
    appendFileSync(p, data, encoding) {
      fs.appendFileSync(p, toBuffer(data, encoding));
    },
    renameSync(a, b) {
      fs.renameSync(a, b);
    },
    unlinkSync(p) {
      fs.unlinkSync(p);
    },
  };

  function httpGet(url, headers, onResponse, onError) {
    const req = http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => onResponse(res, Buffer.concat(chunks)));
      res.on('error', onError);
    });
    req.on('error', onError);
    return req;
  }

  const wx = {
    env: { USER_DATA_PATH: userDataPath },
    getFileSystemManager: () => fsm,
    getStorageSync: (k) => (storage.has(k) ? JSON.parse(storage.get(k)) : ''),
    setStorageSync: (k, v) => storage.set(k, JSON.stringify(v)),
    request(opts) {
      if (onRequest) onRequest(opts);
      let aborted = false;
      const req = httpGet(
        opts.url,
        opts.header || {},
        (res, body) => {
          if (aborted) return;
          const data = opts.responseType === 'arraybuffer' ? toArrayBuffer(body) : body.toString('utf8');
          opts.success && opts.success({ statusCode: res.statusCode, data, header: res.headers });
        },
        (err) => !aborted && opts.fail && opts.fail({ errMsg: `request:fail ${err.message}` })
      );
      return {
        abort() {
          aborted = true;
          req.destroy();
          opts.fail && opts.fail({ errMsg: 'request:fail abort' });
        },
      };
    },
    downloadFile(opts) {
      if (onRequest) onRequest(opts);
      let progressCb = null;
      let aborted = false;
      const req = httpGet(
        opts.url,
        opts.header || {},
        (res, body) => {
          if (aborted) return;
          fs.mkdirSync(dirname(opts.filePath), { recursive: true });
          fs.writeFileSync(opts.filePath, body);
          progressCb && progressCb({ progress: 100, totalBytesWritten: body.length });
          opts.success && opts.success({ statusCode: res.statusCode, filePath: opts.filePath });
        },
        (err) => !aborted && opts.fail && opts.fail({ errMsg: `downloadFile:fail ${err.message}` })
      );
      return {
        onProgressUpdate(cb) {
          progressCb = cb;
        },
        abort() {
          aborted = true;
          req.destroy();
          opts.fail && opts.fail({ errMsg: 'downloadFile:fail abort' });
        },
      };
    },
  };
  return wx;
}
