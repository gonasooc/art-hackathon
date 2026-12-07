import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.js';
import {MemoryObjects} from '../src/memory-objects.js';

// MemoryObjects without its constructor (which builds the 01 targets and a canvas texture, neither available in Node).
const objects=()=>Object.assign(Object.create(MemoryObjects.prototype),{scene:new THREE.Scene(),targets:[],sprite:new THREE.Texture(),car:'00'});
// Three targets like the forest's: each a group of two meshes inside the carriage group, the first with a follower.
function forest(){
  const carriage=new THREE.Group(),originals=new Map();
  const specs=['05-moss','05-snow','05-tree'].map((id,i)=>{
    const group=new THREE.Group();carriage.add(group);
    for(let k=0;k<2;k++){const mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial());group.add(mesh);originals.set(mesh,mesh.material);}
    const followers=[];if(i===0){const patch=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial());patch.add(mesh);carriage.add(patch);originals.set(mesh,mesh.material);followers.push(patch);}
    return {id,group,position:[-6-i,1,-8],aim:[-6-i,1.5,-8],followers};
  });
  return {carriage,specs,originals};
}
function expectOnePerId(o,specs){
  assert.deepEqual(o.targets.map(t=>t.id),specs.map(s=>s.id));
  assert.equal(o.scene.children.filter(n=>n.isGroup).length,3,'three target groups in the scene');
  for(const t of o.targets){
    assert.equal(t.changed.length,0,'recovery records are dropped after success');
    t.group.traverse(m=>{if(m.isMesh){assert.equal(m.userData.memoryId,t.id);assert.equal(m.material.customProgramCacheKey(),'memory-smoke-v2');}});
  }
}
// Dissolve every target of the active carriage to the end; complete() must then hold.
function clear(o){
  o.setCar('05');
  for(const t of o.targets)assert.equal(o.dissolve(t.id),true,t.id);
  for(let i=0;i<40;i++)o.update(.08,false);
  assert.deepEqual(o.targets.map(t=>t.gone),[true,true,true]);
  assert.equal(o.complete(),true);
}

test('a failure in the first visibility pass leaves one record per id after the retry',()=>{
  const o=objects(),{specs,originals}=forest();
  const setCar=o.setCar;let fail=true;
  o.setCar=function(car){if(fail){fail=false;throw new Error('visibility failed once');}return setCar.call(this,car);};
  assert.throws(()=>o.register('05',specs,'05'),/visibility failed once/);
  // The failed call is undone: nothing listed, nothing in the scene, original materials back.
  assert.equal(o.targets.length,0);assert.equal(o.scene.children.length,0);
  for(const [mesh,material] of originals){assert.equal(mesh.material,material);assert.equal(mesh.userData.memoryId,undefined);}
  o.register('05',specs,'05');
  expectOnePerId(o,specs);clear(o);
});

test("an exception in a scene 'added' listener leaves one record per id after the retry",()=>{
  const o=objects(),{specs,originals}=forest();
  let fail=true;specs[2].group.addEventListener('added',()=>{if(fail){fail=false;throw new Error('added listener');}});
  assert.throws(()=>o.register('05',specs,'05'),/added listener/);
  assert.equal(o.targets.length,0);assert.equal(o.scene.children.length,0);
  for(const [mesh,material] of originals){assert.equal(mesh.material,material);assert.equal(mesh.userData.memoryId,undefined);}
  o.register('05',specs,'05');
  expectOnePerId(o,specs);clear(o);
});

test('a record left behind by a failure that could not be undone is replaced, not doubled',()=>{
  const o=objects(),{specs}=forest();
  // Simulate leftovers: two targets added without the visibility pass or settle (as if the cleanup itself failed).
  o.add(specs[0].id,'05',specs[0].group,specs[0].position,specs[0].aim,specs[0].followers);
  o.add(specs[1].id,'05',specs[1].group,specs[1].position,specs[1].aim);
  o.register('05',specs,'05');
  expectOnePerId(o,specs);clear(o);
});

test('a material clone failing on one mesh is undone and the retry registers each id once',()=>{
  const o=objects(),{specs,originals}=forest();
  const mesh=specs[1].group.children[1],clone=mesh.material.clone;let fail=true;
  mesh.material.clone=function(){if(fail){fail=false;throw new Error('clone failed once');}return clone.call(this);};
  assert.throws(()=>o.register('05',specs,'05'),/clone failed once/);
  assert.equal(o.targets.length,0);assert.equal(o.scene.children.length,0);
  for(const [m,material] of originals){assert.equal(m.material,material);assert.equal(m.userData.memoryId,undefined);}
  o.register('05',specs,'05');
  expectOnePerId(o,specs);clear(o);
});
