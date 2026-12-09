import { resolve } from 'node:path';
import { HoursDesk } from './desk/service.js';
import { Vault } from './desk/vault.js';
import { sample } from './desk/demo.js';
import { seedMergeScenario } from './desk/merge-demo.js';
import { listen, makeServer } from './desk/http.js';
import { useFiles } from './delivery/files.js';

const port = Number(process.env.PORT ?? '4173');
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('端口无效');
const desk = new HoursDesk(new Vault(resolve(process.env.HOURS_FILE ?? '.hours/archive.json')));
sample(desk);
seedMergeScenario(desk);
const files = await useFiles(resolve(process.env.HOURS_RELEASE ?? 'release'));
console.log('校园志愿工时核验台 ' + await listen(await makeServer(desk, files), port));
