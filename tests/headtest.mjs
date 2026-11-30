// HEAD is answered like GET: same status and headers, no body. Other methods are unchanged.
import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => {
  const r = await fetch(B + p, {
    method: m,
    headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) },
    body: b ? JSON.stringify(b) : undefined,
  });
  return { s: r.status, text: await r.text(), type: r.headers.get('content-type') || '' };
};
const login = async (who) => JSON.parse((await call(null, 'POST', '/api/login', c[who])).text).token;
const A = await login('admin'), T = await login('tea');
let pass = 0, fails = 0;
const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };

// Same status as GET, empty body, JSON headers kept
for (const [tok, p, want, who] of [
  [null, '/api/status', 200, 'no login'],
  [null, '/api/today', 401, 'no login'],
  [A, '/api/today?side=snooker', 200, 'admin'],   // admin must name the counter, as the app does
  [A, '/api/admin/dashboard', 200, 'admin'],
  [T, '/api/admin/dashboard', 403, 'tea staff'],
  [A, '/api/no-such-route', 404, 'admin'],
]) {
  const g = await call(tok, 'GET', p), h = await call(tok, 'HEAD', p);
  ok(g.s === want && h.s === want, `HEAD ${p} (${who}) = GET = ${want} (got GET ${g.s}, HEAD ${h.s})`);
  ok(h.text === '', `HEAD ${p} has no body`);
  ok(h.type.includes('application/json'), `HEAD ${p} keeps the JSON content-type`);
  ok(g.text.length > 0, `GET ${p} still has its body`);
}

// Other methods unchanged: a GET-only route still refuses POST
ok((await call(A, 'POST', '/api/today', {})).s === 405, 'POST on a GET-only route is still 405');
ok((await call(A, 'DELETE', '/api/today')).s === 405, 'DELETE on a GET-only route is still 405');

// HEAD never creates or changes sales
const count = async () => JSON.parse((await call(A, 'GET', '/api/admin/sales')).text);
const before = JSON.stringify(await count());
for (const p of ['/api/today', '/api/snooker/board', '/api/admin/dashboard', '/api/day']) await call(A, 'HEAD', p);
ok(JSON.stringify(await count()) === before, 'HEAD on 4 routes left the sales list identical');

console.log(`\n${pass} pass, ${fails} fail`);
