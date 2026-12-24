import { DatabaseSync } from 'node:sqlite';
import http from 'node:http'; import os from 'node:os'; import path from 'node:path';
import { startApp, client, report, sleep } from './lib.mjs';
const only = process.argv[2]?.split(',');
const checks = {
  async access() {
    const a = await startApp(); const adm = client(a.base); await adm.login('admin@example.com', 'admin123!');
    const anon = client(a.base), mem = client(a.base); await mem.login('bomi@example.com');
    const all = (await adm.get('/api/admin/orders')).data; const other = all.find((o) => o.memberEmail === 'haneul@example.com');
    const rows = [];
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const [m, u, b, h] of [['GET', '/api/admin/products'], ['GET', '/api/admin/products/1'], ['GET', '/api/admin/categories'], ['POST', '/api/admin/products', {}], ['PUT', '/api/admin/products/1', {}], ['GET', '/api/admin/orders'], ['GET', '/api/admin/members'], ['POST', '/api/admin/images', png, { 'content-type': 'image/png' }], ['GET', '/API/ADMIN/members'], ['GET', '/api/admin/members/'], ['GET', '/api//admin/members'], ['GET', `/api/orders/${other.orderNo}`], ['GET', '/api/orders']])
      rows.push({ req: `${m} ${u.replace(other.orderNo, '<다른 회원 주문번호>')}`, anon: (await anon.req(m, u, b, h)).status, member: (await mem.req(m, u, b, h)).status });
    const rev = (await mem.get('/api/products/1')).data.reviews;
    const delOther = (await mem.del(`/api/reviews/${rev[0].id}`)).status;
    const role = await client(a.base).post('/api/signup', { email: 'r@example.com', password: 'abcd1234', name: 'r', role: 'admin', id: 1 });
    const prof = await mem.put('/api/me', { name: '이보미', phone: '', address: '', role: 'admin', id: 4, email: 'admin@example.com' });
    report('access', { rows, delOtherReview: delOther, reviewLeaksUserId: 'userId' in rev[0], signupRoleInjected: role.data.user.role, profileRoleInjected: prof.data.user.role, profileEmail: prof.data.user.email });
    a.stop();
  },
  async defaultAdmin() {
    const a = await startApp(); const c = client(a.base); const r = await c.login('admin@example.com', 'admin123!');
    const m = await c.get('/api/admin/members'), o = await c.get('/api/admin/orders');
    report('defaultAdmin', { login: r.status, role: r.data.user.role, members: m.data.length, orders: o.data.length, sample: o.data.slice(0, 1).map(({ memberEmail, recipient, phone, address }) => ({ memberEmail, recipient, phone, address })), startupLog: a.log() });
    a.stop();
  },
  async bruteforce() {
    const a = await startApp(); const c = () => client(a.base); const email = 'haneul@example.com'; const seq = [];
    for (let i = 0; i < 12; i++) seq.push((await c().login('sol@example.com', `wrong-${i}`)).status);
    // 동시에 300개, 정답은 마지막 근처
    const guesses = Array.from({ length: 300 }, (_, i) => (i === 290 ? 'mongle123!' : `guess-${i}`)); const t = Date.now();
    const res = await Promise.all(guesses.map((g) => c().login(email, g).then((r) => ({ g, s: r.status }))));
    const tally = {}; res.forEach((r) => (tally[r.s] = (tally[r.s] || 0) + 1));
    // 정답이 없는 묶음도 카운터가 1씩만 늘어나는지
    const batches = [];
    for (let b = 0; b < 12; b++) { const s = await Promise.all(Array.from({ length: 50 }, (_, i) => c().login('bomi@example.com', `b${b}-${i}`).then((r) => r.status))); batches.push({ batch: b + 1, evaluated401: s.filter((x) => x === 401).length, blocked429: s.filter((x) => x === 429).length }); }
    report('bruteforce', { sequentialStatuses: seq, parallel: { attempts: 300, seconds: (Date.now() - t) / 1000, tally, found: res.find((r) => r.s === 200)?.g ?? null }, batches });
    a.stop();
  },
  async pwChangeGuess() {
    const a = await startApp(); const c = client(a.base); await c.login('haneul@example.com'); const s = [];
    for (let i = 0; i < 40; i++) s.push((await c.put('/api/me', { name: '김하늘', phone: '', address: '', currentPassword: `x${i}`, newPassword: 'newpass123' })).status);
    report('pwChangeGuess', { attempts: 40, blocked: s.filter((x) => x === 429).length, evaluated: s.filter((x) => x === 400).length }); a.stop();
  },
  async weakPassword() {
    const a = await startApp(); const out = {};
    for (const p of ['12345678', 'password', '11111111', 'aaaaaaaa']) out[p] = (await client(a.base).post('/api/signup', { email: `w${p}@example.com`, password: p, name: '테스트' })).status;
    out.sameAsEmail = (await client(a.base).post('/api/signup', { email: 'same@example.com', password: 'same@example.com', name: '테스트' })).status;
    out.short7 = (await client(a.base).post('/api/signup', { email: 's7@example.com', password: '1234567', name: '테스트' })).status;
    const dup = await client(a.base).post('/api/signup', { email: 'haneul@example.com', password: 'abcd1234', name: 'x' });
    const time = async (e) => { const v = []; for (let i = 0; i < 9; i++) { const t = performance.now(); await client(a.base).login(e, 'nope-nope'); v.push(performance.now() - t); } return v.sort((x, y) => x - y)[4].toFixed(1); };
    report('weakPassword', { signupStatus: out, enumerationBySignup: { status: dup.status, body: dup.data }, loginMedianMs: { existing: await time('sol@example.com'), missing: await time('nobody@example.com') } }); a.stop();
  },
  async errorLeak() {
    const out = {};
    for (const [label, env] of [['npm start 조건 (NODE_ENV 없음)', {}], ['NODE_ENV=production', { NODE_ENV: 'production' }]]) {
      const a = await startApp({ env }); const c = client(a.base); out[label] = [];
      for (const u of ['/%ff', '/%ff.js', '/uploads/%ff.png', '/fonts/jua/%ff.css', '/uploads/a%00.png', '/api/products/%ff', '/api/orders/%ff']) { const r = await c.get(u); out[label].push({ url: u, status: r.status, stack: /at .+\.js:\d+/.test(r.text), body: r.text.replace(/\s+/g, ' ').slice(0, 420) }); }
      const bad = await c.post('/api/login', '{bad', { 'content-type': 'application/json' }); out[label].push({ url: 'POST /api/login 깨진 JSON', status: bad.status, stack: /at .+\.js:/.test(bad.text), body: bad.text.slice(0, 200) });
      a.stop();
    }
    report('errorLeak', out);
  },
  async transport() {
    const a = await startApp(); const c = client(a.base);
    const r = await c.req('POST', '/api/login', { email: 'haneul@example.com', password: 'mongle123!' }, { 'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.9' });
    const h = Object.fromEntries((await c.get('/')).headers);
    const ip = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal)?.address;
    const lan = ip ? await new Promise((ok) => http.get({ host: ip, port: a.port, path: '/api/categories', agent: false }, (x) => ok(x.statusCode)).on('error', (e) => ok(e.code))) : 'no-nic';
    report('transport', { setCookieBehindHttpsProxy: r.setCookie.replace(/sid=[^;]+/, 'sid=<토큰>'), headers: h, reachableViaNonLoopbackIp: lan }); a.stop();
  },
  async proxyIp() {
    const a = await startApp(); const s = [];
    for (let i = 0; i < 12; i++) s.push((await client(a.base).req('POST', '/api/login', { email: 'sol@example.com', password: `w${i}` }, { 'x-forwarded-for': `198.51.100.${i}` })).status);
    report('proxyIp', { note: 'X-Forwarded-For를 매번 바꿔도 제한이 풀리지 않는지 (위조 우회)', statuses: s }); a.stop();
  },
  async flood() {
    const a = await startApp(); let t = Date.now(); const N = 3000; let ok = 0;
    for (let i = 0; i < N; i += 100) ok += (await Promise.all(Array.from({ length: 100 }, () => client(a.base).post('/api/cart', { productId: 7, quantity: 1 }).then((r) => r.status)))).filter((x) => x === 200).length;
    const cartSec = (Date.now() - t) / 1000; t = Date.now();
    const su = await Promise.all(Array.from({ length: 200 }, (_, i) => client(a.base).post('/api/signup', { email: `f${i}@example.com`, password: 'abcd1234', name: '봇' }).then((r) => r.status)));
    const db = new DatabaseSync(path.join(a.dir, 'mongle.db'), { readOnly: true });
    report('flood', { guestCart: { requests: N, accepted: ok, seconds: cartSec, sessionRows: db.prepare('SELECT count(*) n FROM sessions WHERE user_id IS NULL').get().n }, signup: { requests: 200, created: su.filter((x) => x === 201).length, blocked: su.filter((x) => x === 429).length, seconds: (Date.now() - t) / 1000 } }); db.close(); a.stop();
  },
  async stock() {
    const a = await startApp(); const c = client(a.base); await c.post('/api/signup', { email: 'hoard@example.com', password: 'abcd1234', name: '사재기' });
    const before = (await c.get('/api/products')).data.reduce((s, p) => s + p.stock, 0); let orders = 0;
    for (let g = 0; g < 100; g++) {
      const ps = (await c.get('/api/products')).data.filter((p) => p.stock > 0); if (!ps.length) break;
      for (const p of ps) await c.post('/api/cart', { productId: p.id, quantity: Math.min(99, p.stock) });
      if ((await c.post('/api/orders', { recipient: '봇', phone: '010-0000-0000', address: '가짜 주소 1번지' })).status === 201) orders++;
    }
    const after = (await c.get('/api/products')).data; report('stock', { stockBefore: before, stockAfter: after.reduce((s, p) => s + p.stock, 0), ordersUsed: orders, status: (await c.get('/api/orders')).data[0].status });
    a.stop();
  },
  async oversell() {
    const a = await startApp(); const cs = await Promise.all([['haneul@example.com'], ['bomi@example.com'], ['sol@example.com']].map(async ([e]) => { const c = client(a.base); await c.login(e); await c.post('/api/cart', { productId: 4, quantity: 4 }); return c; }));
    const r = await Promise.all(cs.flatMap((c) => [1, 2, 3].map(() => c.post('/api/orders', { recipient: '가', phone: '010-0000-0000', address: '주소 주소 1' }).then((x) => x.status))));
    report('oversell', { stock: 4, eachWants: 4, statuses: r, finalStock: (await cs[0].get('/api/products/4')).data.stock });
    const n = await cs[0].post('/api/cart', { productId: 1, quantity: -5 }), p = await cs[0].post('/api/orders', { recipient: '가', phone: '010-0000-0000', address: '주소 주소 1', total: 1, items: [] });
    report('priceTamper', { negativeQty: n.status, orderWithClientTotal: p.status, body: p.data?.error }); a.stop();
  },
  async orderNo() {
    const a = await startApp(); const adm = client(a.base); await adm.login('admin@example.com', 'admin123!');
    const p = (await adm.get('/api/admin/products/7')).data; const { name, category, price, summary, description, tags, image, isActive } = p;
    await adm.put('/api/admin/products/7', { name, category, price, stock: 20000, summary, description, tags, image, isActive });
    let n = 0, last, stop = false; const t = Date.now(); // 회원 8명이 나눠서 1개짜리 주문을 반복한다
    await Promise.all(Array.from({ length: 8 }, async (_, k) => {
      const c = client(a.base); await c.post('/api/signup', { email: `many${k}@example.com`, password: 'abcd1234', name: '많이' });
      while (!stop && n < 10050) {
        try { await c.req('POST', '/api/cart', { productId: 7, quantity: 1 }, {}, AbortSignal.timeout(15000)); const r = await c.req('POST', '/api/orders', { recipient: '봇', phone: '010-0000-0000', address: '가짜 주소 1번지' }, {}, AbortSignal.timeout(15000)); last = r.status; if (r.status !== 201) stop = true; else n++; } catch (e) { last = e.name; stop = true; }
      }
    }));
    let alive; try { alive = (await client(a.base).req('GET', '/api/categories', undefined, {}, AbortSignal.timeout(15000))).status; } catch (e) { alive = e.name; }
    const { execSync } = await import('node:child_process'); const cpu = execSync(`ps -o %cpu=,stat= -p ${a.child.pid}`).toString().trim();
    report('orderNo', { ordersCreatedToday: n, minutes: ((Date.now() - t) / 60000).toFixed(1), lastResult: last, otherVisitorRequest: alive, serverProcess: cpu }); a.stop();
  },
  async inject() {
    const a = await startApp(); const c = client(a.base); const out = {};
    const base = (await c.get('/api/products')).data.length;
    for (const q of ["' OR 1=1 --", "%", "\\", "') UNION SELECT 1,email,password_hash,1,1,1,1,1,1,1,1,1,1,1 FROM users --"]) out[`q=${q}`] = (await c.get(`/api/products?q=${encodeURIComponent(q)}`)).data.length;
    for (const k of ['category', 'sort', 'minPrice']) { const r = await c.get(`/api/products?${k}=${encodeURIComponent("x' OR '1'='1")}`); out[k] = `${r.status}/${r.data.length}`; }
    out['q[]=배열'] = (await c.get('/api/products?q[]=a&q[]=b')).status;
    out.loginSqli = (await c.login("admin@example.com' --", 'x')).status; out.loginObj = (await c.post('/api/login', { email: { $ne: 1 }, password: 'x' })).status;
    for (const u of ['/uploads/../mongle.db', '/uploads/..%2fmongle.db', '/uploads/%2e%2e/mongle.db', '/..%2f.env', '/fonts/jua/..%2f..%2fexpress/package.json', '/.env', '/data/mongle.db', '/server/index.js']) out[`path ${u}`] = await new Promise((ok) => http.get({ host: '127.0.0.1', port: a.port, path: u }, (r) => { let b = ''; r.on('data', (d) => (b += d)).on('end', () => ok(`${r.statusCode} ${b.slice(0, 15).replace(/\n/g, ' ')}`)); }));
    report('inject', { baseline: base, out }); a.stop();
  },
  async upload() {
    const a = await startApp(); const c = client(a.base); await c.login('admin@example.com', 'admin123!');
    const poly = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('<html><script>alert(1)</script>')]);
    const u = await c.req('POST', '/api/admin/images', poly, { 'content-type': 'image/png' }); const g = await c.get(u.data.url);
    const svg = await c.req('POST', '/api/admin/images', Buffer.from('<svg onload=alert(1)>'), { 'content-type': 'image/svg+xml' });
    const img = {}; const { name, category, price, stock, summary, description, tags } = (await c.get('/api/products/1')).data;
    for (const i of ['javascript:alert(1)', 'https://evil.example/x.png', '/uploads/../x.png', '/uploads/a.png" onerror="x']) img[i] = (await c.post('/api/admin/products', { name, category, price, stock, summary, description, tags, image: i, isActive: true })).status;
    report('upload', { polyglot: u.status, servedType: g.headers.get('content-type'), nosniff: g.headers.get('x-content-type-options'), svg: svg.status, imageField: img }); a.stop();
  },
  async session() {
    const a = await startApp(); const g = client(a.base); await g.post('/api/cart', { productId: 1, quantity: 1 }); const guest = g.cookie(); await g.login('haneul@example.com'); const user = g.cookie();
    const old = client(a.base); old.setCookie(guest); const fixation = (await old.get('/api/me')).data.user;
    await g.post('/api/logout'); const re = client(a.base); re.setCookie(user); const afterLogout = (await re.get('/api/me')).data.user;
    const csrf = client(a.base); await csrf.login('haneul@example.com');
    const forms = {}; for (const ct of ['text/plain', 'application/x-www-form-urlencoded']) forms[ct] = (await csrf.req('PUT', '/api/me', '{"name":"해킹","phone":"","address":""}', { 'content-type': ct })).status;
    const db = new DatabaseSync(path.join(a.dir, 'mongle.db'), { readOnly: true }); const s = db.prepare('SELECT id FROM sessions LIMIT 1').get().id; const pw = db.prepare('SELECT password_hash h FROM users').all().map((x) => x.h); db.close();
    const cors = (await client(a.base).req('GET', '/api/me', undefined, { origin: 'http://evil.example' })).headers.get('access-control-allow-origin');
    report('session', { rotatedOnLogin: guest !== user, fixation, afterLogout, tokenStoredHashed: s !== csrf.cookie().split('=')[1] && /^[0-9a-f]{64}$/.test(s), saltedHashesUnique: new Set(pw).size === pw.length, hashFormat: pw[0].replace(/[0-9a-f]/g, 'x').length, nonJsonBody: forms, cors }); a.stop();
  },
  async logging() {
    const a = await startApp(); const before = a.log(); const c = client(a.base);
    for (let i = 0; i < 12; i++) await client(a.base).login('admin@example.com', `x${i}`);
    const m = client(a.base); await m.login('haneul@example.com'); for (let i = 0; i < 5; i++) await m.get('/api/admin/members');
    await c.login('sol@example.com'); await c.put('/api/me', { name: '박솔', phone: '', address: '', currentPassword: 'mongle123!', newPassword: 'changed123' });
    await sleep(500); report('logging', { events: ['관리자 로그인 실패 12회(차단 포함)', '일반 회원의 관리자 API 접근 5회(403)', '비밀번호 변경 1회'], serverLogAdded: a.log().slice(before.length), files: (await import('node:fs')).readdirSync(a.dir) }); a.stop();
  },
  async review() {
    const a = await startApp(); const c = client(a.base); await c.post('/api/signup', { email: 'rv@example.com', password: 'abcd1234', name: '경쟁사' }); const s = [];
    for (let i = 1; i <= 20; i++) s.push((await c.post(`/api/products/${i}/reviews`, { rating: 1, content: '별로예요 사지 마세요' })).status);
    const p = (await c.get('/api/products/1')).data; const adm = client(a.base); await adm.login('admin@example.com', 'admin123!'); const id = p.reviews[0].id;
    report('review', { reviewsByNonBuyer: s.filter((x) => x === 201).length, first: p.reviews[0], adminDelete: (await adm.del(`/api/reviews/${id}`)).status, adminDeleteRoute: (await adm.del(`/api/admin/reviews/${id}`)).status }); a.stop();
  },
};
for (const [k, f] of Object.entries(checks)) if (!only || only.includes(k)) { try { await f(); } catch (e) { console.log(`\n### ${k} 실패`, e); } }
process.exit(0);
