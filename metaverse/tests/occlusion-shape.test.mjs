import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.js';
import { shapeOf, matchesShape } from '../src/occlusion.js';

// refresh() compares a mesh with its stored shape in place (matchesShape) instead of building shapeOf() again
// and comparing the lists. Both must give the same answer for every change that alters what a raycast can hit.
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const meshes=()=>{
  const plain=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial());
  const grouped=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),[0,1,2,3,4,5].map(()=>new THREE.MeshBasicMaterial()));
  const interleaved=new THREE.BufferGeometry(),buffer=new THREE.InterleavedBuffer(new Float32Array(18),6);
  interleaved.setAttribute('position',new THREE.InterleavedBufferAttribute(buffer,3,0));
  const morphed=new THREE.Mesh(new THREE.SphereGeometry(1,8,6),new THREE.MeshBasicMaterial());
  morphed.geometry.morphAttributes.position=[morphed.geometry.attributes.position.clone()];
  const instanced=new THREE.InstancedMesh(new THREE.SphereGeometry(1,8,6),new THREE.MeshBasicMaterial(),4);
  return {plain,grouped,interleaved:new THREE.Mesh(interleaved,new THREE.MeshBasicMaterial()),morphed,instanced,empty:new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial())};
};
const changes={
  'nothing':m=>{},
  'position version':m=>{const p=m.geometry.attributes.position;if(p)p.isInterleavedBufferAttribute?p.data.needsUpdate=true:p.needsUpdate=true;},
  'new position attribute':m=>m.geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(9),3)),
  'index version':m=>{if(m.geometry.index)m.geometry.index.needsUpdate=true;},
  'new index':m=>m.geometry.setIndex([0,1,2]),
  'draw range':m=>m.geometry.setDrawRange(0,3),
  'new geometry':m=>{m.geometry=m.geometry.clone();},
  'group edited':m=>{if(m.geometry.groups[0])m.geometry.groups[0].count=3;},
  'group added':m=>m.geometry.addGroup(0,3,0),
  'material list':m=>{m.material=[].concat(m.material,new THREE.MeshBasicMaterial());},
  'morph removed':m=>{m.geometry.morphAttributes={};},
  'instance matrix':m=>{if(m.isInstancedMesh)m.instanceMatrix.needsUpdate=true;},
  'instance count':m=>{if(m.isInstancedMesh)m.count=2;},
};
test('matchesShape agrees with comparing a fresh shapeOf for every kind of change',()=>{
  let checked=0,differed=0;
  for(const [change,apply] of Object.entries(changes)){
    for(const [name,mesh] of Object.entries(meshes())){
      const before=shapeOf(mesh);apply(mesh);
      assert.equal(matchesShape(before,mesh),same(before,shapeOf(mesh)),`${name}: ${change}`);
      if(!matchesShape(before,mesh))differed++;
      if(change==='nothing')assert.equal(matchesShape(before,mesh),true,name);
      checked++;
    }
  }
  assert.ok(checked>=70);assert.ok(differed>=40,`only ${differed} changes noticed`);
});
