/**
 * Razorpay API stub for the local stack (PLAN §8). Never used on UAT.
 *
 * The backend's Razorpay SDK has a fixed host (https://api.razorpay.com), so the
 * stack gives this container the network alias api.razorpay.com and the backend
 * trusts a CA this container generates on start (NODE_EXTRA_CA_CERTS). The CA and
 * its key live only in the stack's volume and die with it.
 *
 * Implements what the merged backend calls: POST /v1/orders (cart and
 * subscription payments). Basic auth must match the stack's throwaway key pair,
 * so a wrong key fails like the real API does. Everything else is 404.
 */
import { execFileSync } from 'node:child_process';
import { createServer as createHttps } from 'node:https';
import { createServer as createHttp } from 'node:http';
import { mkdirSync, readFileSync, copyFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const CERTS = '/certs';          // shared with the backend (read-only there): ca.pem only is used
const WORK = '/stub/tls';        // private: keys never leave this container
const HOST = 'api.razorpay.com';

function makeCerts() {
  mkdirSync(WORK, { recursive: true });
  mkdirSync(CERTS, { recursive: true });
  const o = (...a) => execFileSync('openssl', a, { cwd: WORK, stdio: ['ignore', 'ignore', 'inherit'] });
  o('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=dq-e2e local stub CA',
    '-keyout', 'ca.key', '-out', 'ca.pem');
  o('req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${HOST}`, '-keyout', 'leaf.key', '-out', 'leaf.csr');
  require_ext();
  o('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2',
    '-extfile', 'leaf.ext', '-out', 'leaf.pem');
  copyFileSync(`${WORK}/ca.pem`, `${CERTS}/ca.pem`);
}

function require_ext() {
  execFileSync('sh', ['-c', `printf 'subjectAltName=DNS:${HOST}\\nextendedKeyUsage=serverAuth\\n' > leaf.ext`], { cwd: WORK });
}

const KEY_ID = process.env.RAZORPAY_KEY_ID || '';
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '';
const expectedAuth = `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')}`;

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const rid = (n) => Array.from(randomBytes(n), (b) => ALNUM[b % ALNUM.length]).join('');

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}
const rzpError = (code, description) => ({ error: { code, description, source: 'NA', step: 'NA', reason: 'NA' } });

let ordersCreated = 0;

function handle(req, res) {
  let raw = '';
  req.on('data', (c) => { raw += c; if (raw.length > 65536) req.destroy(); });
  req.on('end', () => {
    if (!KEY_ID || !KEY_SECRET || req.headers.authorization !== expectedAuth) {
      return send(res, 401, rzpError('BAD_REQUEST_ERROR', 'Authentication failed'));
    }
    if (req.method === 'POST' && req.url === '/v1/orders') {
      let b;
      try { b = JSON.parse(raw || '{}'); } catch { return send(res, 400, rzpError('BAD_REQUEST_ERROR', 'invalid JSON')); }
      if (!Number.isSafeInteger(b.amount) || b.amount < 100) {
        return send(res, 400, rzpError('BAD_REQUEST_ERROR', 'Order amount less than minimum amount allowed'));
      }
      ordersCreated += 1;
      return send(res, 200, {
        id: `order_E2E${rid(11)}`,
        entity: 'order',
        amount: b.amount,
        amount_paid: 0,
        amount_due: b.amount,
        currency: b.currency || 'INR',
        receipt: b.receipt ?? null,
        offer_id: null,
        status: 'created',
        attempts: 0,
        notes: b.notes ?? {},
        created_at: Math.floor(Date.now() / 1000),
      });
    }
    return send(res, 404, rzpError('BAD_REQUEST_ERROR', `stub: ${req.method} ${req.url} is not implemented`));
  });
}

makeCerts();
createHttps({ key: readFileSync(`${WORK}/leaf.key`), cert: readFileSync(`${WORK}/leaf.pem`) }, handle)
  .listen(443, () => console.log(`[razorpay-stub] https on 443 as ${HOST}`));
// Health only, inside the compose network (not published).
createHttp((req, res) => send(res, 200, { ok: true, ordersCreated })).listen(8080);
