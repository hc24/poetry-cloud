// ESM bridge to the shared CommonJS contract modules, so the pipeline and the
// mini program never keep separate copies of codes, layouts or derivations.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const constants = require('../../miniprogram/shared/constants.js');
export const formats = require('../../miniprogram/shared/formats.js');
export const layout = require('../../miniprogram/shared/layout.js');
export const loader = require('../../miniprogram/data/loader.js');
export const fzstd = require('../../miniprogram/vendor/fzstd.js');
