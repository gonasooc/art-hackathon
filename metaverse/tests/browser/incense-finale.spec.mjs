import {test,expect} from '@playwright/test';
import {mkdir,readFile} from 'node:fs/promises';

test('incense dissolves into the film; preview can pause, restore and replay',async({page})=>{
 test.setTimeout(120000);const errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
 await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=()=>{throw new Error('Finale preview must not open the camera');};});
 const source=await readFile(new URL('../../src/visual-inspector.js',import.meta.url),'utf8');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:source.replace('constructor(world){','constructor(world){window.__incenseWorld=world;')}));
 await page.goto('./?mode=inspect&car=07');const canvas=page.locator('#world');
 await expect(canvas).toHaveAttribute('data-finale','hidden');
 expect(await page.evaluate(()=>{const w=window.__incenseWorld,t=w.objects.targets.find(t=>t.id==='07-incense');w.scene.updateMatrixWorld(true);const p=t.aim.clone().project(w.camera);return w.objects.pick({valid:true,x:(p.x+1)/2,y:(1-p.y)/2},w.camera);})).toBe('07-incense');
 await page.locator('#visual-dissolve').click();
 await expect(page.locator('#incense-film-layer')).toBeVisible();
 await expect(canvas).toHaveAttribute('data-finale','blooming',{timeout:20000});
 await expect.poll(()=>page.locator('#incense-film').evaluate(v=>v.currentTime)).toBeGreaterThan(.1);
 await page.locator('#visual-animation').click();
 await expect(page.locator('#incense-film')).toHaveJSProperty('paused',true);
 const mediaTime=await page.locator('#incense-film').evaluate(v=>v.currentTime);
 const time=await canvas.getAttribute('data-finale-time');await page.waitForTimeout(250);await expect(canvas).toHaveAttribute('data-finale-time',time);expect(await page.locator('#incense-film').evaluate(v=>v.currentTime)).toBe(mediaTime);
 await page.locator('#visual-animation').click();await page.keyboard.press('KeyH');
 await mkdir(new URL('../../.cache/verification/',import.meta.url),{recursive:true});
 await page.screenshot({path:new URL('../../.cache/verification/incense-finale-bloom.png',import.meta.url).pathname});
 await expect(canvas).toHaveAttribute('data-finale','held',{timeout:25000});
 await expect(page.locator('#incense-film')).toHaveJSProperty('ended',true);
 await expect(page.locator('#incense-film-layer')).toHaveCSS('opacity','1');
 expect(await canvas.evaluate(c=>JSON.parse(c.dataset.objectState).find(t=>t.id==='07-incense').gone)).toBe(true);
 await page.screenshot({path:new URL('../../.cache/verification/incense-finale.png',import.meta.url).pathname});
 await expect(page.locator('body')).toHaveAttribute('data-phase','visual');await expect(page.locator('#ending')).toBeHidden();
 await page.keyboard.press('KeyH');await page.locator('#visual-restore').click();await expect(canvas).toHaveAttribute('data-finale','hidden');await expect(page.locator('#incense-film-layer')).toBeHidden();
 await page.locator('#visual-dissolve').click();await expect(canvas).toHaveAttribute('data-finale','held',{timeout:30000});
 await page.locator('#visual-room').selectOption('01');await expect(canvas).toHaveAttribute('data-finale','hidden');
 expect(errors).toEqual([]);
});

test('reduced motion gives a stationary final composition and short text fade',async({page})=>{
 const films=[];page.on('request',r=>{if(r.url().endsWith('incense-ending.mp4'))films.push(r.url());});
 await page.emulateMedia({reducedMotion:'reduce'});await page.goto('./?mode=inspect&car=07');
 const canvas=page.locator('#world');await page.locator('#visual-dissolve').click();
 await expect(canvas).toHaveAttribute('data-finale','held',{timeout:15000});
 await expect(page.locator('#incense-film-still')).toBeVisible();await expect(page.locator('#incense-film')).toBeHidden();expect(films).toEqual([]);
 const pose=await canvas.getAttribute('data-visual-pose');await page.waitForTimeout(300);await expect(canvas).toHaveAttribute('data-visual-pose',pose);
 await page.locator('#visual-restore').click();await expect(canvas).toHaveAttribute('data-finale','hidden');
});


test('a failed ending film falls back to smoke and can return to another room',async({page})=>{
 await page.route('**/assets/films/incense-ending.mp4',route=>route.abort());
 await page.goto('./?mode=inspect&car=07');
 await page.locator('#visual-dissolve').click();
 await expect(page.locator('#incense-film-layer')).toHaveAttribute('data-stage','fallback');
 await expect(page.locator('#incense-film-layer')).toBeHidden();
 await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:20000});
 await page.locator('#visual-room').selectOption('06');
 await expect(page.locator('#world')).toHaveAttribute('data-finale','hidden');
 await expect(page.locator('#incense-film')).toHaveJSProperty('paused',true);
});

test('ending film stops immediately when leaving the room mid-playback',async({page})=>{
 await page.goto('./?mode=inspect&car=07');await page.locator('#visual-dissolve').click();
 const video=page.locator('#incense-film');await expect.poll(()=>video.evaluate(v=>v.currentTime)).toBeGreaterThan(.2);
 await expect(video).toHaveJSProperty('muted',true);
 await page.locator('#visual-room').selectOption('06');
 await expect(page.locator('#incense-film-layer')).toBeHidden();await expect(video).toHaveJSProperty('paused',true);
 const time=await video.evaluate(v=>v.currentTime);await page.waitForTimeout(200);expect(await video.evaluate(v=>v.currentTime)).toBe(time);
});

test('the ending film never requests playback with its embedded audio',async({page})=>{
 await page.addInitScript(()=>{
  const play=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(){if(this.id==='incense-film'&&!this.muted)return Promise.reject(new DOMException('Denied','NotAllowedError'));return play.call(this);};
 });
 await page.goto('./?mode=inspect&car=07');await page.locator('#visual-dissolve').click();
 await expect(page.locator('#incense-film')).toHaveJSProperty('muted',true);
 await expect(page.locator('#incense-film-layer')).toHaveAttribute('data-stage','held',{timeout:15000});
});

test('the opening frame stays still through the fade and transition pause',async({page})=>{
 await page.goto('./?mode=inspect&car=07');
 const video=page.locator('#incense-film'),layer=page.locator('#incense-film-layer');
 await expect.poll(()=>video.evaluate(v=>v.readyState)).toBeGreaterThanOrEqual(2);
 await page.locator('#visual-dissolve').click();
 await expect(layer).toHaveAttribute('data-stage','transition');
 await expect.poll(()=>layer.evaluate(el=>Number(el.style.opacity))).toBeGreaterThan(.1);
 await page.locator('#visual-animation').click();
 await expect(video).toHaveJSProperty('paused',true);
 expect(await video.evaluate(v=>v.currentTime)).toBe(0);
 const opacity=await layer.evaluate(el=>Number(el.style.opacity));
 expect(opacity).toBeGreaterThan(0);expect(opacity).toBeLessThan(1);
 await mkdir(new URL('../../.cache/verification/',import.meta.url),{recursive:true});
 await page.screenshot({path:new URL('../../.cache/verification/incense-transition.png',import.meta.url).pathname});
 await page.waitForTimeout(250);expect(await layer.evaluate(el=>Number(el.style.opacity))).toBe(opacity);
 await page.locator('#visual-animation').click();
 await expect.poll(()=>video.evaluate(v=>v.currentTime)).toBeGreaterThan(.1);
 await expect(layer).toHaveCSS('opacity','1');
 await expect(video).toHaveJSProperty('muted',true);
});

// Reduced motion switched on while the film plays, before the last still has arrived (its response is held).
// Until the still has decoded the paused film frame stays on screen and the finale is not held; there is never a
// shown layer without a frame. Returns release(ok): ok=true lets the still arrive, ok=false fails its request.
async function reduceWhileFilmPlaysWithHeldStill(page){
 let held;const requested=new Promise(resolve=>held=resolve);
 await page.route('**/assets/films/incense-ending-last.png',route=>held(route));
 await page.goto('./?mode=inspect&car=07',{waitUntil:'domcontentloaded'});
 await expect(page.locator('body')).toHaveAttribute('data-carriage','07',{timeout:60000});
 const route=await requested;
 await page.evaluate(()=>{
  window.__emptyFrames=0;
  const layer=document.getElementById('incense-film-layer'),still=document.getElementById('incense-film-still'),video=document.getElementById('incense-film');
  const watch=()=>{
   const shown=!layer.hidden&&Number(layer.style.opacity||0)>0;
   const frame=(!still.hidden&&still.complete&&still.naturalWidth>0)||(!video.hidden&&video.readyState>=2);
   if(shown&&!frame)window.__emptyFrames++;
   requestAnimationFrame(watch);
  };requestAnimationFrame(watch);
 });
 await page.locator('#visual-dissolve').click();
 await expect.poll(()=>page.locator('#incense-film').evaluate(v=>v.currentTime),{timeout:30000}).toBeGreaterThan(.1);
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.waitForTimeout(1500);
 // Waiting for the still: the paused film frame is shown, the finale is not settled.
 await expect(page.locator('#world')).toHaveAttribute('data-finale','blooming');
 await expect(page.locator('#incense-film')).toBeVisible();await expect(page.locator('#incense-film')).toHaveJSProperty('paused',true);
 await expect(page.locator('#incense-film-still')).toBeHidden();
 return ok=>ok?route.continue():route.abort('internetdisconnected');
}

test('reduced motion switched on mid-film: a slow last still replaces the paused frame once it arrives',async({page})=>{
 test.setTimeout(90000);
 const release=await reduceWhileFilmPlaysWithHeldStill(page);await release(true);
 await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:20000});
 await expect(page.locator('#incense-film-still')).toBeVisible();await expect(page.locator('#incense-film')).toBeHidden();
 expect(await page.locator('#incense-film-still').evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
 await expect(page.locator('#incense-film-layer')).toHaveCSS('opacity','1');
 expect(await page.evaluate(()=>window.__emptyFrames)).toBe(0);
});

test('reduced motion switched on mid-film: a last still that fails falls back to the smoke lettering',async({page})=>{
 test.setTimeout(90000);
 const release=await reduceWhileFilmPlaysWithHeldStill(page);await release(false);
 await expect(page.locator('#incense-film-layer')).toHaveAttribute('data-stage','fallback');
 await expect(page.locator('#incense-film-layer')).toBeHidden();
 await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:20000});
 expect(await page.evaluate(()=>window.__emptyFrames)).toBe(0);
});

// The 3D fallback (smoke lettering): film failure, last-still failure and the 10s timeout all end here. The camera
// must frame both completed lines. The letters' positions are projected through the live camera; per line: points,
// points inside the view, and the pixel bounds.
const exposeIncenseWorld=async page=>{
 const source=await readFile(new URL('../../src/visual-inspector.js',import.meta.url),'utf8');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:source.replace('constructor(world){','constructor(world){window.__incenseWorld=world;')}));
};
const letterLines=page=>page.evaluate(()=>{
 const w=window.__incenseWorld,letters=w.finale.fallback.letters;w.scene.updateMatrixWorld(true);w.camera.updateMatrixWorld(true);
 const position=letters.geometry.attributes.position,v=letters.position.clone(),lines=[[],[]];
 // Local y: the first line is drawn from 2.42 up, the second from 1.55 (SmokeFinale); 2.25 lies between them.
 for(let i=0;i<position.count;i++){v.fromBufferAttribute(position,i);const line=v.y>=2.25?0:1;v.applyMatrix4(letters.matrixWorld).project(w.camera);lines[line].push([(v.x+1)/2*innerWidth,(1-v.y)/2*innerHeight,v.z]);}
 return lines.map(points=>({points:points.length,inside:points.filter(([x,y,z])=>x>=0&&x<=innerWidth&&y>=0&&y<=innerHeight&&z<1).length,
  left:Math.min(...points.map(p=>p[0])),right:Math.max(...points.map(p=>p[0])),top:Math.min(...points.map(p=>p[1])),bottom:Math.max(...points.map(p=>p[1]))}));
});
for(const [width,height] of [[1440,900],[900,540],[390,844]]){
 test(`the smoke-lettering fallback shows both completed lines inside a ${width}×${height} view`,async({page})=>{
  test.setTimeout(60000);await page.setViewportSize({width,height});
  await page.route('**/assets/films/incense-ending.mp4',route=>route.abort());await exposeIncenseWorld(page);
  await page.goto('./?mode=inspect&car=07');await expect(page.locator('body')).toHaveAttribute('data-carriage','07',{timeout:60000});
  await page.keyboard.press('Space');
  await expect(page.locator('#incense-film-layer')).toHaveAttribute('data-stage','fallback');
  await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:20000});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const lines=await letterLines(page);
  const camera=await page.evaluate(()=>{const w=window.__incenseWorld,c=w.camera,center=w.finale.fallback.bounds().getCenter(c.position.clone());return {position:c.position.toArray().map(v=>+v.toFixed(3)),lookAt:center.toArray().map(v=>+v.toFixed(3))};});
  console.log(JSON.stringify({width,height,camera,lines}));
  // Both lines whole, with a margin of 3% of the view on every side.
  for(const line of lines){
   expect(line.points).toBeGreaterThan(1000);expect(line.inside).toBe(line.points);
   expect(line.left).toBeGreaterThan(width*.03);expect(line.right).toBeLessThan(width*.97);
   expect(line.top).toBeGreaterThan(height*.03);expect(line.bottom).toBeLessThan(height*.97);
  }
  await page.keyboard.press('KeyH');await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await mkdir(new URL('../../.cache/verification/',import.meta.url),{recursive:true});
  await page.screenshot({path:new URL(`../../.cache/verification/incense-fallback-${width}x${height}.png`,import.meta.url).pathname});
 });
}

// A failure while the film is already playing: the camera turns from where it is to the fallback framing without
// a jump (largest per-frame move), and ends framing both lines.
test('a fallback that starts mid-film moves the camera on smoothly to frame the lettering',async({page})=>{
 test.setTimeout(60000);await page.setViewportSize({width:900,height:540});await exposeIncenseWorld(page);
 await page.goto('./?mode=inspect&car=07');await expect(page.locator('body')).toHaveAttribute('data-carriage','07',{timeout:60000});
 await page.keyboard.press('Space');
 await expect.poll(()=>page.locator('#incense-film').evaluate(v=>v.currentTime),{timeout:30000}).toBeGreaterThan(.3);
 await page.evaluate(()=>{
  const w=window.__incenseWorld,c=w.camera;window.__steps=[];let last=c.position.clone(),lastDir=c.getWorldDirection(c.position.clone());
  const watch=()=>{const dir=c.getWorldDirection(c.position.clone());window.__steps.push({move:c.position.distanceTo(last),turn:dir.angleTo(lastDir)});last=c.position.clone();lastDir=dir;if(window.__steps.length<600)requestAnimationFrame(watch);};
  w.finale.fail();requestAnimationFrame(watch);
 });
 await expect(page.locator('#incense-film-layer')).toHaveAttribute('data-stage','fallback');
 await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:20000});
 const steps=await page.evaluate(()=>window.__steps);
 // It moves (the film framing is not the fallback framing), spread over frames: no single frame takes a quarter
 // of the way (a cut would take all of it). Relative, so slow software frames do not decide it.
 const sum=key=>steps.reduce((total,step)=>total+step[key],0),largest=key=>Math.max(...steps.map(step=>step[key]));
 expect(sum('move')).toBeGreaterThan(.5);
 expect(largest('move')).toBeLessThan(sum('move')*.25);expect(largest('turn')).toBeLessThan(Math.max(sum('turn')*.25,.01));
 for(const line of await letterLines(page))expect(line.inside).toBe(line.points);
});


// Every world.render() call, wrapped from the test: the frame's dt, the reduced-motion setting it read, and the pose
// it drew. Once the fallback frames given so far add up to window.__freezeAt seconds, window.__freezeFallback is set
// and renders get dt=0 (the turn's clock stands still) until the test clears it, so a test can act at a known point
// of the turn. Moves are compared with dt: the turn may not jump between two rendered frames.
const recordRenders=page=>page.evaluate(()=>{
 const w=window.__incenseWorld,c=w.camera,render=w.render;window.__renders=[];let fallbackClock=0;
 w.render=function(dt){
  const reduced=w.motionPreference.matches,stage=document.getElementById('incense-film-layer').dataset.stage;
  if(stage==='fallback'&&window.__freezeAt!==undefined&&fallbackClock>=window.__freezeAt){window.__freezeFallback=true;window.__freezeAt=undefined;}
  if(stage==='fallback'&&!window.__freezeFallback)fallbackClock+=dt;
  const result=render.call(this,window.__freezeFallback&&stage==='fallback'?0:dt);
  if(w.finale.active)window.__renders.push({dt:window.__freezeFallback&&stage==='fallback'?0:dt,reduced,stage,position:c.position.toArray(),quaternion:c.quaternion.toArray(),
   target:stage==='fallback'?w.fallbackView().position.toArray():null,width:innerWidth});
  return result;
 };
});
const steps=renders=>renders.slice(1).map((r,i)=>{const a=renders[i].position,b=r.position;return {...r,move:Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])};});
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const startFallbackMidFilm=async(page,{width,height,freezeAt})=>{
 await page.setViewportSize({width,height});await exposeIncenseWorld(page);
 await page.goto('./?mode=inspect&car=07');await expect(page.locator('body')).toHaveAttribute('data-carriage','07',{timeout:60000});
 await page.keyboard.press('Space');
 await expect.poll(()=>page.locator('#incense-film').evaluate(v=>v.currentTime),{timeout:30000}).toBeGreaterThan(.3);
 await recordRenders(page);await page.evaluate(freezeAt=>{window.__freezeAt=freezeAt;window.__incenseWorld.finale.fail();},freezeAt);
 await expect(page.locator('#incense-film-layer')).toHaveAttribute('data-stage','fallback');
};

// A window resized during the fallback turn (900×540 → 390×844): the turn goes on from the pose last drawn to the
// new framing over the time that is left. Before the fix it applied the elapsed part of the turn to the new target
// at once (4.25m in one frame).
test('a window resized during the fallback turn continues from the drawn pose to the new framing',async({page})=>{
 test.setTimeout(90000);await startFallbackMidFilm(page,{width:900,height:540,freezeAt:1});
 // About half way through the 2.2s turn the wrapper stops its clock; resize, and let a few dt=0 frames draw.
 await expect.poll(()=>page.evaluate(()=>window.__freezeFallback===true),{timeout:20000,intervals:[50]}).toBe(true);
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 await page.setViewportSize({width:390,height:844});
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
 await page.evaluate(()=>{window.__freezeFallback=false;});
 await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:20000});
 await expect.poll(()=>page.evaluate(()=>{const r=window.__renders.at(-1);return Math.hypot(...r.position.map((v,i)=>v-r.target[i]));}),{timeout:10000}).toBeLessThan(1e-3);
 const renders=await page.evaluate(()=>window.__renders.filter(r=>r.stage==='fallback')),all=steps(renders);
 const before=all.filter(s=>s.width===900),after=all.filter(s=>s.width===390);
 const speed=s=>s.move/Math.max(s.dt,1e-3),rest=after.reduce((t,s)=>t+s.move,0);
 // The turn's clock: 2.2s, of which this much had run before the resize.
 const left=2.2-renders.filter(r=>r.width===900).reduce((t,r)=>t+r.dt,0);
 console.log(JSON.stringify({frames:all.length,left,beforeLargest:Math.max(...before.map(s=>s.move)),afterLargest:Math.max(...after.map(s=>s.move)),afterTotal:rest,
  largestSpeedBefore:Math.max(...before.filter(s=>s.dt>0).map(speed)),largestSpeedAfter:Math.max(...after.filter(s=>s.dt>0).map(speed)),largestStill:Math.max(0,...all.filter(s=>s.dt===0).map(s=>s.move))}));
 // A frame whose clock stood still does not move the camera (the old resize jumped 4.25m on such a frame). The
 // other frames move no faster than the eased turn can: 1.5× the mean speed over the way and time left (+10%).
 for(const s of all.filter(s=>s.dt===0))expect(s.move).toBeLessThan(1e-4);
 expect(left).toBeGreaterThan(.5);expect(rest).toBeGreaterThan(2);
 for(const s of after.filter(s=>s.dt>0))expect(speed(s)).toBeLessThan(1.65*rest/left);
 expect(Math.max(...after.map(s=>s.move))).toBeLessThan(rest*.25);
 for(const line of await letterLines(page)){expect(line.inside).toBe(line.points);expect(line.top).toBeGreaterThan(844*.03);expect(line.bottom).toBeLessThan(844*.97);expect(line.left).toBeGreaterThan(390*.03);expect(line.right).toBeLessThan(390*.97);}
});

// Reduced motion switched on during the fallback turn: the first render that reads the new setting draws the
// target pose, and the camera stays there. Before the fix the turn went on for about 1.8s.
test('reduced motion switched on during the fallback turn puts the camera on the framing at the next render',async({page})=>{
 test.setTimeout(90000);await startFallbackMidFilm(page,{width:900,height:540});
 await expect.poll(()=>page.evaluate(()=>window.__renders.filter(r=>r.stage==='fallback').reduce((t,r)=>t+r.dt,0)),{timeout:20000,intervals:[50]}).toBeGreaterThan(.35);
 await page.emulateMedia({reducedMotion:'reduce'});
 await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:20000});
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const renders=await page.evaluate(()=>window.__renders.filter(r=>r.stage==='fallback'));
 const first=renders.findIndex(r=>r.reduced);expect(first).toBeGreaterThan(0);
 const moving=renders.slice(0,first);expect(distance(moving[0].position,moving.at(-1).position)).toBeGreaterThan(.05);
 const settled=renders.slice(first).map(r=>distance(r.position,r.target));
 console.log(JSON.stringify({first,beforeSwitch:distance(renders[first-1].position,renders[first-1].target),settled:Math.max(...settled),after:renders.length-first}));
 expect(Math.max(...settled)).toBeLessThan(1e-4);
 for(const line of await letterLines(page))expect(line.inside).toBe(line.points);
});

// The inspector takes the camera once a key moves it: a resize after that only updates the aspect and keeps the
// viewer where they moved (README: the manual position is kept). Before the fix it went back to the framing.
test('a manual move after the fallback settles survives a resize',async({page})=>{
 test.setTimeout(60000);await page.setViewportSize({width:900,height:540});
 await page.route('**/assets/films/incense-ending.mp4',route=>route.abort());await exposeIncenseWorld(page);
 await page.goto('./?mode=inspect&car=07');await expect(page.locator('body')).toHaveAttribute('data-carriage','07',{timeout:60000});
 await page.keyboard.press('Space');await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:20000});
 await expect.poll(()=>page.evaluate(()=>{const w=window.__incenseWorld;return w.camera.position.distanceTo(w.fallbackView().position);}),{timeout:10000}).toBeLessThan(1e-3);
 await page.keyboard.down('KeyD');await page.waitForTimeout(400);await page.keyboard.up('KeyD');
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const moved=await page.evaluate(()=>window.__incenseWorld.camera.position.toArray());
 expect(await page.evaluate(()=>{const w=window.__incenseWorld;return w.camera.position.distanceTo(w.fallbackView().position);})).toBeGreaterThan(.3);
 await page.setViewportSize({width:930,height:558});
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
 const after=await page.evaluate(()=>({position:window.__incenseWorld.camera.position.toArray(),aspect:window.__incenseWorld.camera.aspect}));
 console.log(JSON.stringify({moved,after}));
 expect(distance(after.position,moved)).toBeLessThan(1e-6);expect(after.aspect).toBeCloseTo(930/558,5);
 // Dragging to look around takes the camera the same way: the turned view stays, also through another resize.
 const direction=()=>page.evaluate(()=>window.__incenseWorld.camera.getWorldDirection(window.__incenseWorld.camera.position.clone()).toArray());
 const look=await direction();
 // Hide the tool panel (H) so the drag lands on the canvas, and check that it does.
 await page.keyboard.press('KeyH');await page.evaluate(()=>new Promise(r=>requestAnimationFrame(r)));
 expect(await page.evaluate(()=>document.elementFromPoint(465,279)?.id)).toBe('world');
 await page.mouse.move(465,279);await page.mouse.down();await page.mouse.move(565,259,{steps:5});await page.mouse.up();
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const turned=await direction();expect(distance(turned,look)).toBeGreaterThan(.05);
 await page.setViewportSize({width:900,height:540});
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
 expect(distance(await direction(),turned)).toBeLessThan(1e-6);
 expect(distance(await page.evaluate(()=>window.__incenseWorld.camera.position.toArray()),moved)).toBeLessThan(1e-6);
});

// The film and last-still paths end on the film's camera, unchanged by the fallback work: (-6.08, 2.19, centerZ)
// looking at (-9, 2.111, centerZ), 48°.
for(const reduced of [false,true]){
 test(`the ${reduced?'last-still':'film'} path ends on the film camera`,async({page})=>{
  test.setTimeout(60000);await page.setViewportSize({width:900,height:540});
  if(reduced)await page.emulateMedia({reducedMotion:'reduce'});await exposeIncenseWorld(page);
  await page.goto('./?mode=inspect&car=07');await expect(page.locator('body')).toHaveAttribute('data-carriage','07',{timeout:60000});
  await page.keyboard.press('Space');
  await expect(page.locator('#incense-film-layer')).toHaveAttribute('data-stage','held',{timeout:30000});
  await expect(page.locator('#world')).toHaveAttribute('data-finale','held',{timeout:30000});
  const pose=await page.evaluate(()=>{const w=window.__incenseWorld,c=w.camera,T=c.position.constructor;const z=w.finale.fallback.group.position.z;
   const look=c.clone();look.position.set(-6.08,2.19,c.position.z);look.lookAt(new T(-9,2.111,c.position.z));
   return {position:c.position.toArray(),fov:c.fov,angle:c.quaternion.angleTo(look.quaternion)};});
  console.log(JSON.stringify(pose));
  expect(pose.position[0]).toBeCloseTo(-6.08,5);expect(pose.position[1]).toBeCloseTo(2.19,5);expect(pose.position[2]).toBeCloseTo(-7.9,5);
  expect(pose.fov).toBe(48);expect(pose.angle).toBeLessThan(1e-5);
 });
}
