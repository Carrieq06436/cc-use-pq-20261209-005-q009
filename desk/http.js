import { auditTsv } from '../hours/reconcile.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { HoursError, invalid, missing, integer } from '../hours/rules.js';
import { screen } from '../browser/screen.js';
import { modes } from '../delivery/files.js';
function query(url, key, fallback) {
  const values = url.searchParams.getAll(key);
  if (values.length > 1) throw invalid('query', '不能重复指定 ' + key);
  return values[0] ?? fallback;
}

function send(reply, status, body, type, headers = {}) {
  reply.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff', ...headers });
  reply.end(body);
}

function json(reply, status, data, headers = {}) {
  return send(reply, status, JSON.stringify(data), 'application/json; charset=utf-8', {
    'Cache-Control': 'no-store', ...headers,
  });
}

function check(request, reply, method) {
  if (request.method === method) return;
  reply.setHeader('Allow', method);
  throw new HoursError(405, 'method', '此入口不支持该请求方法');
}

async function payload(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HoursError(415, 'content-type', '提交须使用 JSON');
  }
  let used = 0;
  const chunks = [];
  for await (const chunk of request) {
    used += chunk.length;
    if (used <= 40960) chunks.push(chunk);
  }
  if (used > 40960) throw new HoursError(413, 'size', '提交过大');
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('object');
    return value;
  } catch {
    throw invalid('json', '提交须是有效的 JSON 对象');
  }
}

async function caseRequest(desk, request, reply, url, id, action) {
  if (action === 'confirm') {
    check(request, reply, 'POST');
    const input = await payload(request);
    return json(reply, 200, desk.confirm(id, input.actor, input));
  }
  check(request, reply, 'GET');
  if (action === 'compare') {
    const versions = ['left', 'right'].map(key => {
      const value = query(url, key, '');
      if (!/^[1-9]\d*$/.test(value)) throw invalid('version', '须选择两份凭证');
      return integer(Number(value), 1);
    });
    return json(reply, 200, desk.compare(id, ...versions));
  }
  if (action === 'certificate') {
    const source = query(url, 'version', '');
    if (!/^[1-9]\d*$/.test(source)) throw invalid('version', '须填写确切凭证版本');
    const version = integer(Number(source), 1);
    return json(reply, 200, desk.certificate(id, version), {
      'Content-Disposition': 'attachment; filename="' + id + '-v' + version + '.json"',
    });
  }
  return json(reply, 200, desk.inspect(id));
}

async function mergeRequest(desk, request, reply, url, id, action) {
  if (!id) {
    if (request.method === 'POST') {
      const input = await payload(request);
      const result = desk.createMerge(input.actor, input);
      return json(reply, result.replayed ? 200 : result.created ? 201 : 200, result);
    }
    check(request, reply, 'GET');
    return json(reply, 200, desk.listMerges(query(url, 'student', '')));
  }
  if (action === 'confirm') {
    check(request, reply, 'POST');
    const input = await payload(request);
    return json(reply, 200, desk.confirmMerge(id, input.actor, input));
  }
  if (action === 'resolve') {
    check(request, reply, 'POST');
    const input = await payload(request);
    return json(reply, 200, desk.resolveMergeIssue(id, input.actor, input));
  }
  if (action === 'report') {
    check(request, reply, 'GET');
    return json(reply, 200, desk.mergeReport(id, query(url, 'month', '2026-11')));
  }
  check(request, reply, 'GET');
  return json(reply, 200, desk.merge(id));
}

export async function makeServer(desk, assets, logger = console) {
  const style = await readFile(new URL('../browser/hours.css', import.meta.url));
  return createServer(async (request, reply) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      const { pathname: path } = url;
      if (path === '/') {
        check(request, reply, 'GET');
        const mode = query(url, 'mode', 'compact');
        const student = query(url, 'student', 'jia');
        if (!modes.includes(mode)) throw invalid('mode', '请选择有效交付方式');
        return send(reply, 200, screen({ data: desk.home(student), mode, student, catalog: desk.catalog() }),
          'text/html; charset=utf-8', { 'Cache-Control': 'no-store' });
      }
      if (path === '/hours.css') {
        check(request, reply, 'GET');
        return send(reply, 200, style, 'text/css; charset=utf-8', { 'Cache-Control': 'no-cache' });
      }
      const asset = assets.get(path);
      if (asset) {
        check(request, reply, 'GET');
        const match = asset.tag === request.headers['if-none-match'];
        return send(reply, match ? 304 : 200, match ? '' : asset.body, 'text/javascript; charset=utf-8', {
          ETag: asset.tag, 'Cache-Control': asset.entry ? 'no-cache' : 'public, max-age=31536000, immutable',
        });
      }
      if (path === '/api/evidence') {
        if (request.method === 'POST') {
          const input = await payload(request);
          return json(reply, 200, desk.intake(input.actor, input));
        }
        check(request, reply, 'GET');
        return json(reply, 200, desk.proof(query(url, 'student'), query(url, 'event')));
      }
      const student = path.match(/^\/api\/students\/([a-z]+)(?:\/(apply|report|day))?$/);
      if (student) {
        const [, id, action] = student;
        if (action === 'apply') {
          check(request, reply, 'POST');
          const result = desk.apply(id, await payload(request));
          return json(reply, result.replayed ? 200 : 201, result);
        }
        check(request, reply, 'GET');
        if (action === 'day') return json(reply, 200, desk.day(id, query(url, 'day')));
        return json(reply, 200, action === 'report'
          ? desk.report(id, query(url, 'month', '2026-11')) : desk.home(id));
      }
      const organization = path.match(/^\/api\/offices\/([a-z]+)(\/export)?$/);
      if (organization) {
        check(request, reply, 'GET');
        const report = desk.organization(organization[1], query(url, 'month', '2026-11'));
        if (!organization[2]) return json(reply, 200, report);
        return send(reply, 200, auditTsv(report), 'text/tab-separated-values; charset=utf-8', {
          'Cache-Control': 'no-store',
          'Content-Disposition': 'attachment; filename="' + report.team.id + '-' + report.month + '.tsv"',
        });
      }
      const claim = path.match(/^\/api\/claims\/(H[1-9]\d*)(?:\/(confirm|certificate|compare))?$/);
      if (claim) return await caseRequest(desk, request, reply, url, ...claim.slice(1));
      const merge = path.match(/^\/api\/merges(?:\/(M[1-9]\d*)(?:\/(confirm|resolve|report))?)?$/);
      if (merge) return await mergeRequest(desk, request, reply, url, merge[1], merge[2]);
      throw missing('route', '找不到此入口');
    } catch (error) {
      if (reply.destroyed) return;
      if (error instanceof HoursError) return json(reply, error.status, {
        code: error.code, message: error.message, details: error.details,
      });
      logger.error(error);
      return json(reply, 500, { code: 'internal', message: '工时核验台暂时无法办理' });
    }
  });
}

export async function listen(server, port = 0) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return 'http://127.0.0.1:' + server.address().port;
}

export async function close(server) {
  if (server?.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
