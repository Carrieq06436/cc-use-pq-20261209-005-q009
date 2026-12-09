import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rollup } from 'rollup';

const input = fileURLToPath(new URL('../browser/home.js', import.meta.url));
export const modes = ['compact', 'full'];
const checksum = body => createHash('sha256').update(body).digest('hex');

async function emit(folder, mode) {
  const bundle = await rollup({ input });
  try {
    const { output } = await bundle.write({
      dir: folder, format: 'es', inlineDynamicImports: mode === 'full',
      entryFileNames: 'home.js', chunkFileNames: '[name]-[hash].js',
    });
    return output.map(chunk => ({
      path: chunk.fileName,
      entry: Boolean(chunk.isEntry),
      source: chunk.facadeModuleId?.split('/').at(-1) ?? null,
      bytes: Buffer.byteLength(chunk.code),
      sha256: checksum(chunk.code),
    }));
  } finally {
    await bundle.close();
  }
}

export async function build(destination) {
  const root = resolve(destination);
  const scratch = root + '.' + randomUUID();
  await mkdir(scratch, { recursive: true });
  try {
    const files = {};
    for (const mode of modes) files[mode] = await emit(join(scratch, mode), mode);
    const manifest = { schema: 1, files };
    await writeFile(join(scratch, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    await rm(root, { recursive: true, force: true });
    await rename(scratch, root);
    return manifest;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function useFiles(root) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    manifest = await build(root);
  }
  if (manifest?.schema !== 1) throw Error('无法读取交付清单');
  const all = new Map();
  for (const mode of modes) {
    const entries = manifest.files?.[mode];
    if (!Array.isArray(entries) || !entries.some(entry => entry.path === 'home.js' && entry.entry)) {
      throw Error('交付缺少页面入口');
    }
    for (const entry of entries) {
      if (!/^[a-zA-Z0-9_-]+\.js$/.test(entry.path)) throw Error('非法交付文件名');
      const alias = '/scripts/' + mode + '/' + entry.path;
      const body = await readFile(join(root, mode, entry.path));
      if (checksum(body) !== entry.sha256 || body.length !== entry.bytes || all.has(alias)) {
        throw Error('交付资源校验失败：' + alias);
      }
      all.set(alias, { body, tag: '"' + entry.sha256 + '"', entry: entry.entry });
    }
  }
  return all;
}
