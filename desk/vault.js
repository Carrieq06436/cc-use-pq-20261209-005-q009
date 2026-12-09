import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync, fsyncSync, renameSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { audit } from './verify.js';
import { conflict, formKey } from '../hours/rules.js';

export function blank() {
  return { schema: 1, seq: 0, next: 1, mergeNext: 1, evidence: {}, claims: [], merges: [], receipts: {} };
}

export function persist(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const staged = path + '.' + randomUUID() + '.tmp';
  try {
    const file = openSync(staged, 'wx', 0o600);
    try {
      writeFileSync(file, JSON.stringify(data) + '\n', 'utf8');
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(staged, path);
  } catch (error) {
    try { unlinkSync(staged); }
    catch (cleanup) { if (cleanup.code !== 'ENOENT') error.cleanup = cleanup; }
    throw error;
  }
}

export class Vault {
  #state;

  constructor(path, write = persist) {
    this.path = path;
    this.write = write;
    try {
      this.#state = JSON.parse(readFileSync(path, 'utf8'));
      this.#state.merges ??= [];
      this.#state.mergeNext ??= 1;
      audit(this.#state);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      this.#state = blank();
      write(path, this.#state);
    }
  }

  read(project) {
    return structuredClone(project(this.#state));
  }

  post(scope, key, fields, change) {
    const id = scope + '/' + formKey(key);
    const signature = JSON.stringify(fields);
    const prior = this.#state.receipts[id];
    if (prior) {
      if (prior.signature !== signature) throw conflict('request-reused', '原操作编号不能用于不同的提交');
      return structuredClone({ ...prior.result, seq: prior.seq, replayed: true });
    }
    const data = structuredClone(this.#state);
    const result = structuredClone(change(data));
    data.seq++;
    data.receipts[id] = { result, signature, seq: data.seq };
    this.write(this.path, data);
    this.#state = data;
    return structuredClone({ ...result, seq: data.seq, replayed: false });
  }
}
