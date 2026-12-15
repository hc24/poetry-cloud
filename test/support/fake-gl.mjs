// A recording WebGL1 context for engine tests: programs report their attributes and uniforms from the shader source,
// draw calls keep the uniform values of that moment, buffer uploads keep their data.

export function fakeGl() {
  const draws = [];
  const uniforms = {};
  const uploads = [];
  const state = { error: 0 };
  const parse = (program, kind) => {
    const names = [];
    for (const sh of program.shaders) for (const m of sh.src.matchAll(new RegExp(`${kind}\\s+(?:highp |mediump |lowp )?\\w+\\s+(\\w+)(\\[\\d+\\])?;`, 'g'))) if (!names.includes(m[1])) names.push(m[1]);
    return names;
  };
  const target = {
    ALIASED_POINT_SIZE_RANGE: 'range',
    ARRAY_BUFFER: 'array',
    ACTIVE_ATTRIBUTES: 'na',
    ACTIVE_UNIFORMS: 'nu',
    LINES: 1,
    POINTS: 0,
    TRIANGLES: 4,
    FLOAT: 5126,
    getParameter: () => [1, 63],
    getShaderParameter: () => true,
    createShader: () => ({ src: '' }),
    shaderSource: (sh, src) => (sh.src = src),
    createProgram: () => ({ shaders: [] }),
    attachShader: (p, sh) => p.shaders.push(sh),
    getProgramParameter: (p, what) => (what === 'na' ? parse(p, 'attribute').length : what === 'nu' ? parse(p, 'uniform').length : true),
    getActiveAttrib: (p, i) => ({ name: parse(p, 'attribute')[i] }),
    getActiveUniform: (p, i) => ({ name: parse(p, 'uniform')[i] }),
    getAttribLocation: (p, name) => parse(p, 'attribute').indexOf(name),
    getUniformLocation: (p, name) => name,
    createBuffer: () => ({}),
    isContextLost: () => false,
    getError: () => state.error,
    bufferData: (...a) => uploads.push(['bufferData', a[1] && a[1].length, a[1]]),
    bufferSubData: () => uploads.push(['bufferSubData']),
    useProgram: (p) => (target.current = p),
    uniform1f: (name, v) => (uniforms[name] = v),
    uniform1fv: (name, v) => (uniforms[name] = Array.from(v)),
    uniform3f: (name, ...v) => (uniforms[name] = v),
    uniform2f: (name, ...v) => (uniforms[name] = v),
    uniform4f: (name, ...v) => (uniforms[name] = v),
    drawArrays: (mode, first, count) => draws.push({ mode, first, count, uniforms: { ...uniforms }, program: target.current }),
  };
  const gl = new Proxy(target, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  return { gl, draws, uniforms, uploads, state };
}
