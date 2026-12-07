import {test,expect} from '@playwright/test';
import {readFile,mkdir} from 'node:fs/promises';
test('Blender forest loads real nodes with clear passage and working memory targets',async({page})=>{
 test.setTimeout(120000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 const source=await readFile(new URL('../../src/visual-inspector.js',import.meta.url),'utf8');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:source.replace('constructor(world){','constructor(world){window.__forest=this;')}));
 await page.goto('./?mode=inspect&car=05');await expect(page.locator('#world')).toHaveAttribute('data-assets','ready',{timeout:90000});await expect(page.locator('body')).toHaveAttribute('data-carriage','05',{timeout:90000});
 const report=await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js'),{TRAIN,WORLD}=await import('./src/config.js');
  const w=window.__forest.world,spec=w.extraCarriages.get('05');w.scene.updateMatrixWorld(true);w.camera.updateMatrixWorld();
  const nodes=[];spec.group.traverse(n=>{if(n.isMesh)nodes.push(n.userData.name||n.name);});
  const hits=w.objects.targets.filter(t=>t.car==='05').map(t=>{const p=t.aim.clone().project(w.camera);const hit=w.objects.pick({valid:true,x:(p.x+1)/2,y:(1-p.y)/2},w.camera);const started=w.objects.dissolve(t.id);w.objects.update(1.4,false);return {id:t.id,hit,started,gone:t.gone};});
  const collisions=[];
  for(const lane of [-TRAIN.interiorHalfWidth,0,TRAIN.interiorHalfWidth]){
   const ray=new T.Raycaster(new T.Vector3(TRAIN.interiorStartX-TRAIN.interiorLength,WORLD.eyeHeight+TRAIN.floorY,TRAIN.centerZ+lane),new T.Vector3(-1,0,0),.04,TRAIN.exitLength-TRAIN.interiorLength);
   const hit=ray.intersectObject(spec.group,true)[0];if(hit)collisions.push({lane,name:hit.object.userData.name||hit.object.name,distance:hit.distance});
  }
  return {source:spec.source,model:spec.group.userData.model,nodes:spec.sourceMeshCount,batches:spec.staticBatches,hits,collisions,aims:spec.targets.map(t=>[t.id,t.aim])};
 });
 console.log(JSON.stringify(report));expect(report.model).toBe('forest.glb');expect(report.source.generator).toContain('Blender');expect(report.nodes).toBeGreaterThan(200);
 for(const t of report.hits){expect(t.hit,t.id).toBe(t.id);expect(t.started).toBe(true);expect(t.gone).toBe(true);}
 expect(report.collisions).toEqual([]);
 await page.locator('#visual-restore').click();
 await expect.poll(()=>page.locator('#world').evaluate(c=>JSON.parse(c.dataset.objectState).filter(t=>t.id.startsWith('05-')).every(t=>!t.gone))).toBe(true);
 await page.locator('#visual-tools-toggle').click();await mkdir(new URL('../../.cache/forest-glb/',import.meta.url),{recursive:true});await page.screenshot({path:new URL('../../.cache/forest-glb/restored.png',import.meta.url).pathname});
 expect(errors).toEqual([]);
});


test('automatic demo enters the Blender forest and completes its three memories',async({page})=>{
 test.setTimeout(120000);await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto('./');await page.locator('#visual-start').click();
 await expect(page.locator('body')).toHaveAttribute('data-carriage','00',{timeout:60000});
 for(const car of ['01','02','03','04','05']){await page.locator('#demo-next').click();await expect(page.locator('body')).toHaveAttribute('data-carriage',car);}
 await expect(page.locator('body')).toHaveAttribute('data-phase','objects',{timeout:20000});
 await expect.poll(()=>page.locator('#world').evaluate(c=>JSON.parse(c.dataset.objectState).filter(t=>t.id.startsWith('05-')).every(t=>t.gone)),{timeout:45000}).toBe(true);
 await expect(page.locator('body')).toHaveAttribute('data-carriage','06',{timeout:20000});
});

test('forest download is deferred, shared buffers stay bounded, and interrupted selection stays cancelled',async({page})=>{
 test.setTimeout(90000);let requests=0,unblock;const gate=new Promise(resolve=>unblock=resolve);
 await page.route('**/assets/models/forest.glb',async route=>{requests++;await gate;await route.continue();});
 const source=await readFile(new URL('../../src/visual-inspector.js',import.meta.url),'utf8');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:source.replace('constructor(world){','constructor(world){window.__forest=this;')}));
 await page.goto('./');await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');expect(requests).toBe(0);
 await page.goto('./?mode=inspect&car=01');await expect(page.locator('body')).toHaveAttribute('data-carriage','01');expect(requests).toBe(0);
 await page.locator('#visual-room').selectOption('05');await expect.poll(()=>requests).toBe(1);
 await page.locator('#visual-room').selectOption('06');await expect(page.locator('body')).toHaveAttribute('data-carriage','06');
 unblock();await expect.poll(()=>page.evaluate(()=>window.__forest.world.isCarReady('05')),{timeout:45000}).toBe(true);
 await expect(page.locator('body')).toHaveAttribute('data-carriage','06');
 await page.locator('#visual-room').selectOption('05');await expect(page.locator('body')).toHaveAttribute('data-carriage','05');expect(requests).toBe(1);
 const metrics=await page.evaluate(()=>{
  const spec=window.__forest.world.extraCarriages.get('05'),geometries=new Set();
  for(const root of [spec.group,...spec.targets.map(t=>t.group)])root.traverse(n=>{if(n.isMesh)geometries.add(n.geometry);});
  let bytes=0;for(const g of geometries)for(const a of [...Object.values(g.attributes),g.index].filter(Boolean))bytes+=(a.array||a.data.array).byteLength;
  return {bytes,instances:spec.instanceCount};
 });
 expect(metrics.bytes).toBeLessThan(30*1024*1024);expect(metrics.instances).toBeGreaterThan(500);
});

const exposeInspector=async page=>{
 const source=await readFile(new URL('../../src/visual-inspector.js',import.meta.url),'utf8');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:source.replace('constructor(world){','constructor(world){window.__forest=this;')}));
};
// Meshes, triangles and pine-needle triangles under each 05 target, the GLB moss fragments that follow
// 05-moss, the restored moss mound and the static source node names.
const forestState=page=>page.evaluate(()=>{
 const w=window.__forest.world,spec=w.extraCarriages.get('05'),targets={};
 const shown=m=>{for(let o=m;o;o=o.parent)if(!o.visible)return false;return true;};
 const count=root=>{const s={meshes:0,triangles:0,visible:0};root?.traverse(m=>{if(!m.isMesh)return;const g=m.geometry;s.meshes++;s.triangles+=(g.index?g.index.count:g.attributes.position.count)/3;if(shown(m))s.visible++;});return s;};
 for(const t of w.objects.targets.filter(t=>t.car==='05')){
  const s={meshes:0,triangles:0,needles:0,needleMeshes:0,visibleNeedles:0,gone:t.gone};
  t.group.traverse(m=>{
   if(!m.isMesh)return;const g=m.geometry,n=(g.index?g.index.count:g.attributes.position.count)/3;s.meshes++;s.triangles+=n;
   if(!/pine needles/i.test(m.material.name))return;s.needles+=n;s.needleMeshes++;
   let shown=true;for(let o=m;o;o=o.parent)shown&&=o.visible;if(shown)s.visibleNeedles++;
  });
  targets[t.id]=s;
 }
 const sources=[];let models=0,islands=0;
 spec.group.traverse(n=>{if(n.userData.sourceNodes)sources.push(...n.userData.sourceNodes);if(n.name==='blender-forest-model')models++;if(n.name==='forest-island-clearance')islands++;});
 return {targets,sources,models,islands,ready:w.isCarReady('05'),patches:count(spec.group.getObjectByName('forest-moss-patches')),mound:count(spec.targets[0].group)};
});
const bonsaiFoliage=/^MAIN BONSAI \| .*needle foliage/,pineFoliage=/^SMALL PINE \| lower left rock \| needle foliage/;

test('bonsai needles belong to the 05-tree memory and the small pine keeps its own needles',async({page})=>{
 test.setTimeout(120000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await exposeInspector(page);
 await page.goto('./?mode=inspect&car=05');await expect(page.locator('body')).toHaveAttribute('data-carriage','05',{timeout:90000});
 const before=await forestState(page);
 // GLB: fine branches 22,454 + bark and roots 4,934 + three needle primitives 103,680 triangles.
 expect(before.targets['05-tree']).toMatchObject({meshes:5,triangles:131068,needles:103680,needleMeshes:3,visibleNeedles:3});
 // 05-moss is the restored mound (carpet + three lobe batches); the GLB moss fragments follow it outside its group.
 expect(before.targets['05-moss']).toMatchObject({meshes:4,needles:0});
 expect(before.patches).toEqual({meshes:2,triangles:6544,visible:2});
 expect(before.sources.filter(name=>bonsaiFoliage.test(name))).toEqual([]);
 expect(before.sources.filter(name=>pineFoliage.test(name))).toHaveLength(3);
 expect(before.models).toBe(1);expect(before.islands).toBe(1);
 // Needles sit on the bonsai's own branches rather than drifting away with the rock island.
 const fit=await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js'),tree=window.__forest.world.objects.targets.find(t=>t.id==='05-tree').group;
  const needles=new T.Box3(),branches=new T.Box3();tree.updateMatrixWorld(true);
  tree.traverse(m=>{if(m.isMesh)(/pine needles/i.test(m.material.name)?needles:branches).expandByObject(m);});
  return {center:branches.containsPoint(needles.getCenter(new T.Vector3())),overlap:needles.intersectsBox(branches)};
 });
 expect(fit).toEqual({center:true,overlap:true});
 // The registered (cloned, transparent, double-sided) needle materials are drawn in one pass, not two.
 expect(await page.evaluate(()=>{const list=[];window.__forest.world.objects.targets.find(t=>t.id==='05-tree').group.traverse(m=>{if(m.isMesh&&/pine needles/i.test(m.material.name))list.push([m.material.transparent,m.material.side,m.material.forceSinglePass]);});return list;})).toEqual([[true,2,true],[true,2,true],[true,2,true]]);
 // The small pine's merged needles sit where the GLB's own pine root (node 449, needles 448 below it) lands under
 // the carriage transform and the island clearance, computed here from a separately loaded copy of the GLB.
 const pine=await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js');const {GLTFLoader}=await import('./vendor/three/addons/loaders/GLTFLoader.js');const {TRAIN}=await import('./src/config.js');
  const spec=window.__forest.world.extraCarriages.get('05'),actual=new T.Box3();let batches=0;
  spec.group.updateMatrixWorld(true);
  spec.group.traverse(m=>{const names=m.userData.sourceNodes;if(!m.isMesh||!names?.length||!names.every(n=>/^SMALL PINE \| lower left rock \| needle foliage/.test(n)))return;batches++;actual.expandByObject(m,true);});
  const gltf=await new GLTFLoader().loadAsync('./assets/models/forest.glb');let root,needles;
  gltf.scene.traverse(n=>{const name=n.userData.name||n.name;if(/^SMALL PINE \| lower left rock \| needle foliage/.test(name)&&!needles)needles=n;});
  root=needles.parent;
  const transform=new T.Group();transform.rotation.y=Math.PI/2;transform.position.set(-7,TRAIN.floorY-.13,TRAIN.centerZ);transform.add(gltf.scene);
  const island=new T.Group();island.position.x=-1.65;island.scale.x=.55;gltf.scene.add(island);island.add(root);transform.updateMatrixWorld(true);
  // Vertex-exact bounds on both sides: the merged copies are pre-transformed, the GLB primitives are rotated.
  const expected=new T.Box3().expandByObject(needles,true);
  return {batches,rootName:root.userData.name||root.name,gap:Math.max(...actual.min.clone().sub(expected.min).toArray().map(Math.abs),...actual.max.clone().sub(expected.max).toArray().map(Math.abs))};
 });
 expect(pine.batches).toBe(3);expect(pine.rootName).toMatch(/^SMALL PINE /);expect(pine.gap).toBeLessThan(.01);
 await page.evaluate(()=>{const o=window.__forest.world.objects;o.dissolve('05-tree');o.update(1.4,false);});
 const after=await forestState(page);
 expect(after.targets['05-tree']).toMatchObject({gone:true,needleMeshes:3,visibleNeedles:0});
 expect(after.targets['05-moss'].gone).toBe(false);expect(after.patches.visible).toBe(2);
 expect(after.sources.filter(name=>bonsaiFoliage.test(name))).toEqual([]);
 // Dissolving the mound also removes every GLB moss fragment; restoring brings both back.
 await page.evaluate(()=>{const o=window.__forest.world.objects;o.dissolve('05-moss');o.update(1.4,false);});
 const mossGone=await forestState(page);
 expect(mossGone.targets['05-moss'].gone).toBe(true);expect(mossGone.mound.visible).toBe(0);
 expect(mossGone.patches).toMatchObject({meshes:2,visible:0});
 await page.evaluate(()=>window.__forest.world.objects.reset('05'));
 const restored=await forestState(page);
 expect(restored.mound.visible).toBe(4);expect(restored.patches.visible).toBe(2);expect(restored.targets['05-tree'].visibleNeedles).toBe(3);
 expect(errors).toEqual([]);
});

// Lets a test make one forest static-mesh merge fail after the model, moss and bonsai are already attached.
const failableMerge=async page=>{
 const source=await readFile(new URL('../../vendor/three/addons/utils/BufferGeometryUtils.js',import.meta.url),'utf8');
 const exported=source.replace(/(export \{[^}]*?)\bmergeGeometries,/,'$1__mergeOnce as mergeGeometries,');
 if(exported===source)throw new Error('mergeGeometries export not found');
 // __failForestMerge: true fails the next merge; a number n fails the n-th merge from now (earlier buckets succeed).
 const body=exported+'\nfunction __mergeOnce(...args){const n=window.__failForestMerge;if(n){window.__failForestMerge=n===true?false:n-1;if(n===true||n===1)return null;}return mergeGeometries(...args);}\n';
 await page.route('**/vendor/three/addons/utils/BufferGeometryUtils.js',route=>route.fulfill({contentType:'text/javascript',body}));
};

test('a failed forest download or preparation is not cached and the retry attaches one model',async({page})=>{
 test.setTimeout(150000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const glb=await readFile(new URL('../../assets/models/forest.glb',import.meta.url));
 // Same byte length, so the GLB stays valid but the moss node is missing after the model is attached.
 const mossName=glb.indexOf('"MOSS | root and rock crack patches"');if(mossName<0)throw new Error('moss node name not found in forest.glb');
 const broken=Buffer.from(glb);broken.write('X',mossName+1,'latin1');
 let requests=0;
 await page.route('**/assets/models/forest.glb',async route=>{
  requests++;
  if(requests===1)return route.abort('internetdisconnected');
  if(requests===2)return route.fulfill({contentType:'model/gltf-binary',body:broken});
  return route.continue();
 });
 await exposeInspector(page);await failableMerge(page);
 // Entering 04 starts the background download for 05; it fails on the network.
 await page.goto('./?mode=inspect&car=04');await expect(page.locator('body')).toHaveAttribute('data-carriage','04',{timeout:60000});
 await expect.poll(()=>requests).toBe(1);
 await expect.poll(()=>page.evaluate(()=>Boolean(window.__forest.world.extraCarriages.get('05').preparing)),{timeout:30000}).toBe(false);
 // The moss mound does not come from the GLB: it is already built while no model has loaded.
 expect(await forestState(page)).toMatchObject({models:0,mound:{meshes:4},patches:{meshes:0}});
 // Count what a failed attempt frees. The reused mound, its rock and the snow must not be among it.
 await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js');window.__freed={geometries:new Set(),materials:new Set(),textures:new Set(),instances:0,calls:{geometries:0,materials:0,textures:0}};
  // Count calls and distinct resources apart: a resource freed twice shows up as more calls than resources.
  for(const [type,key] of [[T.BufferGeometry,'geometries'],[T.Material,'materials'],[T.Texture,'textures']]){const dispose=type.prototype.dispose;type.prototype.dispose=function(){window.__freed[key].add(this.uuid);window.__freed.calls[key]++;return dispose.call(this);};}
  const instance=T.InstancedMesh.prototype.dispose;T.InstancedMesh.prototype.dispose=function(){window.__freed.instances++;return instance.call(this);};
 });
 const freed=()=>page.evaluate(()=>{
  const f=window.__freed,spec=window.__forest.world.extraCarriages.get('05'),kept=[];
  for(const root of [spec.targets[0].group,spec.targets[1].group,...spec.group.children.filter(n=>!n.name)])root.traverse(m=>{if(m.isMesh)kept.push(m.geometry.uuid,m.material.uuid);});
  const counts={geometries:f.geometries.size,materials:f.materials.size,textures:f.textures.size,instances:f.instances,reused:kept.filter(id=>f.geometries.has(id)||f.materials.has(id)).length,
   stats:[spec.sourceMeshCount,spec.staticBatches,spec.instanceBatches,spec.instanceCount],calls:f.calls};
  window.__freed={geometries:new Set(),materials:new Set(),textures:new Set(),instances:0,calls:{geometries:0,materials:0,textures:0}};return counts;
 });
 // The second response downloads but fails while preparing; nothing half-built is left in 05.
 const failure=await page.evaluate(()=>window.__forest.world.ensureCar('05').then(()=>'loaded',e=>e.message));
 expect(failure).toContain('missing moss');expect(requests).toBe(2);
 // Failed before any merge: the parsed model's geometries, materials and textures are freed, no statistics are published.
 const afterMissing=await freed();
 expect(afterMissing).toMatchObject({reused:0,instances:0,stats:[undefined,undefined,undefined,undefined]});
 // Each resource is freed exactly once.
 for(const key of ['geometries','materials','textures'])expect(afterMissing.calls[key],key).toBe(afterMissing[key]);
 for(const key of ['geometries','materials','textures'])expect(afterMissing[key],key).toBeGreaterThan(0);
 const cleaned=await forestState(page);
 expect(cleaned).toMatchObject({models:0,islands:0,ready:false,sources:[]});
 // The GLB parts (moss fragments, bonsai) are gone again; the mound built with the carriage stays as one copy.
 const parts=()=>page.evaluate(()=>{const spec=window.__forest.world.extraCarriages.get('05');return {patches:spec.group.getObjectByName('forest-moss-patches').children.length,tree:spec.targets[2].group.children.length,aim:spec.targets[0].aim};});
 const fixedAim=await page.evaluate(async()=>{const {TRAIN}=await import('./src/config.js');return [-7.491,TRAIN.floorY+.723,TRAIN.centerZ+1.032];});
 expect(await parts()).toEqual({patches:0,tree:0,aim:fixedAim});expect(cleaned.mound.meshes).toBe(4);
 // The third download fails in the second static merge, after the moss fragments and bonsai were attached and
 // the first bucket was merged and its inputs freed.
 const merge=await page.evaluate(async()=>{window.__failForestMerge=2;return window.__forest.world.ensureCar('05').then(()=>'loaded',e=>e.message);});
 expect(merge).toContain('merge failed');expect(requests).toBe(3);
 // Failed in the merge: the instance batches and clones made before it are freed as well.
 const afterMerge=await freed();
 expect(afterMerge).toMatchObject({reused:0,stats:[undefined,undefined,undefined,undefined]});
 for(const key of ['geometries','materials','textures'])expect(afterMerge.calls[key],key).toBe(afterMerge[key]);
 expect(afterMerge.instances).toBeGreaterThan(0);
 expect(afterMerge.geometries).toBeGreaterThan(afterMissing.geometries);
 for(const key of ['materials','textures'])expect(afterMerge[key],key).toBeGreaterThanOrEqual(afterMissing[key]);
 expect(await parts()).toEqual({patches:0,tree:0,aim:fixedAim});
 expect(await forestState(page)).toMatchObject({models:0,islands:0,ready:false,sources:[],mound:{meshes:4},patches:{meshes:0}});
 await page.locator('#visual-room').selectOption('05');await expect(page.locator('body')).toHaveAttribute('data-carriage','05',{timeout:90000});
 expect(requests).toBe(4);
 const loaded=await forestState(page);
 expect(loaded).toMatchObject({models:1,islands:1,ready:true});
 expect(loaded.targets['05-tree']).toMatchObject({meshes:5,triangles:131068,needles:103680});
 expect(loaded.targets['05-moss']).toMatchObject({meshes:4});expect(loaded.patches).toMatchObject({meshes:2,triangles:6544});
 expect(fixedAim).toEqual(await page.evaluate(()=>window.__forest.world.objects.targets.find(t=>t.id==='05-moss').aim.toArray()));
 expect(await page.evaluate(()=>window.__forest.world.objects.targets.filter(t=>t.car==='05').map(t=>t.id))).toEqual(['05-moss','05-snow','05-tree']);
 expect(errors).toEqual([]);
});

test('the automatic demo reaches 05 after the background download in 04 failed once',async({page})=>{
 test.setTimeout(150000);await page.emulateMedia({reducedMotion:'reduce'});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 let requests=0,failed=0;
 await page.route('**/assets/models/forest.glb',route=>++requests===1?route.abort('internetdisconnected'):route.continue());
 page.on('requestfailed',request=>{if(request.url().endsWith('/assets/models/forest.glb'))failed++;});
 await exposeInspector(page);
 await page.goto('./');await page.locator('#visual-start').click();
 await expect(page.locator('body')).toHaveAttribute('data-carriage','00',{timeout:60000});
 for(const car of ['01','02','03','04']){await page.locator('#demo-next').click();await expect(page.locator('body')).toHaveAttribute('data-carriage',car);}
 await expect.poll(()=>failed).toBe(1);
 await expect.poll(()=>page.evaluate(()=>Boolean(window.__forest.world.extraCarriages.get('05').preparing)),{timeout:30000}).toBe(false);
 // Arrival at 05 waits for a new download instead of the cached failure (app.js waitForCar).
 await page.locator('#demo-next').click();
 await expect(page.locator('body')).toHaveAttribute('data-carriage','05',{timeout:90000});
 await expect(page.locator('body')).not.toHaveAttribute('data-phase','error');
 expect(requests).toBe(2);
 const state=await forestState(page);
 expect(state).toMatchObject({models:1,islands:1,ready:true});
 expect(Object.keys(state.targets)).toEqual(['05-moss','05-snow','05-tree']);
 // objectState is copied in the next render after arrival; wait for it instead of reading it once.
 await expect.poll(()=>page.locator('#world').evaluate(c=>JSON.parse(c.dataset.objectState).filter(t=>t.id.startsWith('05-')).map(t=>t.id))).toEqual(['05-moss','05-snow','05-tree']);
 expect(errors).toEqual([]);
});

test('arriving in 05 while the background download from 04 is still running survives its failure',async({page})=>{
 test.setTimeout(150000);await page.emulateMedia({reducedMotion:'reduce'});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 let requests=0,release;const held=new Promise(resolve=>release=resolve);
 await page.route('**/assets/models/forest.glb',async route=>{if(++requests===1){await held;return route.abort('internetdisconnected');}return route.continue();});
 await exposeInspector(page);
 await page.goto('./');await page.locator('#visual-start').click();
 await expect(page.locator('body')).toHaveAttribute('data-carriage','00',{timeout:60000});
 for(const car of ['01','02','03','04']){await page.locator('#demo-next').click();await expect(page.locator('body')).toHaveAttribute('data-carriage',car);}
 await expect.poll(()=>requests).toBe(1);
 // The 04 download is still in flight when the visitor moves on; waitForCar joins it.
 await page.locator('#demo-next').click();await expect(page.locator('body')).toHaveAttribute('data-phase','car-loading');
 release();
 await expect(page.locator('body')).toHaveAttribute('data-carriage','05',{timeout:90000});
 await expect(page.locator('body')).not.toHaveAttribute('data-phase','error');
 expect(requests).toBe(2);
 expect(await forestState(page)).toMatchObject({models:1,islands:1,ready:true,mound:{meshes:4},patches:{meshes:2}});
 expect(errors).toEqual([]);
});

test('a forest registration that fails part-way is withdrawn and the retry registers each memory once',async({page})=>{
 test.setTimeout(240000);await page.emulateMedia({reducedMotion:'reduce'});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 // The third mesh of 05-tree throws once while its material is cloned: moss and snow are registered by then.
 const source=await readFile(new URL('../../src/memory-objects.js',import.meta.url),'utf8');
 const hook="m.material=m.material.clone();";
 if(source.split(hook).length!==2)throw new Error('memory-objects material clone not found');
 const body=source.replace(hook,"if(id==='05-tree'&&window.__failRegisterOnce&&target.changed.length>2){window.__failRegisterOnce=false;throw new Error('register failed once');}"+hook);
 await page.route('**/src/memory-objects.js',route=>route.fulfill({contentType:'text/javascript',body}));
 await page.addInitScript(()=>{window.__failRegisterOnce=true;});
 await exposeInspector(page);
 await page.goto('./');await page.locator('#visual-start').click();
 await expect(page.locator('body')).toHaveAttribute('data-carriage','00',{timeout:60000});
 for(const car of ['01','02','03','04','05']){await page.locator('#demo-next').click();await expect(page.locator('body')).toHaveAttribute('data-carriage',car,{timeout:90000});}
 await expect(page.locator('body')).not.toHaveAttribute('data-phase','error');
 const registered=await page.evaluate(()=>{
  const w=window.__forest.world,targets=w.objects.targets.filter(t=>t.car==='05');let named=0;
  w.scene.traverse(n=>{if(/^05-/.test(n.name))named++;});
  // Every mesh carries exactly one memory material: the removed clones were replaced, not stacked.
  const meshes=targets.flatMap(t=>t.parts.flatMap(part=>{const list=[];part.traverse(m=>{if(m.isMesh)list.push(m);});return list;}));
  return {failed:window.__failRegisterOnce,ids:targets.map(t=>t.id),named,registered:w.extraCarriages.get('05').registered,
   uniforms:targets.map(t=>t.uniforms.length),meshes:meshes.length,memoryMaterials:meshes.filter(m=>m.material.customProgramCacheKey?.()==='memory-smoke-v2').length};
 });
 expect(registered).toMatchObject({failed:false,ids:['05-moss','05-snow','05-tree'],named:3,registered:true});
 expect(registered.memoryMaterials).toBe(registered.meshes);
 expect(registered.uniforms.reduce((a,b)=>a+b)).toBe(registered.meshes);
 // The demo clears each forest memory exactly once and the carriage completes.
 await expect.poll(()=>page.locator('#world').evaluate(c=>JSON.parse(c.dataset.objectState).filter(t=>t.id.startsWith('05-')).filter(t=>t.gone).map(t=>t.id)),{timeout:120000}).toEqual(['05-moss','05-snow','05-tree']);
 await expect(page.locator('body')).toHaveAttribute('data-carriage','06',{timeout:60000});
 expect(errors).toEqual([]);
});

test('leaving 05 during a dissolve hides the mound, its fragments and smoke together, and returning keeps them in step',async({page})=>{
 test.setTimeout(120000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await exposeInspector(page);
 await page.goto('./?mode=inspect&car=05');await expect(page.locator('body')).toHaveAttribute('data-carriage','05',{timeout:90000});
 const step=(car,dt)=>page.evaluate(([car,dt])=>{
  const o=window.__forest.world.objects,t=o.targets.find(t=>t.id==='05-moss');
  if(car)o.setCar(car);if(dt)o.manualUpdate(dt,false);
  return {parts:t.parts.map(p=>p.visible),smoke:t.smoke?t.smoke.visible:null,gone:t.gone};
 },[car,dt]);
 // The test advances the dissolve itself; the render loop's own updates would make the steps depend on frame time.
 expect(await page.evaluate(()=>{const o=window.__forest.world.objects;o.manualUpdate=o.update.bind(o);o.update=()=>{};return o.dissolve('05-moss');})).toBe(true);
 expect(await step(null,.1)).toEqual({parts:[true,true],smoke:true,gone:false});
 // Moving on mid-dissolve: nothing of the moss stays visible outside 05 while the dissolve keeps running.
 expect(await step('06',.1)).toEqual({parts:[false,false],smoke:false,gone:false});
 // Back in 05 before 85%: mound and fragments return together with the smoke.
 expect(await step('05',null)).toEqual({parts:[true,true],smoke:true,gone:false});
 // Past 85% the parts are hidden, also when re-entering 05.
 expect(await step(null,1)).toEqual({parts:[false,false],smoke:true,gone:false});
 expect(await step('06',null)).toEqual({parts:[false,false],smoke:false,gone:false});
 expect(await step('05',null)).toEqual({parts:[false,false],smoke:true,gone:false});
 expect(await step(null,.2)).toEqual({parts:[false,false],smoke:null,gone:true});
 expect(errors).toEqual([]);
});

test('from the landscape observation camera each forest aim is the first opaque surface of the whole scene',async({page})=>{
 test.setTimeout(120000);
 await exposeInspector(page);
 await page.goto('./?mode=inspect&car=05');await expect(page.locator('body')).toHaveAttribute('data-carriage','05',{timeout:90000});
 // The product's pick only looks at the targets; here walls, rocks, plants and the other targets all count,
 // so the surface under the aim is what the visitor actually sees there.
 const scene=await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js');const {TRAIN,WORLD}=await import('./src/config.js');const w=window.__forest.world;
  const camera=new T.PerspectiveCamera(48,innerWidth/innerHeight,.04,180);
  camera.position.set(TRAIN.interiorStartX-TRAIN.interiorLength,WORLD.eyeHeight+TRAIN.floorY,TRAIN.centerZ);camera.lookAt(new T.Vector3(-9,2,TRAIN.centerZ));camera.updateMatrixWorld(true);
  w.scene.updateMatrixWorld(true);const ray=new T.Raycaster(),result={};
  const shown=o=>{for(let n=o;n;n=n.parent)if(!n.visible)return false;return true;};
  const opaque=h=>h.object.userData.memoryId||!(h.object.material.transparent&&h.object.material.opacity<.99);
  const first=(x,y)=>{ray.setFromCamera(new T.Vector2(x/innerWidth*2-1,1-y/innerHeight*2),camera);const h=ray.intersectObject(w.scene,true).find(h=>h.object.isMesh&&shown(h.object)&&opaque(h));return h?{id:h.object.userData.memoryId||h.object.name,distance:h.distance}:null;};
  for(const t of w.objects.targets.filter(t=>t.car==='05')){
   const p=t.aim.clone().project(camera),x=(p.x+1)/2*innerWidth,y=(1-p.y)/2*innerHeight,offsets=t.id==='05-moss'?[-20,0,20]:[0],hits=[];
   for(const dy of offsets)for(const dx of offsets)hits.push(first(x+dx,y+dy)?.id);
   result[t.id]={hits,center:first(x,y),aimDistance:t.aim.distanceTo(camera.position)};
  }
  return result;
 });
 expect(Object.keys(scene)).toEqual(['05-moss','05-snow','05-tree']);
 for(const [id,t] of Object.entries(scene)){
  expect(t.hits,id).toEqual(t.hits.map(()=>id));
  expect(t.center.distance,id).toBeLessThan(6);
 }
 // The moss aim is a fixed point on the mound's surface itself.
 expect(Math.abs(scene['05-moss'].center.distance-scene['05-moss'].aimDistance)).toBeLessThan(.02);
});
