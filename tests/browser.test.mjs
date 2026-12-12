import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { serveLocal } from '../tools/serve.mjs';
import { openChromium } from './chromium.mjs';

let site;
let browser;

before(async () => {
  site = await serveLocal();
  browser = await openChromium();
  await browser.visit(site.url);
  console.log(`Browser: ${browser.version}`);
});

after(async () => {
  await browser?.close();
  await site?.close();
});

async function launch() {
  await browser.click('#launch');
  return browser.waitFor(`(() => {
    const state = document.querySelector('#run-state')?.dataset.state;
    return state && state !== 'loading' ? state : false;
  })()`);
}

test('the atlas initializes native modules and renders computed publication material', async () => {
  assert.equal(await launch(), 'ready');
  const heading = await browser.evaluate('document.querySelector("iframe").contentDocument.querySelector("h1").textContent');
  assert.equal(heading, '港湾观测小刊');
  const lines = await browser.evaluate('document.querySelector("iframe").contentDocument.querySelectorAll("polyline").length');
  assert.equal(lines, 4);
  assert.ok(browser.requests.some(request => request.url.endsWith('/lab/editorial/chart.mjs')));
  assert.ok(browser.requests.some(request => request.url.endsWith('/samples/harbor.json')));
  await browser.click('#tab-inspect');
  const requests = await browser.evaluate('document.querySelector("#requests").innerText');
  assert.match(requests, /chart\.mjs/);
  assert.match(requests, /harbor\.json/);
  await browser.click('#tab-observation');
  assert.match(await browser.evaluate('document.querySelector("#coverage-table").innerText'), /摘要分栏/);
});

test('the real directory renders a station selection and publishes a reviewable edition', async () => {
  await browser.click('#tab-run');
  await browser.form('#scenario', 'desk');
  assert.equal(await launch(), 'ready');
  await browser.waitFor(`!document.querySelector('iframe').contentDocument.querySelector('[data-reading-code]')?.disabled`);
  await browser.evaluate(`document.querySelector('iframe').contentDocument.querySelector('[data-reading-code]').click()`);
  const reading = await browser.evaluate(`document.querySelector('iframe').contentDocument.querySelector('[data-reading-output]').textContent`);
  assert.match(reading, /条，最近/);
  await browser.evaluate(`HTMLAnchorElement.prototype.click = function () {};`);
  await browser.click('#tab-handoff');
  await browser.click('#publish');
  await browser.click('#tab-ledger');
  assert.match(await browser.evaluate('document.querySelector("#register-table").innerText'), /港湾观测小刊/);
  assert.match(await browser.evaluate('document.querySelector("#proof-status").innerText'), /可在本机会话复核/);
});

test('an unavailable supplement records an actual failed import', async () => {
  await browser.click('#tab-run');
  await browser.form('#scenario', 'supplement');
  await browser.form('#appendixSource', 'missing');
  assert.equal(await launch(), 'failed');
  assert.match(await browser.evaluate('document.querySelector("iframe").contentDocument.querySelector("h1").innerText'),
    /出版组件未启动/);
  await browser.click('#tab-handoff');
  assert.equal(await browser.evaluate('document.querySelector("#publish").disabled'), true);
  assert.match(await browser.evaluate('document.querySelector("#publish-result").innerText'), /扩展附录资料缺席/);
  assert.deepEqual(browser.errors, []);
});

test('an archived atlas run replays its waits and budgets in an empty session', async () => {
  await browser.click('#tab-run');
  await browser.form('#scenario', 'atlas');
  await browser.form('#collection', 'upland');
  await browser.form('#extraDelay', '260');
  await browser.form('#publicationLimit', '60');
  assert.equal(await launch(), 'ready');
  await browser.click('#tab-handoff');
  assert.match(await browser.evaluate('document.querySelector("#publish-result").innerText'), /刊发暂缓/);

  await browser.evaluate(`(() => {
    window.__recordBlob = null;
    URL.createObjectURL = blob => { window.__recordBlob = blob; return 'blob:captured'; };
    HTMLAnchorElement.prototype.click = function () {};
  })()`);
  await browser.click('#save-record');
  const record = await browser.evaluate('window.__recordBlob.text()');
  const saved = JSON.parse(record);
  assert.deepEqual(saved.source.settings, {
    scenario: 'atlas', collection: 'upland', adjustment: 'chart',
    extraDelay: 260, publicationLimit: 60, deadline: 1600, appendixSource: 'available',
  });
  assert.equal(saved.observation.verdict.allowed, false);

  await browser.evaluate('localStorage.clear()');
  await browser.visit(site.url);
  await browser.click('#tab-run');
  await browser.form('#publicationLimit', '600');
  await browser.click('#tab-handoff');
  await browser.evaluate(`(() => {
    const input = document.querySelector('#import-record');
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(record)}], 'record.json', { type: 'application/json' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await browser.waitFor('Boolean(document.querySelector("#record-readability"))');
  assert.match(await browser.evaluate('document.querySelector("#record-readability").innerText'), /原设置齐全/);
  assert.match(await browser.evaluate('document.querySelector("#publish-result").innerText'), /刊发预算满足/);
  assert.match(await browser.evaluate('document.querySelector(".details-list").innerText'),
    /原刊发判定[\s\S]*刊发暂缓[\s\S]*同启动时间按现行预算[\s\S]*刊发预算满足/);

  await browser.click('#replay-run');
  assert.equal(await browser.waitFor(`(() => {
    const state = document.querySelector('#run-state')?.dataset.state;
    return state && state !== 'loading' ? state : false;
  })()`), 'ready');
  await browser.click('#tab-handoff');
  assert.match(await browser.evaluate('document.querySelector("#replay-status").innerText'), /旧判定：刊发暂缓/);
  assert.match(await browser.evaluate('document.querySelector("#replay-time").innerText'),
    /同一启动时间.*600 ms 预算下刊发预算满足/);
  const table = await browser.evaluate('document.querySelector("#replay-table").innerText');
  assert.match(table, /旧记录/);
  assert.match(table, /复演/);
  assert.match(table, /丘陵观测小刊/);
  const replaySetup = await browser.evaluate(
    '[...document.querySelectorAll("#replay-table tbody tr")].map(row => row.children[4].innerText)');
  assert.deepEqual(replaySetup, ['60 ms', '600 ms']);
  assert.deepEqual(browser.errors, []);
});

