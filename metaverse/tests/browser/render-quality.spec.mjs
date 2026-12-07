import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {openVisualDemo} from './support.mjs';

// Rendering and per-frame work of the mobile auto demo (docs/verification.md, "모바일 자동 시연 렌더 개선").
const exposeApp=async page=>{
 const source=await readFile(new URL('../../src/app.js',import.meta.url),'utf8');
 if(!source.includes('new Experience();'))throw new Error('app.js entry not found');
 await page.route('**/src/app.js',route=>route.fulfill({contentType:'text/javascript',body:source.replace('new Experience();','window.__app=new Experience();')}));
};
const body=page=>page.locator('body');

test('a ?mode=visual entry shows the prologue poster and a 시작 button, not the first screen, until it is touched',async({page})=>{
 test.setTimeout(90000);
 let release;const gate=new Promise(resolve=>release=resolve);
 await page.route('**/src/app.js',async route=>{await gate;await route.continue();});
 await page.goto('./?mode=visual',{waitUntil:'commit'});
 // Before any script module: poster and a button that does not work yet; nothing of the first screen.
 await expect(page.locator('html')).toHaveAttribute('data-entry','visual');
 await expect(body(page)).toHaveAttribute('data-phase','idle');
 await expect(page.locator('#prologue-layer')).toBeVisible();
 const button=page.locator('#tap-start-button');
 await expect(button).toBeVisible();await expect(button).toBeDisabled();await expect(button).toHaveText('시작');
 for(const selector of ['#start','#visual-start','#title','.privacy','.masthead'])await expect(page.locator(selector),selector).toBeHidden();
 await page.waitForTimeout(300);await expect(body(page)).toHaveAttribute('data-phase','idle');
 release();
 // app.js takes the same screen over: still waiting, then the button turns on and has the focus.
 await expect(body(page)).toHaveAttribute('data-phase','visual-start');
 await expect(page.locator('html')).not.toHaveAttribute('data-entry',/.*/);
 await expect(button).toBeEnabled({timeout:60000});await expect(button).toBeFocused();
 await expect(page.getByRole('button',{name:'시작'})).toBeVisible();
 for(const selector of ['#start','#visual-start','#leave','#demo-controls','#journey-status'])await expect(page.locator(selector),selector).toBeHidden();
 // A touch elsewhere does not start it.
 await page.mouse.click(20,20);await page.waitForTimeout(300);
 await expect(body(page)).toHaveAttribute('data-phase','visual-start');
 // The keyboard starts it from the button (the click above moved the focus away).
 await button.focus();await page.keyboard.press('Enter');
 await expect(body(page)).toHaveAttribute('data-phase','prologue');await expect(page.locator('#tap-start')).toBeHidden();
 // 처음부터 시연 is a touch already: straight back to the prologue, not to the start screen.
 await page.locator('#demo-restart').click({force:true});await page.waitForTimeout(200);
 await expect(body(page)).toHaveAttribute('data-phase','prologue');await expect(page.locator('#tap-start')).toBeHidden();
 // Leaving the demo shows the ordinary first screen; its demo button goes straight in too.
 await page.locator('#leave').click({force:true});
 await expect(body(page)).toHaveAttribute('data-phase','idle');
 await expect(page.locator('#start')).toBeVisible();await expect(page.locator('#prologue-layer')).toBeHidden();await expect(page.locator('#tap-start')).toBeHidden();
 await page.locator('#visual-start').click();
 await expect(body(page)).toHaveAttribute('data-phase','prologue');await expect(page.locator('#tap-start')).toBeHidden();
});

test('the start screen is unchanged without ?mode=visual',async({page})=>{
 let release;const gate=new Promise(resolve=>release=resolve);
 await page.route('**/src/app.js',async route=>{await gate;await route.continue();});
 await page.goto('./',{waitUntil:'commit'});
 await expect(page.locator('html')).not.toHaveAttribute('data-entry',/.*/);
 await expect(page.locator('#start')).toBeVisible();await expect(page.locator('#prologue-layer')).toBeHidden();
 release();
});

test('procedural textures are filtered anisotropically, dark rooms dither, mirror lines sit off the platform axis',async({page})=>{
 test.setTimeout(60000);await exposeApp(page);
 await page.goto('./?mode=inspect&car=03');await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');
 const result=await page.evaluate(()=>{
  const w=__app.world,limit=Math.min(8,w.renderer.capabilities.getMaxAnisotropy()),procedural=[];
  w.extraCarriages.get('03').group.traverse(m=>{if(m.isMesh&&m.material.bumpMap?.isCanvasTexture)procedural.push(m.material.bumpMap.anisotropy);});
  const dithered=root=>{const flags=[];root.traverse(m=>{if(m.isMesh)for(const material of [].concat(m.material))flags.push(material.dithering);});return flags;};
  return {limit,procedural,hospital:dithered(w.hospital),death:dithered(w.extraCarriages.get('06').group),incense:dithered(w.extraCarriages.get('07').group),
   home:dithered(w.extraCarriages.get('02').group),membrane:w.membraneTexture.offset.x,ground:w.ground.position.x,environment:w.scene.environment?true:false};
 });
 expect(result.procedural.length).toBeGreaterThan(2);
 expect(new Set(result.procedural)).toEqual(new Set([result.limit]));
 for(const room of ['hospital','death','incense']){expect(result[room].length,room).toBeGreaterThan(5);expect(result[room].every(Boolean),room).toBe(true);}
 expect(result.home.some(Boolean)).toBe(false);
 expect(result.membrane).toBe(.5);expect(result.ground).toBe(2.5);expect(result.environment).toBe(true);
});

test('contact shadows under the 01 and 06 leopards fade with them and are never picked or occluding',async({page})=>{
 test.setTimeout(60000);await exposeApp(page);
 await page.goto('./?mode=inspect&car=01');await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');
 for(const car of ['01','06']){
  if(car==='06'){await page.locator('#visual-room').selectOption('06');await expect(body(page)).toHaveAttribute('data-carriage','06',{timeout:30000});}
  const result=await page.evaluate(async car=>{
   const T=await import('./vendor/three/three.module.js');
   const w=__app.world,id=`${car}-leopard`,t=w.objects.targets.find(t=>t.id===id),blob=w.scene.getObjectByName(`${id}-contact-shadow`);
   const state={follower:t.parts.includes(blob),visible:blob.visible,picked:w.objects.pickIndex(car).meshes.includes(blob),occluder:Boolean(w.occlusion.get(car)?.occluders?.meshes.includes(blob)),
    // On the floor under it: in the lowest quarter of the leopard's height (01's paws sink a little into the slab).
    below:(box=>blob.getWorldPosition(new T.Vector3()).y<box.min.y+(box.max.y-box.min.y)*.25)(new T.Box3().setFromObject(t.group)),transparent:blob.material.transparent&&blob.material.depthWrite===false};
   w.objects.dissolve(id);for(let i=0;i<20;i++)w.objects.update(.1,false);
   state.gone=t.gone;state.hiddenAfter=!blob.visible;
   w.objects.reset(car);state.restored=blob.visible&&blob.material.opacity===1;
   return state;
  },car);
  expect(result,car).toEqual({follower:true,visible:true,picked:false,occluder:false,below:true,transparent:true,gone:true,hiddenAfter:true,restored:true});
 }
});

test.describe('portrait auto demo',()=>{
 test.use({viewport:{width:390,height:844},hasTouch:true});
 // A mobile toolbar showing or hiding changes only the height by a strip: the observation keeps its horizontal
 // field and the gaze goes on. A resize event without a change reallocates nothing.
 test('a toolbar-sized height change keeps the observation, a same-size resize changes nothing',async({page})=>{
  test.setTimeout(120000);await page.emulateMedia({reducedMotion:'reduce'});await exposeApp(page);
  await openVisualDemo(page);
  await expect(body(page)).toHaveAttribute('data-carriage','00',{timeout:45000});
  await expect.poll(()=>page.evaluate(()=>!__app.demo.preparing&&!document.getElementById('demo-next').disabled),{timeout:30000}).toBe(true);
  await page.evaluate(()=>__app.moveDemoCar(1));await page.evaluate(()=>__app.moveDemoCar(1));
  await expect(body(page)).toHaveAttribute('data-carriage','02');
  await expect.poll(()=>page.evaluate(()=>__app.phase==='objects'&&['looking','holding'].includes(__app.demo.stage)),{timeout:30000}).toBe(true);
  const field=()=>page.evaluate(()=>{const c=__app.world.camera;return {target:__app.demo.target?.id,elapsed:__app.demo.elapsed,horizontal:Math.tan(c.fov*Math.PI/360)*c.aspect,fov:c.fov,height:__app.world.canvas.height,width:__app.world.canvas.width};});
  const before=await field();
  await page.setViewportSize({width:390,height:780});
  await expect.poll(()=>page.evaluate(()=>innerHeight)).toBe(780);
  const after=await field();
  expect(after.target).toBe(before.target);expect(after.elapsed).toBeGreaterThanOrEqual(before.elapsed);
  expect(after.horizontal).toBeCloseTo(before.horizontal,6);expect(after.fov).toBeLessThan(before.fov);
  expect(after.height).toBeLessThan(before.height);expect(after.width).toBe(before.width);
  // Same size again: no new drawing buffer, no new particle canvas.
  const same=await page.evaluate(()=>{
   const r=__app.world.renderer,particles=document.getElementById('gaze-particles'),original=r.setSize,target=__app.demo.target;let sizes=0,widths=0;
   r.setSize=(...args)=>{sizes++;return original.apply(r,args);};
   const descriptor=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,'width');
   Object.defineProperty(particles,'width',{configurable:true,get(){return descriptor.get.call(this);},set(value){widths++;descriptor.set.call(this,value);}});
   dispatchEvent(new Event('resize'));r.setSize=original;delete particles.width;
   return {sizes,widths,target:__app.demo.target===target};
  });
  expect(same).toEqual({sizes:0,widths:0,target:true});
  // A rotation still frames the view again.
  await page.setViewportSize({width:844,height:390});
  await expect.poll(()=>page.evaluate(()=>__app.world.camera.fov)).toBe(48);
 });
});

// The toolbar rule is for phone screens only. On a desktop window a height-only change (the bottom edge dragged, a
// maximised window going fullscreen) frames the observation again, as before the rule existed.
test('a desktop window made shorter frames the observation again',async({page})=>{
 test.setTimeout(120000);await page.emulateMedia({reducedMotion:'reduce'});await exposeApp(page);
 await openVisualDemo(page);
 await expect(body(page)).toHaveAttribute('data-carriage','00',{timeout:45000});
 await expect.poll(()=>page.evaluate(()=>!__app.demo.preparing&&!document.getElementById('demo-next').disabled),{timeout:30000}).toBe(true);
 await page.evaluate(()=>__app.moveDemoCar(1));await page.evaluate(()=>__app.moveDemoCar(1));
 await expect(body(page)).toHaveAttribute('data-carriage','02');
 await expect.poll(()=>page.evaluate(()=>__app.phase==='objects'&&['looking','holding'].includes(__app.demo.stage)),{timeout:30000}).toBe(true);
 expect(await page.evaluate(()=>__app.world.camera.fov)).toBe(48);
 await page.setViewportSize({width:1440,height:800});
 await expect.poll(()=>page.evaluate(()=>innerHeight)).toBe(800);
 await expect.poll(()=>page.evaluate(()=>__app.viewport[1])).toBe(800);
 const after=await page.evaluate(()=>({fov:__app.world.camera.fov,aspect:__app.world.camera.aspect,height:__app.world.canvas.clientHeight}));
 expect(after.fov).toBe(48);expect(after.aspect).toBeCloseTo(1.8,6);expect(after.height).toBe(800);
});

// Per-frame work (docs/verification.md, R2): no 3D frame under an opaque film, data attributes written on change,
// window rivets as one instanced draw per window.
const countRenders=page=>page.evaluate(()=>{
 const w=__app.world,r=w.renderer,original=r.render.bind(r);window.__renders=0;
 r.render=(scene,camera)=>{if(camera===w.camera)window.__renders++;return original(scene,camera);};
});
const rendersOver=async(page,ms)=>{const start=await page.evaluate(()=>window.__renders);await page.waitForTimeout(ms);return await page.evaluate(()=>window.__renders)-start;};

test('the finale stops drawing 3D once its still covers the screen, and the smoke fallback keeps drawing',async({page})=>{
 test.setTimeout(90000);await exposeApp(page);await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto('./?mode=inspect&car=07');const canvas=page.locator('#world');
 await expect(canvas).toHaveAttribute('data-finale','hidden',{timeout:30000});await countRenders(page);
 await page.locator('#visual-dissolve').click();
 await expect(canvas).toHaveAttribute('data-finale','held',{timeout:15000});
 await expect(page.locator('#incense-film-layer')).toHaveCSS('opacity','1');await expect(page.locator('#incense-film-still')).toBeVisible();
 expect(await rendersOver(page,600)).toBe(0);
 // Restoring hides the layer: the room draws again.
 await page.locator('#visual-restore').click();await expect(canvas).toHaveAttribute('data-finale','hidden');
 await expect.poll(()=>rendersOver(page,300)).toBeGreaterThan(0);
});

test('a finale whose film fails draws the smoke lettering every frame',async({page})=>{
 test.setTimeout(90000);await exposeApp(page);await page.route('**/incense-ending.mp4',route=>route.abort());
 await page.goto('./?mode=inspect&car=07');const canvas=page.locator('#world');
 await expect(canvas).toHaveAttribute('data-finale','hidden',{timeout:30000});await countRenders(page);
 await page.locator('#visual-dissolve').click();
 await expect(page.locator('#incense-film-layer')).toHaveAttribute('data-stage','fallback',{timeout:20000});
 await expect(canvas).toHaveAttribute('data-finale','blooming');
 expect(await rendersOver(page,600)).toBeGreaterThan(5);
});

test('objectState and the demo data attributes are rewritten only when they change',async({page})=>{
 // Reduced motion: the 0.35s dissolve (03 renders slowly on the software renderer).
 test.setTimeout(90000);await exposeApp(page);await page.emulateMedia({reducedMotion:'reduce'});
 await page.addInitScript(()=>{window.__writes={};new MutationObserver(list=>{for(const m of list)window.__writes[m.attributeName]=(window.__writes[m.attributeName]||0)+1;}).observe(document,{attributes:true,subtree:true});});
 await page.goto('./?mode=inspect&car=03');await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');
 const state=()=>page.evaluate(()=>JSON.parse(document.getElementById('world').dataset.objectState));
 const expected=()=>page.evaluate(()=>__app.world.objects.targets.map(t=>({id:t.id,progress:t.progress,gone:t.gone})));
 await page.waitForTimeout(300);expect(await state()).toEqual(await expected());
 const quiet=async ms=>{await page.evaluate(()=>{window.__writes={};});await page.waitForTimeout(ms);return page.evaluate(()=>window.__writes['data-object-state']||0);};
 expect(await quiet(600)).toBe(0);
 // A dissolve rewrites it while it runs and leaves the final state; then it is quiet again.
 const id=await page.evaluate(()=>__app.world.objects.targets.find(t=>t.car==='03').id);
 await page.evaluate(id=>__app.world.objects.dissolve(id),id);
 await expect.poll(async()=>(await state()).find(t=>t.id===id).gone,{timeout:30000}).toBe(true);
 expect(await state()).toEqual(await expected());
 expect(await quiet(600)).toBe(0);
});

test.describe('portrait auto demo, per-frame writes',()=>{
 test.use({viewport:{width:390,height:844},hasTouch:true});
 test('an observation writes each changed demo attribute once per change, never an equal value',async({page})=>{
  test.setTimeout(120000);await exposeApp(page);
  await page.addInitScript(()=>{window.__equal=0;window.__writes=0;new MutationObserver(list=>{for(const m of list){if(!m.attributeName.startsWith('data-'))continue;window.__writes++;if(m.target.getAttribute(m.attributeName)===m.oldValue)window.__equal++;}}).observe(document,{attributes:true,subtree:true,attributeOldValue:true});});
  await openVisualDemo(page);
  await expect(body(page)).toHaveAttribute('data-carriage','00',{timeout:45000});
  await expect.poll(()=>page.evaluate(()=>!__app.demo.preparing&&!document.getElementById('demo-next').disabled),{timeout:30000}).toBe(true);
  await page.evaluate(()=>__app.moveDemoCar(1));
  await expect(body(page)).toHaveAttribute('data-carriage','01');
  await expect.poll(()=>page.evaluate(()=>__app.phase==='objects'&&['looking','holding'].includes(__app.demo.stage)),{timeout:30000}).toBe(true);
  await page.evaluate(()=>{window.__equal=0;window.__writes=0;});await page.waitForTimeout(1000);
  const result=await page.evaluate(()=>({equal:window.__equal,writes:window.__writes}));
  expect(result.equal).toBe(0);
  // The moving gaze point changes x and y each frame (about 60 a second each); nothing else is rewritten per frame.
  expect(result.writes).toBeLessThan(200);
 });
});

test('window rivets are one instanced mesh per window with the same places, shadows and raycast hits',async({page})=>{
 test.setTimeout(60000);await exposeApp(page);
 await page.goto('./?mode=inspect&car=03');await expect(page.locator('#world')).toHaveAttribute('data-assets','ready');
 const result=await page.evaluate(async()=>{
  const T=await import('./vendor/three/three.module.js'),w=__app.world,group=w.extraCarriages.get('03').group;
  const rivets=[];group.traverse(m=>{if(m.name==='window-rivets')rivets.push(m);});
  let loose=0;group.traverse(m=>{if(m.isMesh&&!m.isInstancedMesh&&m.geometry.type==='SphereGeometry'&&Math.abs(m.scale.x-.014)<1e-6)loose++;});
  // Ray at one rivet's centre from inside the car: the instanced mesh is hit, and the occlusion index lists it.
  const first=rivets[0],matrix=new T.Matrix4();first.getMatrixAt(0,matrix);const centre=new T.Vector3().setFromMatrixPosition(matrix).applyMatrix4(first.matrixWorld);
  const origin=new T.Vector3(centre.x,centre.y,-7.9);
  const ray=new T.Raycaster(origin,centre.clone().sub(origin).normalize());const hit=ray.intersectObject(first)[0];
  return {windows:rivets.length,counts:[...new Set(rivets.map(r=>r.count))],instanced:rivets.every(r=>r.isInstancedMesh),cast:rivets.every(r=>r.castShadow&&r.receiveShadow),loose,
   hit:hit?{instance:hit.instanceId,near:Math.abs(hit.distance-origin.distanceTo(centre))<.02}:null,occluder:Boolean(w.occlusion.get('03')?.occluders?.meshes.includes(first))};
 });
 expect(result).toEqual({windows:14,counts:[20],instanced:true,cast:true,loose:0,hit:{instance:0,near:true},occluder:true});
});
