import {test,expect} from '@playwright/test';
import {readFile,mkdir} from 'node:fs/promises';
// Box corners in NDC, product pick at each aim, the first hit among the carriage's targets and, for 05, the
// first opaque surface of the whole scene at the aim (and ±8 CSS px around the moss aim).
const observeTargets=(page,car)=>page.evaluate(async car=>{
 const T=await import('./vendor/three/three.module.js');const w=window.__portrait.world;
 w.scene.updateMatrixWorld(true);w.camera.updateMatrixWorld();const results=[],ray=new T.Raycaster();
 const shown=o=>{for(let n=o;n;n=n.parent)if(!n.visible)return false;return true;};
 const opaque=h=>h.object.userData.memoryId||!(h.object.material.transparent&&h.object.material.opacity<.99);
 const sceneFirst=(x,y)=>{ray.setFromCamera(new T.Vector2(x/innerWidth*2-1,1-y/innerHeight*2),w.camera);const h=ray.intersectObject(w.scene,true).find(h=>h.object.isMesh&&shown(h.object)&&opaque(h));return h?(h.object.userData.memoryId||h.object.name):null;};
 for(const t of w.objects.targets.filter(t=>t.car===car)){
  const b=new T.Box3().setFromObject(t.group),points=[];
  for(const x of [b.min.x,b.max.x])for(const y of [b.min.y,b.max.y])for(const z of [b.min.z,b.max.z]){const p=new T.Vector3(x,y,z).project(w.camera);points.push([p.x,p.y]);}
  const p=t.aim.clone().project(w.camera);ray.setFromCamera(new T.Vector2(p.x,p.y),w.camera);
  const first=ray.intersectObjects(w.objects.targets.filter(o=>o.car===car).map(o=>o.group),true).find(h=>h.object.userData.memoryId);
  const sx=(p.x+1)/2*innerWidth,sy=(1-p.y)/2*innerHeight,offsets=t.id==='05-moss'?[-8,0,8]:[0],scene=[];
  if(car==='05')for(const dy of offsets)for(const dx of offsets)scene.push(sceneFirst(sx+dx,sy+dy));
  results.push({id:t.id,points,hit:w.objects.pick({valid:true,x:(p.x+1)/2,y:(1-p.y)/2},w.camera),first:first?.object.userData.memoryId,distance:first?.distance,scene});
 }return results;
},car);
// Every forest memory is registered and reachable from the portrait framing, with at least .3m to spare below
// the 6m gaze limit, and the viewer actually sees it at its aim: no opaque wall, rock or other target in front.
const expectForestReachable=result=>{
 expect(result.map(t=>t.id)).toEqual(['05-moss','05-snow','05-tree']);
 for(const t of result){
  expect(t.hit,t.id).toBe(t.id);expect(t.first,t.id).toBe(t.id);expect(t.distance,t.id).toBeLessThan(5.7);
  expect(t.scene,t.id).toEqual(t.scene.map(()=>t.id));
 }
};
test.use({viewport:{width:390,height:844},hasTouch:true});
test('portrait observation fits main objects and keeps gaze targets reachable',async({page})=>{
 test.setTimeout(120000);
 const source=await readFile(new URL('../../src/visual-inspector.js',import.meta.url),'utf8');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:source.replace('constructor(world){','constructor(world){window.__portrait=this;')}));
 await page.goto('./?mode=inspect&car=01');await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');
 for(const car of ['01','02','03','04','05','06']){
  await page.locator('#visual-room').selectOption(car);
  await expect(page.locator('body')).toHaveAttribute('data-carriage',car,{timeout:45000});
  const result=await observeTargets(page,car);
  for(const t of result){for(const [x,y]of t.points){expect(Math.abs(x),t.id).toBeLessThan(1);expect(Math.abs(y),t.id).toBeLessThan(1);}}
  if(car==='01'||car==='04'||car==='06')expect(result[0].hit).toBe(result[0].id);
  // Every forest memory is reachable from the portrait framing, with at least .3m to spare below the 6m gaze limit.
  if(car==='05')expectForestReachable(result);
 }
 await page.locator('#visual-room').selectOption('04');
 await page.locator('#visual-tools-toggle').click();
 await mkdir(new URL('../../.cache/mobile/',import.meta.url),{recursive:true});
 await page.screenshot({path:new URL('../../.cache/mobile/portrait-cafe.png',import.meta.url).pathname});
 await page.setViewportSize({width:844,height:390});
 await expect.poll(()=>page.evaluate(()=>window.__portrait.world.camera.fov)).toBe(48);
});

test('portrait automatic demo frames cafe and remains operable after rotation',async({page})=>{
 test.setTimeout(90000);await page.emulateMedia({reducedMotion:'reduce'});
 const source=await readFile(new URL('../../src/visual-inspector.js',import.meta.url),'utf8');
 await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:source.replace('constructor(world){','constructor(world){window.__portrait=this;')}));
 await page.goto('./');await page.locator('#visual-start').tap();await page.locator('#mobile-controls-toggle').tap();
 await expect(page.locator('body')).toHaveAttribute('data-carriage','00',{timeout:30000});
 for(const id of ['01','02','03','04']){await page.locator('#demo-next').tap();await expect(page.locator('body')).toHaveAttribute('data-carriage',id);}
 await page.locator('#mobile-controls-toggle').tap();
 await expect(page.locator('body')).toHaveAttribute('data-phase','objects',{timeout:20000});
 expect(await page.evaluate(()=>window.__portrait.world.camera.fov)).toBeGreaterThan(48);
 await page.locator('#mobile-controls-toggle').tap();await page.locator('#demo-pause').tap();
 await expect(page.locator('#demo-pause')).toHaveAttribute('aria-pressed','true');
 await page.setViewportSize({width:844,height:390});
 await expect.poll(()=>page.evaluate(()=>window.__portrait.world.camera.fov)).toBe(48);
 await expect(page.locator('#demo-pause')).toHaveAttribute('aria-pressed','true');
 await page.locator('#leave').tap();await expect(page.locator('body')).toHaveAttribute('data-phase','idle');
});

test('portrait automatic demo clears all three forest memories and moves on to 06',async({page})=>{
 test.setTimeout(180000);await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto('./');await page.locator('#visual-start').tap();await page.locator('#mobile-controls-toggle').tap();
 await expect(page.locator('body')).toHaveAttribute('data-carriage','00',{timeout:30000});
 for(const id of ['01','02','03','04','05']){await page.locator('#demo-next').tap();await expect(page.locator('body')).toHaveAttribute('data-carriage',id,{timeout:90000});}
 await page.locator('#mobile-controls-toggle').tap();
 await expect(page.locator('body')).toHaveAttribute('data-phase','objects',{timeout:30000});
 await expect.poll(()=>page.locator('#world').evaluate(c=>JSON.parse(c.dataset.objectState).filter(t=>t.id.startsWith('05-')).filter(t=>t.gone).map(t=>t.id)),{timeout:60000}).toEqual(['05-moss','05-snow','05-tree']);
 await expect(page.locator('body')).toHaveAttribute('data-carriage','06',{timeout:30000});
});

test.describe('narrow portrait',()=>{
 test.use({viewport:{width:320,height:844},hasTouch:true});
 // At 320px no eye leaves the preferred 10% margin; the best-fitting reachable eye still keeps 05 on screen.
 test('320x844 keeps the three forest memories on screen and reachable',async({page})=>{
  test.setTimeout(120000);
  const source=await readFile(new URL('../../src/visual-inspector.js',import.meta.url),'utf8');
  await page.route('**/src/visual-inspector.js',route=>route.fulfill({contentType:'text/javascript',body:source.replace('constructor(world){','constructor(world){window.__portrait=this;')}));
  await page.goto('./?mode=inspect&car=04');await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');
  await page.locator('#visual-room').selectOption('05');
  await expect(page.locator('body')).toHaveAttribute('data-carriage','05',{timeout:60000});
  const result=await observeTargets(page,'05');
  for(const t of result){for(const [x,y]of t.points){expect(Math.abs(x),t.id).toBeLessThan(1);expect(Math.abs(y),t.id).toBeLessThan(1);}}
  expect(result.map(t=>t.id)).toEqual(['05-moss','05-snow','05-tree']);
  // Reachable by the product's pick, and the aim itself is the whole scene's first opaque surface (the
  // automatic demo gazes exactly at the aim; the neighbours are only asserted at 390).
  for(const t of result){
   expect(t.hit,t.id).toBe(t.id);expect(t.first,t.id).toBe(t.id);expect(t.distance,t.id).toBeLessThan(6);
   expect(t.scene[(t.scene.length-1)/2],t.id).toBe(t.id);
  }
 });
});
