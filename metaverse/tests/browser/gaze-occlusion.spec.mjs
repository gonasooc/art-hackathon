import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

// Gaze occlusion in the product pick (src/occlusion.js through MemoryObjects.pick): a target hidden behind an
// opaque, visible scene mesh is not selected. Aims come from one place, the rooms list of objects.spec.mjs.
const objectsSpec=await readFile(new URL('./objects.spec.mjs',import.meta.url),'utf8');
const roomsSource=objectsSpec.match(/const rooms=(\[[\s\S]*?\n \]);/)?.[1];
const rooms=new Function(`return ${roomsSource}`)();

async function open(page,viewport){
 await page.setViewportSize(viewport);
 const source=await readFile(new URL('../../src/visual-inspector.js',import.meta.url),'utf8');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:source.replace('constructor(world){','constructor(world){window.__inspector=this;')}));
 await page.goto('./?mode=inspect&car=01');
 await expect(page.locator('#world')).toHaveAttribute('data-assets','ready',{timeout:90000});
}
async function enter(page,car){
 await page.locator('#visual-room').selectOption(car);
 await expect(page.locator('body')).toHaveAttribute('data-carriage',car,{timeout:90000});
}
// For every target of the carriage, at its aim's screen point: the product pick, and the first surface of the
// whole scene (every visible Mesh, face material that occludes; three's raycast, not the product's index).
const probe=(page,car,portrait)=>page.evaluate(async({car,portrait})=>{
 const T=await import('./vendor/three/three.module.js'),{occludes}=await import('./src/occlusion.js');
 const w=window.__inspector.world;w.align(car,portrait);w.alignProgress(1);w.scene.updateMatrixWorld(true);w.camera.updateMatrixWorld(true);
 const owner=new Map();for(const t of w.objects.targets)for(const part of t.parts)part.traverse(n=>owner.set(n,t.id));
 const meshes=[];w.scene.traverseVisible(n=>{if(n.isMesh)meshes.push(n);});
 const ray=new T.Raycaster();
 return w.objects.targets.filter(t=>t.car===car).map(t=>{
  const p=t.aim.clone().project(w.camera),gaze={valid:true,x:(p.x+1)/2,y:(1-p.y)/2};
  ray.setFromCamera(new T.Vector2(p.x,p.y),w.camera);
  const first=ray.intersectObjects(meshes,false).find(h=>occludes(Array.isArray(h.object.material)?h.object.material[h.face.materialIndex]:h.object.material));
  return {id:t.id,aim:t.aim.toArray(),onScreen:Math.abs(p.x)<=1&&Math.abs(p.y)<=1,pick:w.objects.pick(gaze,w.camera),
   first:first?(owner.get(first.object)??first.object.name):null,firstM:first?.distance??null,
   occluders:w.objects.occlusion?.car===car};
 });
},{car,portrait});

for(const [label,viewport,portrait,cars] of [
 ['landscape 1440×900',{width:1440,height:900},false,['01','02','03','04','05','06','07']],
 ['portrait 390×844',{width:390,height:844},true,['01','02','03','04','05','06']],
 ['portrait 320×844',{width:320,height:844},true,['01','02','03','04','05','06']],
]){
 test(`${label}: at every aim the product pick and the whole scene's first surface are the target itself`,async({page})=>{
  test.setTimeout(300000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await open(page,viewport);const seen=[];
  for(const car of cars){
   await enter(page,car);
   const rows=await probe(page,car,portrait),expected=rooms.find(([id])=>id===car)[1];
   expect(rows.map(r=>r.id).sort()).toEqual(expected.map(([id])=>id).sort());
   for(const r of rows){
    const aim=expected.find(([id])=>id===r.id)[1];
    // rooms keeps aims to the millimetre (06-halo is computed from the halo mesh).
    r.aim.forEach((v,i)=>expect(v,`${r.id} aim matches objects.spec rooms`).toBeCloseTo(aim[i],3));
    expect(r.occluders,`${car} occluders are set for the active carriage`).toBe(true);
    expect(r.onScreen,r.id).toBe(true);
    // In portrait the swing's aim is behind the slide, another target (an order among targets, kept as is):
    // the product picks the slide, and the slide is also the scene's first surface there, under 6m.
    if(portrait&&r.id==='03-swing'){expect(r.pick).toBe('03-slide');expect(r.first).toBe('03-slide');expect(r.firstM).toBeLessThan(6);continue;}
    expect(r.pick,`${label} pick at ${r.id}`).toBe(r.id);
    expect(r.first,`${label} first surface at ${r.id}`).toBe(r.id);
    expect(r.firstM).toBeLessThan(6);
    seen.push(r.id);
   }
  }
  expect(seen.length).toBe(portrait?15:17);
  expect(errors).toEqual([]);
 });
}

test('a target behind an opaque mesh is not selected; a see-through one does not hide it',async({page})=>{
 test.setTimeout(120000);
 await open(page,{width:1440,height:900});await enter(page,'02');
 const result=await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js'),w=window.__inspector.world,objects=w.objects;
  w.align('02',false);w.alignProgress(1);w.scene.updateMatrixWorld(true);w.camera.updateMatrixWorld(true);
  const target=objects.targets.find(t=>t.id==='02-mural'),p=target.aim.clone().project(w.camera),gaze={valid:true,x:(p.x+1)/2,y:(1-p.y)/2};
  // A test-only box halfway between the eye and the mural aim, added to the carriage group (not a product path).
  const blocker=new T.Mesh(new T.BoxGeometry(.4,.4,.4),new T.MeshStandardMaterial());
  blocker.position.lerpVectors(w.camera.position,target.aim,.5);
  const group=w.extraCarriages.get('02').group,states={};
  states.before=objects.pick(gaze,w.camera);
  group.add(blocker);w.setCar('02');w.camera.updateMatrixWorld(true);
  states.opaque=objects.pick(gaze,w.camera);states.focusedAfterOpaque=objects.focusedId;
  blocker.material.transparent=true;blocker.material.opacity=.5;w.setCar('02');
  states.seeThrough=objects.pick(gaze,w.camera);
  blocker.material.transparent=false;blocker.material.opacity=1;w.setCar('02');
  states.opaqueAgain=objects.pick(gaze,w.camera);
  group.remove(blocker);w.setCar('02');
  states.removed=objects.pick(gaze,w.camera);
  return states;
 });
 expect(result).toEqual({before:'02-mural',opaque:null,focusedAfterOpaque:null,seeThrough:'02-mural',opaqueAgain:null,removed:'02-mural'});
});

test('05 pick stays cheap with occlusion; the background download in 04 builds no index, entering 05 does',async({page},testInfo)=>{
 test.setTimeout(180000);
 await open(page,{width:1440,height:900});await enter(page,'04');
 // Whenever the 04 background download finishes, it only loads and registers 05: no occlusion or pick index of 05
 // is built while 04 is viewed. Entering 05 builds them (setCar, the carriage was already registered).
 await page.waitForFunction(()=>window.__inspector.world.extraCarriages.get('05').registered===true,null,{timeout:90000});
 const prefetched=await page.evaluate(()=>{const w=window.__inspector.world;return {occlusion:w.occlusion.has('05'),index:Boolean(w.objects.indexes?.has('05')),active:w.activeCar};});
 expect(prefetched).toEqual({occlusion:false,index:false,active:'04'});
 await enter(page,'05');
 const result=await page.evaluate(()=>{
  const w=window.__inspector.world,objects=w.objects,camera=w.camera;
  w.align('05',false);w.alignProgress(1);w.scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);
  const times=[],call=(x,y)=>{const g={valid:true,x:x/innerWidth,y:y/innerHeight},t=performance.now();objects.pick(g,camera);times.push(performance.now()-t);};
  for(const t of objects.targets.filter(t=>t.car==='05')){
   const p=t.aim.clone().project(camera),cx=(p.x+1)*innerWidth/2,cy=(1-p.y)*innerHeight/2;
   for(let y=-60;y<=60;y+=4)for(let x=-60;x<=60;x+=4)call(cx+x,cy+y);
  }
  let seed=7;const r=()=>(seed=(seed*16807)%2147483647)/2147483647;
  for(let i=0;i<200;i++)call(r()*innerWidth,r()*innerHeight);
  times.sort((a,b)=>a-b);const entry=w.occlusion.get('05');
  return {samples:times.length,median:times[Math.floor(times.length/2)],p95:times[Math.floor(times.length*.95)],max:times.at(-1),
   prepareMs:entry.ms,meshes:entry.occluders.meshes.length,leaves:entry.occluders.leafCount,set:objects.occlusion?.occluders===entry.occluders,index:objects.indexes.has('05')};
 });
 for(const [type,description] of Object.entries({'pick-ms':`median ${result.median.toFixed(2)} / p95 ${result.p95.toFixed(2)} / max ${result.max.toFixed(2)} (${result.samples} samples)`,'occlusion-prepare-ms':`${result.prepareMs.toFixed(1)} (${result.meshes} meshes, ${result.leaves} leaves)`}))testInfo.annotations.push({type,description});
 console.log(JSON.stringify(result));
 expect(result.index).toBe(true);expect(result.set).toBe(true);expect(result.meshes).toBeGreaterThan(20);
 // Generous bound (software-rendered headless, shared CI machines); the target is median 2ms and p95 8ms.
 expect(result.p95).toBeLessThan(16);
});

test('a carriage that was still loading gets its occlusion while the loading wait is on, after that screen painted',async({page})=>{
 test.setTimeout(180000);
 // The GLB response is held, so the order does not depend on how fast the download is.
 let release;const gate=new Promise(resolve=>release=resolve);
 await page.route('**/assets/models/forest.glb',async route=>{await gate;await route.continue();});
 await open(page,{width:1440,height:900});await enter(page,'04');
 await page.evaluate(()=>{const w=window.__inspector.world;window.__frames=0;const count=()=>{window.__frames++;requestAnimationFrame(count);};requestAnimationFrame(count);
  // The wait a loading screen does (app.js waitForCar): a caller that awaits ensureCar without prefetch.
  window.__waited=w.ensureCar('05').then(()=>({occlusion:w.occlusion.has('05'),index:w.objects.indexes.has('05'),active:w.activeCar,registered:w.extraCarriages.get('05').registered}));
  const prepare=w.prepareOcclusion.bind(w);w.prepareOcclusion=id=>{if(id==='05')window.__builtAtFrame??=window.__frames;return prepare(id);};
  const spec=w.extraCarriages.get('05'),register=spec.register.bind(spec);spec.register=()=>{window.__registeredAtFrame=window.__frames;return register();};});
 expect(await page.evaluate(()=>window.__inspector.world.extraCarriages.get('05').registered)).toBeFalsy();
 release();
 const waited=await page.evaluate(()=>window.__waited);
 const frameAtRegistration=await page.evaluate(()=>window.__registeredAtFrame);
 expect(waited).toEqual({occlusion:true,index:true,active:'04',registered:true});
 // Built at least one frame after registration (the loading screen had a frame to paint).
 expect(await page.evaluate(()=>window.__builtAtFrame)).toBeGreaterThan(frameAtRegistration);
 const kept=await page.evaluate(()=>window.__inspector.world.occlusion.get('05'));expect(kept).toBeTruthy();
 await page.evaluate(()=>{window.__kept=window.__inspector.world.occlusion.get('05');});
 await enter(page,'05');
 expect(await page.evaluate(()=>{const w=window.__inspector.world;return {same:w.occlusion.get('05')===window.__kept,set:w.objects.occlusion.occluders===window.__kept.occluders};})).toEqual({same:true,set:true});
});

// A 05 selection given up before the forest arrives: 04 → choose 05 (GLB held) → choose 04 again → GLB arrives.
// The download and registration still finish (shared), but the 05 index is not built while 04 is viewed; the
// next real entry into 05 builds it.
test('a 05 selection given up while the forest loads builds no 05 index on the carriage being viewed; entering 05 does',async({page})=>{
 test.setTimeout(180000);
 let release;const gate=new Promise(resolve=>release=resolve);
 await page.route('**/assets/models/forest.glb',async route=>{await gate;await route.continue();});
 await open(page,{width:1440,height:900});await enter(page,'04');
 await page.evaluate(()=>{
  const w=window.__inspector.world;window.__built=[];window.__waits=0;
  const prepare=w.prepareOcclusion.bind(w);w.prepareOcclusion=id=>{if(id==='05')window.__built.push({active:w.activeCar,shown:document.body.dataset.carriage});return prepare(id);};
  // Waits without prefetch (the selection), counted once settled and their own continuations have run.
  const ensure=w.ensureCar.bind(w);w.ensureCar=(id,options)=>{const wait=ensure(id,options);if(!options?.prefetch){const done=()=>setTimeout(()=>window.__waits++);wait.then(done,done);}return wait;};
 });
 const serial=await page.evaluate(()=>window.__inspector.selectionSerial);
 await page.locator('#visual-room').selectOption('05');
 await expect.poll(()=>page.evaluate(()=>window.__inspector.selectionSerial)).toBe(serial+1);
 await page.locator('#visual-room').selectOption('04');
 await expect(page.locator('#visual-room')).toHaveValue('04');await expect(page.locator('body')).toHaveAttribute('data-carriage','04');
 release();
 await expect.poll(()=>page.evaluate(()=>window.__waits),{timeout:90000}).toBe(1);
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 expect(await page.evaluate(()=>{const w=window.__inspector.world;return {built:window.__built,registered:w.extraCarriages.get('05').registered,occlusion:w.occlusion.has('05'),index:Boolean(w.objects.indexes?.has('05')),active:w.activeCar};}))
  .toEqual({built:[],registered:true,occlusion:false,index:false,active:'04'});
 await enter(page,'05');
 expect(await page.evaluate(()=>{const w=window.__inspector.world;return {built:window.__built.length,occlusion:w.occlusion.has('05'),index:w.objects.indexes.has('05'),set:w.objects.occlusion?.occluders===w.occlusion.get('05')?.occluders};}))
  .toEqual({built:1,occlusion:true,index:true,set:true});
});

// Failure injection: occlusion.js is served with switches (window.__failOcclusion(kind) => true throws) in its
// two entry points; the product code is unchanged. kind: 'collect' (collecting occluders), 'build' (the
// occlusion index of a carriage), 'index' (the pick index of the targets, the call with an accept rule).
async function injectFailures(page){
 const source=await readFile(new URL('../../src/occlusion.js',import.meta.url),'utf8');
 const body=source
  .replace('export function collectOccluders(roots,{excludeMeshes=new Set(),assumeVisible=new Set()}={}){','export function collectOccluders(roots,{excludeMeshes=new Set(),assumeVisible=new Set()}={}){\n  if(globalThis.__failOcclusion?.(\'collect\'))throw new Error(\'injected collect failure\');')
  .replace('export const buildOccluders=(meshes,options)=>new Occluders(meshes,options);','export const buildOccluders=(meshes,options)=>{if(globalThis.__failOcclusion?.(options?.accept?\'index\':\'build\'))throw new Error(\'injected build failure\');return new Occluders(meshes,options);};');
 expect(body).toContain('injected collect failure');expect(body).toContain('injected build failure');
 await page.route('**/src/occlusion.js',route=>route.fulfill({contentType:'text/javascript',body}));
}
// Product pick at an aim, plus the state a carriage change must leave consistent.
const state=(page,car,id)=>page.evaluate(({car,id})=>{
 const w=window.__inspector.world,o=w.objects;w.align(car,false);w.alignProgress(1);w.scene.updateMatrixWorld(true);w.camera.updateMatrixWorld(true);
 const t=o.targets.find(t=>t.id===id),p=t.aim.clone().project(w.camera);
 const occ=o.occlusion?.occluders;
 return {active:w.activeCar,objects:o.car,canvas:w.canvas.dataset.carriage,body:document.body.dataset.carriage,occlusionCar:o.occlusion?.car,
  occluders:occ===null?'none':occ?.direct?'direct':occ?'index':'missing',sameAsEntry:o.occlusion?.occluders===(w.occlusion.get(car)?.occluders),
  pick:o.pick({valid:true,x:(p.x+1)/2,y:(1-p.y)/2},w.camera)};
},{car,id});

// The first line of a console warning: its label, without the Error stack that follows.
const lead=warning=>warning.split('\n')[0];

test('a failing occlusion preparation never stops a carriage change or the pick; the index falls back to raycasting',async({page})=>{
 test.setTimeout(240000);
 await injectFailures(page);
 const warnings=[],errors=[];page.on('console',m=>{if(m.type()==='warning'&&m.text().includes('[occlusion]'))warnings.push(m.text());});page.on('pageerror',e=>errors.push(e.message));
 await open(page,{width:1440,height:900});
 // 1. The occlusion index of 02 cannot be built: the carriage still changes, and the meshes are raycast directly.
 await page.evaluate(()=>{window.__failOcclusion=kind=>kind==='build';});
 await enter(page,'02');
 expect(await state(page,'02','02-mural')).toEqual({active:'02',objects:'02',canvas:'02',body:'02',occlusionCar:'02',occluders:'direct',sameAsEntry:true,pick:'02-mural'});
 // The direct fallback keeps the rule: an opaque box in front hides the mural, a see-through one does not.
 const fallback=await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js'),w=window.__inspector.world,o=w.objects,t=o.targets.find(t=>t.id==='02-mural');
  const p=t.aim.clone().project(w.camera),gaze={valid:true,x:(p.x+1)/2,y:(1-p.y)/2};
  const box=new T.Mesh(new T.BoxGeometry(.4,.4,.4),new T.MeshStandardMaterial());box.position.lerpVectors(w.camera.position,t.aim,.5);
  const group=w.extraCarriages.get('02').group;group.add(box);w.setCar('02');const opaque=o.pick(gaze,w.camera),direct=Boolean(o.occlusion.occluders.direct);
  box.material.transparent=true;box.material.opacity=.5;w.setCar('02');const seeThrough=o.pick(gaze,w.camera);
  group.remove(box);w.setCar('02');return {opaque,seeThrough,direct,removed:o.pick(gaze,w.camera)};
 });
 expect(fallback).toEqual({opaque:null,seeThrough:'02-mural',direct:true,removed:'02-mural'});
 // 2. The pick index of 03 cannot be built: targets are raycast directly, occlusion stays indexed.
 await page.evaluate(()=>{window.__failOcclusion=kind=>kind==='index';});
 await enter(page,'03');
 expect(await state(page,'03','03-slide')).toEqual({active:'03',objects:'03',canvas:'03',body:'03',occlusionCar:'03',occluders:'index',sameAsEntry:true,pick:'03-slide'});
 expect(await page.evaluate(()=>Boolean(window.__inspector.world.objects.indexes.get('03').index.direct))).toBe(true);
 // 3. Collecting the occluders of 04 fails: 04 is picked without occlusion; entering it again warns no more.
 await page.evaluate(()=>{window.__failOcclusion=kind=>kind==='collect';});
 await enter(page,'04');await enter(page,'01');await enter(page,'04');
 expect(await state(page,'04','04-teacups')).toEqual({active:'04',objects:'04',canvas:'04',body:'04',occlusionCar:'04',occluders:'none',sameAsEntry:true,pick:'04-teacups'});
 // 4. Everything fails for 05: it is entered, not reported as a failed forest download; every target is picked.
 await page.evaluate(()=>{window.__failOcclusion=()=>true;});
 await enter(page,'05');
 await expect(page.locator('#visual-status')).not.toContainText('불러오지 못했습니다');
 for(const id of ['05-moss','05-snow','05-tree'])expect((await state(page,'05',id)).pick).toBe(id);
 expect(await state(page,'05','05-moss')).toMatchObject({active:'05',canvas:'05',body:'05',occlusionCar:'05',occluders:'none'});
 // 5. With the switches off, entering 04 again builds its occlusion.
 await page.evaluate(()=>{window.__failOcclusion=null;});
 await enter(page,'04');
 expect((await state(page,'04','04-teacups')).occluders).toBe('index');
 // Count by the first line: a warning's Error stack carries file:line:column text (`train-world.js:204:82`).
 expect(warnings.filter(w=>lead(w).startsWith('[occlusion] 04:')).length).toBe(1);
 expect(warnings.some(w=>lead(w).startsWith('[occlusion] 02:')&&lead(w).includes('directly'))).toBe(true);
 expect(warnings.some(w=>lead(w).startsWith('[occlusion] 03 pick index failed'))).toBe(true);
 expect(errors).toEqual([]);
});

test('05 entered straight from 01 with every occlusion step failing: the forest loads, no forest error, every target picks',async({page})=>{
 test.setTimeout(180000);
 await injectFailures(page);
 const warnings=[],errors=[];page.on('console',m=>{if(m.type()==='warning'&&m.text().includes('[occlusion]'))warnings.push(m.text());});page.on('pageerror',e=>errors.push(e.message));
 await open(page,{width:1440,height:900});
 // 04 is never visited, so no background download: selecting 05 waits in ensureCar, which builds occlusion there.
 expect(await page.evaluate(()=>{window.__failOcclusion=()=>true;return Boolean(window.__inspector.world.extraCarriages.get('05').registered);})).toBe(false);
 await enter(page,'05');
 await expect(page.locator('#visual-status')).not.toContainText('불러오지 못했습니다');
 expect(await page.evaluate(()=>window.__inspector.world.extraCarriages.get('05').registered)).toBe(true);
 for(const id of ['05-moss','05-snow','05-tree'])expect(await state(page,'05',id)).toMatchObject({active:'05',canvas:'05',body:'05',occlusionCar:'05',occluders:'none',pick:id});
 expect(warnings.filter(w=>lead(w).startsWith('[occlusion] 05: collecting')).length).toBe(1);
 expect(errors).toEqual([]);
});
