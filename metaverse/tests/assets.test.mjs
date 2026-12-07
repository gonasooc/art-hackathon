import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { AUDIO_FILES, audioURL } from '../src/journey-audio.js';
const root=new URL('../',import.meta.url);

test('every pinned asset exists and matches the deployment manifest',async()=>{
  const manifest=JSON.parse(await readFile(new URL('assets/manifest.json',root),'utf8'));
  assert.equal(manifest.three,'0.187.0');assert.equal(manifest.mediapipe,'1.2.2');
  for(const [file,expected] of Object.entries(manifest.files)){
    const buffer=await readFile(new URL(file,root));assert.equal(buffer.length,expected.bytes,file);
    assert.equal(createHash('sha256').update(buffer).digest('hex'),expected.sha256,file);
  }
  const ending=await readFile(new URL('assets/films/incense-ending.mp4',root));
  assert.ok(ending.includes(Buffer.from('vide')));assert.ok(!ending.includes(Buffer.from('soun')));
  for(const name of ['resonance','afterimage']){
    const film=await readFile(new URL(`assets/films/${name}.mp4`,root));
    assert.ok(film.includes(Buffer.from('vide')));assert.ok(film.includes(Buffer.from('soun')),'film must contain a real audio track');
  }
});

// The journey creates its clips only on entry, so check the whole list of files it uses, not created elements.
test('every sound the journey uses has a nonempty entry in the deployment manifest', async () => {
  const manifest = JSON.parse(await readFile(new URL('assets/manifest.json', root), 'utf8'));
  const files = Object.values(AUDIO_FILES);
  assert.deepEqual(Object.keys(manifest.files).filter(file=>file.startsWith('assets/audio/')).sort(),files.map(name=>'assets/audio/'+name).sort());
  assert.ok(files.every(file=>!file.endsWith('.wav')));
  assert.equal(files.length, 12);assert.equal(new Set(files).size, 12);
  for (const file of files) {
    const url = new URL(audioURL(file));
    assert.ok(url.href.startsWith(root.href), url.href);
    const relative = decodeURIComponent(url.href.slice(root.href.length));
    assert.ok(manifest.files[relative]?.bytes > 0, `Missing journey audio: ${relative}`);
  }
});
