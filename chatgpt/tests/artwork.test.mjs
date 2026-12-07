import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, access, cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { scenes, sceneAt, DURATION, progressAt } from '../src/timeline.js';
import { materials, resultOrder, imageSources } from '../src/resources.js';
import { portfolio } from '../src/portfolio-data.js';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('one continuous sequence leads from waiting through process to five individual results', () => {
  assert.equal(scenes[0].type, 'wait');
  assert.equal(scenes[0].start, 0);
  for (let i = 0; i < scenes.length; i++) {
    assert.ok(scenes[i].end > scenes[i].start);
    if (i > 0) assert.equal(scenes[i - 1].end, scenes[i].start, `gap at ${scenes[i].id}`);
    assert.equal(sceneAt(scenes[i].start).id, scenes[i].id);
  }
  assert.equal(scenes.at(-1).end, DURATION);
  const results = scenes.filter(s => s.type === 'result');
  assert.deepEqual(results.map(s => s.material), resultOrder);
  assert.equal(new Set(results.map(s => s.material)).size, 5);
  assert.ok(results[0].start >= 25 && results[0].start <= 35);
  for (const result of results) {
    assert.ok(scenes.some(s => s.type === 'process' && s.material === result.material && s.start < result.start));
  }
  assert.equal(sceneAt(DURATION).type, 'credits');
  assert.equal(sceneAt(-5).type, 'wait');
  assert.equal(progressAt(100, scenes[0]), 1);
});

test('all visual assets exist and each sample pair has a distinct study and result', async () => {
  assert.equal(Object.values(materials).filter(m => m.kind === 'real').length, 1);
  assert.equal(Object.values(materials).filter(m => m.kind === 'sample').length, 4);
  for (const src of imageSources) await access(path.join(root, src));
  for (const id of ['stage', 'paint', 'fashion']) {
    const m = materials[id];
    assert.notEqual(m.study, m.image);
    assert.ok(m.provenance.includes('가상'));
    for (const src of [m.study, m.image]) {
      const svg = await readFile(path.join(root, src), 'utf8');
      assert.match(svg, /<svg\b/);
      assert.doesNotMatch(svg, /<script\b|https?:\/\/(?!www\.w3\.org)/);
    }
  }
});

test('real code excerpts and portfolio image are byte-faithful to the selected original', async t => {
  const source = '/Users/gonasooc/Desktop/gonasoo.dev/repositories/my_portfolio';
  try { await access(source); } catch { t.skip('Original repository unavailable on this machine'); return; }
  for (const fragment of portfolio.fragments) {
    const original = (await readFile(path.join(source, fragment.file), 'utf8')).split(/\r?\n/);
    const count = fragment.text.split('\n').length;
    assert.equal(original.slice(fragment.startLine - 1, fragment.startLine - 1 + count).join('\n'), fragment.text);
  }
  assert.deepEqual(await readFile(path.join(root, portfolio.image)), await readFile(path.join(source, 'images/mockup/my_mockup.png')));
  assert.match(portfolio.provenance, /수정 이력은 사용하지/);
});

test('standalone deliverable matches a clean build and embeds its code, styles and art without a server', async t => {
  const clean = await mkdtemp(path.join(tmpdir(), 'ddalkkak-build-'));
  t.after(() => rm(clean, { recursive: true, force: true }));
  await cp(root, clean, {
    recursive: true,
    filter: file => !['dist', 'docs', 'tests', 'node_modules', '.cache', '.git'].includes(path.relative(root, file).split(path.sep)[0]),
  });
  execFileSync(process.execPath, ['scripts/build-standalone.mjs'], { cwd: clean });
  const expected = await readFile(path.join(clean, 'dist/딸깍.html'), 'utf8');
  const html = await readFile(path.join(root, 'dist/딸깍.html'), 'utf8');
  assert.ok(html === expected, 'dist/딸깍.html is stale. Run npm run build in chatgpt/.');
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc=|<link\b[^>]*rel="stylesheet"|['"]\.?\/public\/assets\//);
  assert.match(html, /data:image\/png;base64,/);
  assert.match(html, /data:image\/svg\+xml;base64,/);
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(script, 'the inline module is present');
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: script[1] });
  assert.doesNotMatch(html, /^import .+ from /m);
});

test('the viewer enters through a familiar chat composer without exhibition tool labels', async () => {
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /id="prompt-input"[^>]*>딸깍으로 만들어줘<\/textarea>/);
  assert.match(html, /id="composer-form"/);
  assert.match(html, /id="conversation"/);
  assert.match(html, /id="chat-stop-button"/);
  assert.doesNotMatch(html, /id="(?:chapters-button|about-button)"|<footer class="chat-footer"/);
});

test('every element the application looks up by id exists in index.html', async () => {
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  const app = await readFile(path.join(root, 'src/app.js'), 'utf8');
  const ids = [...new Set([...app.matchAll(/\$\('#([\w-]+)'\)/g)].map(match => match[1]))];
  assert.ok(ids.length > 20);
  const missing = ids.filter(id => !new RegExp(`\\bid="${id}"`).test(html));
  assert.deepEqual(missing, []);
});

test('the paused full-screen controls are native buttons with accessible names inside the player', async () => {
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  const player = html.match(/<section id="player"[\s\S]*?<\/section>/)?.[0];
  assert.ok(player, 'the player section exists');
  const transport = player.match(/<div class="transport">([\s\S]*?)<\/div>\s*<\/section>|<div class="transport">([\s\S]*)$/)?.[0] || '';
  const button = id => transport.match(new RegExp(`<button\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</button>`));
  const name = match => {
    const label = match[0].match(/aria-label="([^"]+)"/)?.[1];
    return (label || match[1].replace(/<[^>]+aria-hidden="true"[^>]*>[\s\S]*?<\/[^>]+>/g, '').replace(/<[^>]+>/g, '')).trim();
  };
  for (const [id, expected] of [['play-button', '일시정지'], ['restart-button', '처음부터 다시 재생'], ['exit-presentation-button', '대화로 돌아가기']]) {
    const match = button(id);
    assert.ok(match, `#${id} is a <button> in the player's transport`);
    assert.match(match[0], /type="button"/);
    assert.equal(name(match), expected);
  }
});
