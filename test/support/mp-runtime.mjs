// Minimal mini program runtime shim for smoke-testing page/component logic in Node:
// Page/Component registration, setData with path keys, observers, triggerEvent, EventChannel.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function setPath(target, path, value) {
  const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.');
  let o = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (o[k] === undefined || o[k] === null) o[k] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    o = o[k];
  }
  o[parts[parts.length - 1]] = value;
}

export function installRuntime(wx) {
  const registry = { page: null, component: null };
  globalThis.wx = wx;
  globalThis.Page = (opts) => (registry.page = opts);
  globalThis.Component = (opts) => (registry.component = opts);
  globalThis.App = () => {};
  globalThis.getApp = () => ({});

  function makeInstance(opts, extra = {}) {
    const inst = Object.create(null);
    const methods = opts.methods || {};
    for (const [k, v] of Object.entries(opts)) if (typeof v === 'function') inst[k] = v;
    for (const [k, v] of Object.entries(methods)) inst[k] = v;
    inst.data = JSON.parse(JSON.stringify(opts.data || {}));
    inst.properties = {};
    for (const [k, def] of Object.entries(opts.properties || {})) {
      inst.properties[k] = def.value;
      inst.data[k] = def.value;
    }
    inst.events = [];
    // Layout queries: tests put the rect they want measured in inst.measureRect (null = not measurable).
    inst.measureRect = null;
    inst.createSelectorQuery = () => ({ select: () => ({ boundingClientRect: (cb) => ({ exec: () => cb(inst.measureRect) }) }) });
    inst.setData = function (patch, cb) {
      for (const [k, v] of Object.entries(patch)) setPath(this.data, k, JSON.parse(JSON.stringify(v === undefined ? null : v)));
      const obs = opts.observers || {};
      for (const key of Object.keys(patch)) if (obs[key] && key in (opts.properties || {})) obs[key].call(this, this.data[key]);
      if (cb) cb();
    };
    inst.triggerEvent = function (name, detail) {
      this.events.push({ name, detail });
    };
    inst.setProp = function (name, value) {
      this.properties[name] = value;
      this.data[name] = value;
      const obs = opts.observers || {};
      if (obs[name]) obs[name].call(this, value);
      // Multi-field observers such as 'value, ready'.
      for (const [key, fn] of Object.entries(obs)) {
        const fields = key.split(',').map((f) => f.trim());
        if (fields.length > 1 && fields.includes(name)) fn.apply(this, fields.map((f) => this.data[f]));
      }
    };
    inst.attach = function () {
      const l = opts.lifetimes || {};
      if (l.attached) l.attached.call(this);
    };
    inst.detach = function () {
      const l = opts.lifetimes || {};
      if (l.detached) l.detached.call(this);
    };
    Object.assign(inst, extra);
    for (const k of Object.keys(inst)) if (typeof inst[k] === 'function') inst[k] = inst[k].bind(inst);
    return inst;
  }

  function loadPage(path, extra) {
    registry.page = null;
    delete require.cache[require.resolve(path)];
    require(path);
    return makeInstance(registry.page, extra);
  }

  function loadComponent(path) {
    registry.component = null;
    delete require.cache[require.resolve(path)];
    require(path);
    return makeInstance(registry.component);
  }

  return { loadPage, loadComponent };
}

/** Handler names referenced from WXML via bindxxx / catchxxx attributes. */
export function wxmlHandlers(wxml) {
  const names = new Set();
  for (const m of wxml.matchAll(/\b(?:bind|catch|capture-bind|capture-catch|mut-bind)(?::)?[a-z]+="([A-Za-z_$][\w$]*)"/g)) names.add(m[1]);
  return [...names];
}

/** Rough tag balance check for WXML. */
export function wxmlBalanced(wxml) {
  const stack = [];
  const voids = new Set(['input', 'image', 'icon', 'progress', 'switch', 'slider', 'import', 'include', 'wxs']);
  const re = /<\/?([a-z][\w-]*)\b[^>]*?(\/?)>/g;
  for (const m of wxml.replace(/<!--[\s\S]*?-->/g, '').matchAll(re)) {
    const [tag, name, selfClose] = [m[0], m[1], m[2]];
    if (tag.startsWith('</')) {
      if (stack.pop() !== name) return `unexpected </${name}>`;
    } else if (!selfClose && !voids.has(name)) {
      stack.push(name);
    }
  }
  return stack.length ? `unclosed <${stack[stack.length - 1]}>` : '';
}
