import { once } from 'node:events';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createApp } from './server.mjs';

process.env.SCREENSIDE_LAN_IP = '127.0.0.1';
const frame1 = 'data:image/jpeg;base64,aaaa';
const frame2 = 'data:image/jpeg;base64,bbbb';
const calls = [];
const { server, hostToken } = createApp({
  key: 'test',
  async ask({ history, question, frame, signal }) {
    calls.push({ history, question, frame });
    if (question === 'pending') {
      await once(signal, 'abort');
      throw signal.reason;
    }
    return 'answer to ' + question;
  },
});
server.listen(0, '0.0.0.0');
await once(server, 'listening');
const root = 'http://127.0.0.1:' + server.address().port;
let viewer;
async function call(path, data = {}, expected = 200, auth = path.startsWith('host/') ? hostToken : viewer, origin = root) {
  const r = await fetch(root + '/api/' + path, { method: 'POST', headers: {
    'Content-Type': 'application/json', Origin: origin, Authorization: 'Bearer ' + auth,
  }, body: JSON.stringify(data) });
  const result = await r.json();
  assert.equal(r.status, expected, path + ' ' + JSON.stringify(result));
  return result;
}
try {
  assert.equal((await fetch(root)).status, 200);
  assert.equal((await fetch(root + '/app.js')).status, 200);
  assert.equal((await fetch(root + '/watch')).status, 200);
  await call('host/start', {}, 403, 'bad');
  await call('host/start', {}, 403, hostToken, 'http://other.example');
  const session = await call('host/start');
  const { invite } = Object.fromEntries(new URLSearchParams(new URL(session.urls[0]).hash.slice(1)));
  await call('join', { invite: 'wrong' }, 403);
  viewer = (await call('join', { invite, name: 'Test phone' })).viewer;
  await call('join', { invite }, 403);
  assert.equal((await call('host/status')).device, 'Test phone');
  await call('view/connect', {}, 403);
  await call('host/approve');
  const rtc = await call('view/connect');
  await call('host/offer', { id: 'old', sdp: 'offer' }, 409);
  await call('host/offer', { id: rtc.id, sdp: 'offer' });
  assert.equal((await call('view/status')).offer.sdp, 'offer');
  await call('view/answer', { id: rtc.id, sdp: 'answer' });
  assert.equal((await call('host/status')).answer.sdp, 'answer');
  const { id } = await call('view/connect', { mode: 'frames' });
  assert.deepEqual(await call('view/frame', { id, version: 0 }), {});
  await call('host/frame', { id, frame: 'bad' }, 400);
  await call('host/frame', { id, frame: frame1 });
  assert.deepEqual(await call('view/frame', { id, version: 0 }), { frame: frame1, version: 1 });
  assert.deepEqual(await call('view/frame', { id, version: 1 }), {});
  await call('host/frame', { id, frame: frame2 });
  assert.deepEqual(await call('view/frame', { id, version: 1 }), { frame: frame2, version: 2 });
  await call('view/chat', { question: 'frame one', frame: frame1 });
  await call('view/chat', { question: 'follow up', frame: frame1 });
  await call('view/chat', { question: 'switched frame', frame: frame2 });
  assert.equal(calls[1].frame, frame1);
  assert.equal(calls[1].history[1].content, 'answer to frame one');
  assert.equal(calls[2].frame, frame2);
  assert.equal(calls[2].history.length, 4);
  const pending = call('view/chat', { question: 'pending', frame: frame2 }, 410);
  while (calls.length < 4) await new Promise(resolve => setTimeout(resolve, 5));
  await call('view/chat', { question: 'concurrent', frame: frame2 }, 409);
  await call('host/stop');
  await pending;
  await call('view/status', {}, 410);
  await call('view/frame', { id, version: 0 }, 410);
  console.log('Pairing, authorisation, WebRTC signaling, Wi-Fi frame delivery, follow-ups, concurrent chat and stop verified.');
} finally {
  server.close();
}

assert.throws(() => createApp({ publicUrl: 'http://screenside.example' }), /HTTPS/);
assert.throws(() => createApp({ publicUrl: 'https://screenside.example', hostKey: 'abc' }), /HOST_KEY/);

const publicUrl = 'https://screenside.example';
const cloudKey = 'test-only-key-for-https-deployment-+01/=';
const cloud = createApp({ publicUrl, hostKey: cloudKey });
cloud.server.listen(0, '127.0.0.1');
await once(cloud.server, 'listening');
const proxy = 'http://127.0.0.1:' + cloud.server.address().port;
function proxyRequest(path, { method = 'GET', origin, auth, data } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(proxy + path, { method, headers: {
      Host: 'screenside.example', Origin: origin || publicUrl,
      'Content-Type': 'application/json', Authorization: 'Bearer ' + auth,
    } }, async res => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() });
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
    req.end(data === undefined ? undefined : JSON.stringify(data));
  });
}
async function cloudCall(path, data, status, auth, origin = publicUrl) {
  const response = await proxyRequest('/api/' + path, { method: 'POST', origin, auth, data });
  const result = JSON.parse(response.body);
  assert.equal(response.status, status, path + ' ' + JSON.stringify(result));
  return result;
}
try {
  assert.equal((await fetch(proxy + '/health')).status, 200);
  assert.equal((await fetch(proxy)).status, 403);
  assert.equal((await proxyRequest('/')).status, 200);
  await cloudCall('host/check', {}, 200, cloudKey);
  await cloudCall('host/check', {}, 403, 'wrong');
  await cloudCall('host/start', {}, 403, cloudKey, 'http://screenside.example');
  const { urls } = await cloudCall('host/start', {}, 200, cloudKey);
  assert.equal(new URL(urls[0]).origin, publicUrl);
  const invite = new URLSearchParams(new URL(urls[0]).hash.slice(1)).get('invite');
  const { viewer: phone } = await cloudCall('join', { invite }, 200);
  await cloudCall('view/connect', {}, 403, phone);
  await cloudCall('host/approve', {}, 200, cloudKey);
  assert.equal((await cloudCall('view/status', {}, 200, phone)).hosted, true);
  const { id } = await cloudCall('view/connect', { mode: 'rtc' }, 200, phone);
  assert.equal((await cloudCall('host/status', {}, 200, cloudKey)).offer.mode, 'frames');
  await cloudCall('host/frame', { id, frame: frame1 }, 200, cloudKey);
  assert.deepEqual(await cloudCall('view/frame', { id, version: 0 }, 200, phone), { frame: frame1, version: 1 });
  await cloudCall('view/chat', { question: 'hello', frame: frame1 }, 503, phone);
  await cloudCall('host/stop', {}, 200, cloudKey);
  await cloudCall('view/frame', { id, version: 0 }, 410, phone);
  console.log('Hosted configuration, HTTPS origin checks, host unlock, cloud preview and missing key handling verified.');
} finally {
  cloud.server.close();
}
