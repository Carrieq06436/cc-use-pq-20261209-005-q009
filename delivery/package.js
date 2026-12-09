import { build } from './files.js';
console.log(JSON.stringify(await build(process.env.HOURS_RELEASE ?? 'release'), null, 2));
