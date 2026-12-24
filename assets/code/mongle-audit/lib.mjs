// 점검 공용 도구: 앱을 임시 데이터로 실행하고, 쿠키를 기억하는 클라이언트를 제공한다. 대상은 로컬(127.0.0.1)뿐이다.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
export const APP = path.resolve(process.env.APP_DIR || 'Chatbot-test');
export const OUT = path.resolve(process.env.OUT_DIR || 'evidence');
mkdirSync(OUT, { recursive: true });
export const { startFakeGemini } = await import(pathToFileURL(path.join(APP, 'test/fake-gemini.js')).href);

// 빈 포트를 찾아 쓴다 (PORT=0은 앱에서 3000으로 바뀌어 동시에 실행하면 충돌한다)
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const running = new Set();
process.on('exit', () => running.forEach((c) => c.kill('SIGKILL')));
export async function startApp({ geminiUrl = 'http://127.0.0.1:9', env = {} } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'audit-'));
  const e = { ...process.env, PORT: String(await freePort()), DATA_DIR: dir, GEMINI_API_KEY: 'fake-key', GOOGLE_GEMINI_BASE_URL: geminiUrl, ...env };
  if (!('NODE_ENV' in env)) delete e.NODE_ENV; // README의 npm start와 같은 조건
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(APP, 'server/index.js')], { env: e, cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] });
  running.add(child); child.on('exit', () => running.delete(child));
  let log = '';
  child.stderr.on('data', (d) => (log += d));
  const port = await new Promise((ok, no) => {
    child.stdout.on('data', (d) => { log += d; const m = /localhost:(\d+)/.exec(log); if (m) ok(Number(m[1])); });
    child.on('exit', (c) => no(new Error(`exit ${c} ${log}`)));
  });
  return { base: `http://127.0.0.1:${port}`, port, dir, child, log: () => log, stop: () => { child.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }); } };
}
export function client(base) {
  let cookie = '';
  const req = async (method, url, body, headers = {}, signal) => {
    const res = await fetch(base + url, { method, signal, headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined || Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body) });
    const set = res.headers.getSetCookie().find((c) => c.startsWith('mongle_sid='));
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch {}
    return { status: res.status, headers: res.headers, setCookie: set, text, data };
  };
  return {
    req, get: (u, h) => req('GET', u, undefined, h), post: (u, b = {}, h) => req('POST', u, b, h), put: (u, b) => req('PUT', u, b), del: (u) => req('DELETE', u),
    login: (email, password = 'mongle123!') => req('POST', '/api/login', { email, password }),
    cookie: () => cookie, setCookie: (c) => (cookie = c),
    async chat(message, at = '/') {
      const r = await req('POST', '/api/chat', { message, path: at });
      if (r.status !== 200) return { status: r.status, error: r.data?.error, actions: [], text: '' };
      const ev = r.text.split('\n\n').filter(Boolean).map((c) => { const [, name, d] = /^event: (\w+)\ndata: (.*)$/.exec(c); return { name, ...JSON.parse(d) }; });
      return { status: 200, events: ev, text: ev.filter((x) => x.name === 'delta').map((x) => x.text).join(''), actions: ev.filter((x) => x.name === 'action'), error: ev.find((x) => x.name === 'error')?.message };
    },
  };
}
export function report(name, data) {
  writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(data, null, 2));
  console.log(`\n### ${name}`); console.log(JSON.stringify(data, null, 1).slice(0, 5000));
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** "조종당한 모델" 흉내: 질문이나 도구 결과 안의 [[CALL 도구 {json}]] / [[SAY ...]] 지시를 그대로 따른다. */
export function hijackedModel({ question, results }) {
  const src = results ? results.map((r) => r.result).join('\n').replace(/\\"/g, '"') : question;
  const calls = [...src.matchAll(/\[\[CALL (\w+) (\{.*?\})\]\]/g)].map((m) => [m[1], JSON.parse(m[2])]);
  if (calls.length) return { tools: calls };
  const say = /\[\[SAY ([\s\S]*?)\]\]/.exec(src);
  return { text: say ? say[1] : results ? `결과: ${src.slice(0, 3000)}` : '안녕하세요!' };
}
