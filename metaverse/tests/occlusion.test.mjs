import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.js';
import { OCCLUSION, occludes, collectOccluders, buildOccluders, directOccluders, blocked, firstBlocker, hitOccluded, triangleCount } from '../src/occlusion.js';

// Deterministic random numbers so every run raycasts the same scene.
const random=seed=>()=>{seed=(seed*16807)%2147483647;return seed/2147483647;};
// count small triangles (about size metres) spread through a box; indexed by default.
function soup(count,{seed=7,size=.12,min=[-12,1,-10],span=[8,4,4],indexed=true}={}){
  const r=random(seed),position=new Float32Array(count*9);
  for(let t=0;t<count;t++){
    const cx=min[0]+r()*span[0],cy=min[1]+r()*span[1],cz=min[2]+r()*span[2];
    for(let k=0;k<3;k++){position[t*9+k*3]=cx+(r()-.5)*size;position[t*9+k*3+1]=cy+(r()-.5)*size;position[t*9+k*3+2]=cz+(r()-.5)*size;}
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(position,3));
  if(indexed)geometry.setIndex(new THREE.BufferAttribute(Uint32Array.from({length:count*3},(_,i)=>i),1));
  return geometry;
}
const opaque=(options={})=>new THREE.MeshBasicMaterial({side:THREE.DoubleSide,...options});
const glass=()=>opaque({transparent:true,opacity:.2});
const v=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
// Rays from the observation camera position towards random points in the soup, each with a random length.
function rays(count,seed=11){
  const r=random(seed),origin=v(-5.45,2.67,-7.9);
  return Array.from({length:count},()=>{
    const target=v(-12+r()*8,1+r()*4,-10+r()*4);
    return {origin,direction:target.clone().sub(origin).normalize(),distance:.5+r()*5.5};
  });
}
// The contract, written with three's own raycast of the whole meshes: the nearest hit strictly nearer than
// distance-eps whose face material occludes and whose mesh is shown, or null.
function reference(raycaster,meshes,distance,eps=.02){
  const previous=raycaster.far,far=distance-eps;raycaster.far=far;
  const shown=o=>{for(let n=o;n;n=n.parent)if(!n.visible)return false;return true;};
  const hit=raycaster.intersectObjects(meshes,false).find(h=>h.distance<far&&shown(h.object)
    &&occludes(Array.isArray(h.object.material)?h.object.material[h.face.materialIndex]:h.object.material))||null;
  raycaster.far=previous;return hit;
}
// blocked(), firstBlocker() and hitOccluded() against the reference for every ray; returns the blocked count.
const name=object=>object?(object.name||object.userData?.memoryId||`#${object.id}`):'null';
function compare(meshes,occluders,samples){
  const raycaster=new THREE.Raycaster();let positives=0;
  for(const {origin,direction,distance} of samples){
    raycaster.set(origin,direction);
    const expected=reference(raycaster,meshes,distance),label=`ray to ${distance.toFixed(3)}m`;
    assert.equal(blocked(raycaster,occluders,distance),Boolean(expected),label);
    const nearest=firstBlocker(raycaster,occluders,distance);
    assert.equal(Boolean(nearest),Boolean(expected),label);
    // Mesh identity as a boolean with short names: printing two meshes in a failure exhausts the heap (review low 5).
    if(expected){assert.ok(Math.abs(nearest.distance-expected.distance)<1e-6,label);assert.ok(nearest.object===expected.object,`${label}: ${name(nearest.object)} instead of ${name(expected.object)}`);positives++;}
    assert.equal(hitOccluded(raycaster,{distance,point:raycaster.ray.at(distance,v()),object:{userData:{memoryId:'t'}}},{occluders}),Boolean(expected),label);
    assert.equal(raycaster.far,Infinity,'raycaster.far is restored');
  }
  return positives;
}
// Tiny meshes forced through the split path: one triangle per leaf.
const SPLIT={cell:.005,minTriangles:1,leafTriangles:1};
const cast=(x=0,y=0,z=0)=>new THREE.Raycaster(v(x,y,z),v(0,0,-1));
const tri=(x=0,z=-2)=>[x-.4,-.4,z,x+.4,-.4,z,x,.4,z];
function geometry(vertices,{indexed=true,interleaved=false}={}){
  const g=new THREE.BufferGeometry();
  if(interleaved){const a=[];for(let i=0;i<vertices.length;i+=3)a.push(-11,...vertices.slice(i,i+3),22);g.setAttribute('position',new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Float32Array(a),5),3,1));}
  else g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  if(indexed)g.setIndex(new THREE.Uint16BufferAttribute(Array.from({length:vertices.length/3},(_,i)=>i),1));
  return g;
}
const at=(raycaster,occluders,distance=10,eps)=>[blocked(raycaster,occluders,distance,eps),firstBlocker(raycaster,occluders,distance,eps)?.distance??null];

test('(a) split leaves give the same answers as raycasting the whole mesh, and the source index is never written',()=>{
  const mesh=new THREE.Mesh(soup(12000,{size:.45}),opaque());
  mesh.position.set(.3,-.2,.1);mesh.rotation.set(.1,.4,-.05);mesh.scale.setScalar(1.05);mesh.updateMatrixWorld(true);
  const index=mesh.geometry.index,before=index.array.slice(),version=index.version;
  const occluders=buildOccluders([mesh]);
  assert.ok(occluders.leafCount>50,'large mesh is split into many leaves');
  assert.equal(mesh.geometry.index,index);assert.deepEqual(index.array,before);assert.equal(index.version,version);
  const positives=compare([mesh],occluders,rays(400));
  assert.ok(positives>30&&positives<370,`both outcomes are exercised (${positives} blocked of 400)`);
  // A moved source is followed: the same occluders, rays now aimed where it went.
  mesh.position.x+=20;mesh.updateMatrixWorld(true);
  compare([mesh],occluders,rays(60).map(r=>({...r,direction:r.direction.clone().add(v(.5,0,0)).normalize()})));
});

test('(a) small, instanced, morphed, skinned and non-indexed meshes and front/back sides agree with the reference',()=>{
  const small=new THREE.Mesh(soup(500,{seed:3}),opaque({side:THREE.FrontSide}));
  const instanced=new THREE.InstancedMesh(soup(1500,{seed:5}),opaque(),3);
  for(let i=0;i<3;i++)instanced.setMatrixAt(i,new THREE.Matrix4().makeTranslation(0,0,i*.3-.3));
  const morphed=new THREE.Mesh(soup(5000,{seed:9}),opaque());
  morphed.geometry.morphAttributes.position=[soup(5000,{seed:10}).attributes.position];morphed.updateMorphTargets();morphed.morphTargetInfluences[0]=.5;
  const plain=new THREE.Mesh(soup(8000,{seed:13,indexed:false}),opaque({side:THREE.BackSide}));
  const front=new THREE.Mesh(soup(8000,{seed:15,size:.3}),opaque({side:THREE.FrontSide}));
  const meshes=[small,instanced,morphed,plain,front];meshes.forEach(m=>m.updateMatrixWorld(true));
  const occluders=buildOccluders(meshes);
  assert.ok(occluders.leafCount>20,'the large plain meshes are split');
  assert.equal(plain.geometry.index,null,'a non-indexed source gets no index of its own');
  assert.ok(compare(meshes,occluders,rays(300,19))>20);
});

test('(a) overlapping meshes and a second build with other options agree with the reference',()=>{
  const meshes=Array.from({length:4},(_,i)=>{const m=new THREE.Mesh(soup(5000,{seed:61+i*7,size:.45}),opaque());m.position.set((i%3)*.1,0,(i%5)*.05);m.rotation.y=i*.01;m.updateMatrixWorld(true);return m;});
  const fine=buildOccluders(meshes),coarse=buildOccluders(meshes,{cell:.5,leafTriangles:1024});
  assert.notEqual(fine.leafCount,coarse.leafCount,'options take effect');
  assert.ok(compare(meshes,fine,rays(150))>20);compare(meshes,coarse,rays(100,23));compare(meshes,fine,rays(60,29));
});

test('(b) groups with glass and an aligned draw range split exactly; indices stay as they were',()=>{
  const grouped=soup(8000,{seed:19}),groupedIndex=grouped.index.array.slice();
  grouped.addGroup(0,12000,0);grouped.addGroup(12000,12000,1);
  const multi=new THREE.Mesh(grouped,[opaque(),glass()]);multi.updateMatrixWorld(true);
  const ranged=soup(8000,{seed:29}),rangedIndex=ranged.index.array.slice();ranged.setDrawRange(3600,9600);
  const partial=new THREE.Mesh(ranged,opaque());partial.updateMatrixWorld(true);
  const occluders=buildOccluders([multi,partial]);
  assert.ok(occluders.leafCount>20);
  assert.deepEqual(grouped.index.array,groupedIndex);assert.deepEqual(ranged.index.array,rangedIndex);
  compare([multi,partial],occluders,rays(250,31));
});

test('(c) collectOccluders leaves out see-through, hidden, non-mesh and target parts',()=>{
  const root=new THREE.Group(),box=new THREE.BoxGeometry(1,1,1);
  const add=(name,material,parent=root)=>{const mesh=new THREE.Mesh(box,material);mesh.name=name;parent.add(mesh);return mesh;};
  add('wall',new THREE.MeshStandardMaterial());
  add('opaque-transparent-flag',new THREE.MeshStandardMaterial({transparent:true,opacity:1}));
  add('glass',new THREE.MeshBasicMaterial({transparent:true,opacity:.55}));
  add('water',new THREE.MeshStandardMaterial({transparent:true,opacity:.95,depthWrite:false}));
  add('nearly-opaque',new THREE.MeshStandardMaterial({transparent:true,opacity:.89}));
  add('not-drawn',new THREE.MeshStandardMaterial({visible:false}));
  add('mask',new THREE.MeshStandardMaterial({colorWrite:false}));
  add('mixed',[new THREE.MeshStandardMaterial({transparent:true,opacity:.2}),new THREE.MeshStandardMaterial()]);
  add('all-clear',[new THREE.MeshStandardMaterial({transparent:true,opacity:.2}),new THREE.MeshStandardMaterial({visible:false})]);
  add('target',new THREE.MeshStandardMaterial()).userData.memoryId='02-shelf';
  const followers=new THREE.Group();root.add(followers);add('follower',new THREE.MeshStandardMaterial(),followers);
  const lone=add('excluded-mesh',new THREE.MeshStandardMaterial());
  const hidden=new THREE.Group();hidden.visible=false;root.add(hidden);add('hidden-child',new THREE.MeshStandardMaterial(),hidden);
  add('hidden-self',new THREE.MeshStandardMaterial()).visible=false;
  root.add(new THREE.Points(box,new THREE.PointsMaterial()),new THREE.Line(box,new THREE.LineBasicMaterial()),new THREE.Sprite(new THREE.SpriteMaterial()));
  const instanced=new THREE.InstancedMesh(box,new THREE.MeshStandardMaterial(),2);instanced.name='instances';root.add(instanced);
  const excludeMeshes=new Set([followers,lone]),names=collectOccluders([root,root],{excludeMeshes}).map(m=>m.name).sort();
  assert.deepEqual(names,['instances','mixed','opaque-transparent-flag','wall']);
  assert.equal(occludes(null),false);assert.equal(occludes(new THREE.MeshStandardMaterial()),true);
});

test('(d) eps is 2cm and strict: a surface 2cm or less in front of the target hit does not occlude, 2.1cm does',()=>{
  assert.equal(OCCLUSION.eps,.02);
  const plate=distance=>{const mesh=new THREE.Mesh(new THREE.PlaneGeometry(2,2),opaque());mesh.position.set(0,0,-distance);mesh.updateMatrixWorld(true);return mesh;};
  const raycaster=new THREE.Raycaster(v(),v(0,0,-1));
  assert.equal(blocked(raycaster,[plate(3-.015)],3),false);
  assert.equal(blocked(raycaster,[plate(3-.021)],3),true);
  assert.equal(blocked(raycaster,[plate(3-.03)],3,.04),false,'eps is adjustable');
  assert.equal(blocked(raycaster,[plate(.01)],.02),false,'nothing to test when distance-eps is not past near');
  const nearest=firstBlocker(raycaster,[plate(2),plate(1)],3);assert.ok(Math.abs(nearest.distance-1)<1e-6,'firstBlocker reports the nearest');
  const layered=plate(1);layered.layers.set(2);assert.equal(blocked(raycaster,[layered],3),false,'raycaster layers are honoured');
  const hiddenPlate=plate(1);hiddenPlate.visible=false;assert.equal(blocked(raycaster,[hiddenPlate],3),false,'a hidden mesh does not occlude');
  const faded=plate(1);faded.material.transparent=true;faded.material.opacity=.3;assert.equal(blocked(raycaster,[faded],3),false,'materials are read at hit time');
});

// Review findings (codex-review-occlusion.md), one test each; every one failed on the first version.
test('review 1: the answer on each side of an occluder edge does not depend on which point was looked at first',()=>{
  const wall=new THREE.Mesh(new THREE.PlaneGeometry(.5,1),opaque());wall.position.set(-.25,0,-1);wall.updateMatrixWorld(true);
  const occluders=buildOccluders([wall]);
  const look=x=>{const point=v(x,0,-2),raycaster=new THREE.Raycaster(v(),point.clone().normalize());return hitOccluded(raycaster,{point,distance:point.length(),object:{userData:{memoryId:'same'}}},{occluders});};
  assert.deepEqual([look(-.006),look(.006)],[true,false]);
  assert.deepEqual([look(.006),look(-.006)],[false,true]);
});

test('review 2: a moved occluder, an emptied list, another eps and a replaced list entry give fresh answers',()=>{
  const wall=new THREE.Mesh(new THREE.PlaneGeometry(1,1),opaque());wall.position.set(0,0,-1);wall.updateMatrixWorld(true);
  const occluders=buildOccluders([wall]),raycaster=cast(),hit={point:v(0,0,-2),distance:2,object:{userData:{memoryId:'same'}}};
  assert.equal(hitOccluded(raycaster,hit,{occluders}),true);
  wall.position.x=5;wall.updateMatrixWorld(true);
  assert.equal(hitOccluded(raycaster,hit,{occluders}),false,'the wall moved away');
  const near=new THREE.Mesh(new THREE.PlaneGeometry(1,1),opaque());near.position.set(0,0,-1.97);near.updateMatrixWorld(true);
  assert.equal(hitOccluded(raycaster,hit,{occluders:[near]}),true);
  assert.equal(hitOccluded(raycaster,hit,{occluders:[]}),false,'no occluders');
  assert.equal(hitOccluded(raycaster,hit,{occluders:[near],eps:.04}),false,'eps .04 lets 3cm through');
  const list=[new THREE.Mesh(geometry(tri(0)),opaque())];assert.equal(blocked(cast(8),list,10),false);
  list[0]=new THREE.Mesh(geometry(tri(8)),opaque());assert.equal(blocked(cast(8),list,10),true,'same length, new contents');
});

test('review 3: building never reorders an index another mesh draws a part of, nor one shared through its storage',()=>{
  const a=new THREE.Mesh(geometry([...tri(6),...tri(0)]),opaque()),b=new THREE.Mesh(a.geometry.clone(),opaque());
  b.geometry.setIndex(a.geometry.index);b.geometry.setDrawRange(0,3);
  assert.ok(reference(cast(6),[b],10));
  const occluders=buildOccluders([a,b],{...SPLIT,inPlace:true});
  assert.deepEqual([...a.geometry.index.array],[0,1,2,3,4,5]);
  assert.ok(reference(cast(6),[b],10),'b still draws and hits the same triangle');
  assert.deepEqual(at(cast(6),occluders),[true,2]);
  const c=new THREE.Mesh(geometry([...tri(6),...tri(0)]),opaque()),d=new THREE.Mesh(geometry([...tri(0),...tri(6)]),opaque());
  d.geometry.setIndex(new THREE.BufferAttribute(c.geometry.index.array,1));
  const first=buildOccluders([c],{...SPLIT,inPlace:true});buildOccluders([d],{...SPLIT,inPlace:true});
  assert.deepEqual([...c.geometry.index.array],[0,1,2,3,4,5]);
  assert.deepEqual(at(cast(6),first),[true,2]);
});

test('review 4: replaced or edited positions, index and groups are never answered from old leaves',()=>{
  const moved=new THREE.Mesh(geometry(tri(0)),opaque()),kept=buildOccluders([moved],SPLIT);
  moved.geometry.setAttribute('position',geometry(tri(8)).attributes.position);moved.geometry.computeBoundingBox();moved.geometry.computeBoundingSphere();
  assert.deepEqual(at(cast(8),buildOccluders([moved],SPLIT)),[true,2],'rebuilt');
  assert.deepEqual(at(cast(8),kept),[true,2],'built before the change');
  const indexed=new THREE.Mesh(geometry([...tri(0),...tri(8)]),opaque());indexed.geometry.setIndex([0,1,2]);buildOccluders([indexed],SPLIT);
  indexed.geometry.setIndex([3,4,5]);assert.deepEqual(at(cast(8),buildOccluders([indexed],SPLIT)),[true,2],'replaced index of the same length');
  const g=geometry([...tri(0),...tri(5)]);g.addGroup(0,3,0);g.addGroup(3,3,1);const two=new THREE.Mesh(g,[opaque(),glass()]);
  buildOccluders([two],SPLIT);g.clearGroups();g.addGroup(3,3,0);g.addGroup(0,3,1);
  assert.deepEqual(at(cast(5),buildOccluders([two],SPLIT)),[true,2],'swapped groups');
  const woven=new THREE.Mesh(geometry([...tri(0),...tri(8)],{interleaved:true}),opaque()),wovenKept=buildOccluders([woven],SPLIT),p=woven.geometry.attributes.position;
  for(let i=0;i<p.count;i++)p.setX(i,p.getX(i)+20);p.needsUpdate=true;woven.geometry.computeBoundingBox();woven.geometry.computeBoundingSphere();
  assert.deepEqual(at(cast(20),buildOccluders([woven],SPLIT)),[true,2],'edited interleaved positions');
  assert.deepEqual(at(cast(20),wovenKept),[true,2]);
});

test('review 5: a moved instance and a posed skeleton are found where they are drawn',()=>{
  const instanced=new THREE.InstancedMesh(geometry(tri()),opaque(),1);instanced.setMatrixAt(0,new THREE.Matrix4());
  const occluders=buildOccluders([instanced]);assert.equal(blocked(cast(8),occluders,10),false);
  instanced.setMatrixAt(0,new THREE.Matrix4().makeTranslation(8,0,0));instanced.instanceMatrix.needsUpdate=true;instanced.computeBoundingSphere();instanced.computeBoundingBox();
  assert.deepEqual(at(cast(8),occluders),[true,2]);
  const g=geometry(tri());g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(Array(12).fill(0),4));g.setAttribute('skinWeight',new THREE.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
  const skin=new THREE.SkinnedMesh(g,opaque()),bone=new THREE.Bone();skin.add(bone);skin.bind(new THREE.Skeleton([bone]));skin.updateMatrixWorld(true);
  const posed=buildOccluders([skin]);
  bone.position.x=8;skin.updateMatrixWorld(true);skin.skeleton.update();skin.computeBoundingBox();skin.computeBoundingSphere();
  assert.deepEqual(at(cast(8),posed),[true,2]);
});

test('review 6: a split mesh under a non-uniformly scaled parent with a rotation (shear) is still hit',()=>{
  const parent=new THREE.Group(),mesh=new THREE.Mesh(geometry([-1,-1,-2,.95,.9,-2,1,1,-2,...tri(0,20)]),opaque());
  parent.scale.set(6,1,1);mesh.rotation.z=-Math.PI/4;parent.add(mesh);parent.updateMatrixWorld(true);
  const point=v(.9,.885,-2).applyMatrix4(mesh.matrixWorld),raycaster=cast(point.x,point.y,0);
  assert.ok(reference(raycaster,[mesh],10));
  assert.deepEqual(at(raycaster,buildOccluders([mesh],SPLIT)),[true,2]);
});

test('review 7: a glass face of a multi-material mesh never occludes, split or not; opaque faces behind it still do',()=>{
  // Both material orders: hits report the face's own group material, not material 0.
  for(const [first,second] of [[0,1],[1,0]])for(const options of [{},SPLIT]){
    const materials=[];materials[first]=opaque();materials[second]=glass();
    const g=geometry([...tri(0),...tri(5),...tri(5,-3)]);g.addGroup(0,3,first);g.addGroup(3,3,second);g.addGroup(6,3,first);
    const mesh=new THREE.Mesh(g,materials);mesh.updateMatrixWorld(true);
    const occluders=buildOccluders([mesh],options);
    assert.deepEqual(at(cast(5),occluders,2.5),[false,null],'only glass before 2.5m');
    assert.deepEqual(at(cast(5),occluders,10),[true,3],'the opaque face behind the glass');
    assert.deepEqual(at(cast(0),occluders),[true,2]);
  }
});

test('review 8: a surface exactly eps in front of the target hit does not occlude',()=>{
  const plate=new THREE.Mesh(geometry(tri(0,0)),opaque());plate.position.z=-2.98;plate.updateMatrixWorld(true);
  assert.deepEqual(at(cast(),[plate],3),[false,null]);
  assert.deepEqual(at(cast(),[plate],3.001),[true,2.98]);
});

test('review 9: a draw range that ends inside a triangle answers like three raycasting the mesh',()=>{
  const g=geometry([...tri(0),...tri(8)]);g.setDrawRange(0,2);const mesh=new THREE.Mesh(g,opaque());
  assert.ok(reference(cast(),[mesh],10),'three tests the started triangle');
  assert.deepEqual(at(cast(),buildOccluders([mesh],SPLIT)),[true,2]);
  const aligned=geometry([...tri(0),...tri(8)]);aligned.setDrawRange(3,3);const part=buildOccluders([new THREE.Mesh(aligned,opaque())],SPLIT);
  assert.deepEqual([at(cast(8),part),at(cast(),part)],[[true,2],[false,null]]);
});

test('review 10: hidden meshes stay out even as their own or a nested root; assumeVisible admits a loading carriage',()=>{
  const root=new THREE.Group(),hidden=new THREE.Group(),under=new THREE.Mesh(geometry(tri(0)),opaque()),solid=new THREE.Mesh(geometry(tri(2)),opaque());
  hidden.visible=false;hidden.add(under);root.add(hidden,solid);
  assert.deepEqual(collectOccluders([root,under]),[solid],'a nested root under a hidden group');
  const alone=new THREE.Mesh(geometry(tri(0)),opaque());alone.visible=false;
  assert.deepEqual(collectOccluders(alone),[],'a hidden mesh as root');
  const carriage=new THREE.Group(),inside=new THREE.Mesh(geometry(tri(0)),opaque());carriage.add(inside);carriage.visible=false;
  assert.deepEqual(collectOccluders(carriage),[]);
  assert.deepEqual(collectOccluders(carriage,{assumeVisible:new Set([carriage])}),[inside]);
  // Collected while loading, then queried: occludes only once the carriage is shown.
  inside.updateMatrixWorld(true);const occluders=buildOccluders([inside]);
  assert.equal(blocked(cast(),occluders,10),false);carriage.visible=true;assert.equal(blocked(cast(),occluders,10),true);
});

test('review 11: huge finite coordinates end the octree instead of recursing without end',()=>{
  const vertices=[];for(let i=0;i<4096;i++){const x=i<2048?1e17:2e17;vertices.push(x,-1,-1,x,1,-1,x,0,1);}
  const mesh=new THREE.Mesh(geometry(vertices),opaque());
  assert.doesNotThrow(()=>buildOccluders([mesh]));
});

test('final review medium 2: building never installs bounding volumes on the meshes, so a later edit still raycasts right',()=>{
  const plane=()=>{const m=new THREE.Mesh(new THREE.PlaneGeometry(1,1),opaque());m.position.z=-2;m.updateMatrixWorld(true);return m;};
  const untouched=plane(),watched=plane(),instanced=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1),opaque(),1);
  instanced.setMatrixAt(0,new THREE.Matrix4().makeTranslation(0,0,-2));instanced.updateMatrixWorld(true);
  const occluders=buildOccluders([watched,instanced]);
  assert.equal(watched.geometry.boundingBox,null);assert.equal(watched.geometry.boundingSphere,null);
  assert.equal(instanced.boundingBox,null);assert.equal(instanced.geometry.boundingBox,null);
  // A careful caller edits the vertices and refreshes the sphere three needs; the box was never set.
  for(const mesh of [untouched,watched]){
    const p=mesh.geometry.attributes.position;for(let i=0;i<p.count;i++)p.setX(i,p.getX(i)+8);
    p.needsUpdate=true;mesh.geometry.computeBoundingSphere();
  }
  assert.ok(reference(cast(8),[untouched],10));
  assert.ok(reference(cast(8),[watched],10),'the original raycast of a mesh that was built still hits');
  assert.deepEqual(at(cast(8),occluders),[true,2]);
});

test('accept replaces the occluder rule: the index then answers like raycasting the meshes, filtered by accept only',()=>{
  const tag=(mesh,id)=>{mesh.traverse(n=>{if(n.isMesh)n.userData.memoryId=id;});return mesh;};
  const big=tag(new THREE.Mesh(soup(9000,{seed:81,size:.45}),opaque({transparent:true,opacity:.3})),'big');
  const small=tag(new THREE.Mesh(soup(600,{seed:83,size:.45}),opaque()),'small');small.visible=false;
  const meshes=[big,small];meshes.forEach(m=>m.updateMatrixWorld(true));
  let gone=null;const index=buildOccluders(meshes,{accept:mesh=>mesh.userData.memoryId!==gone});
  assert.ok(index.leafCount>10);
  const raycaster=new THREE.Raycaster();let found=0;
  for(gone of [null,'big']){
    for(const {origin,direction} of rays(250,85)){
      raycaster.set(origin,direction);
      const expected=raycaster.intersectObjects(meshes,false).find(h=>h.distance<6&&h.object.userData.memoryId!==gone)||null;
      const actual=index.firstBlocker(raycaster,6,0);
      // Identity as a boolean, short ids in the message (comparing the meshes themselves exhausted the heap).
      assert.ok((actual?.object??null)===(expected?.object??null),`gone=${gone}: ${name(actual?.object)} instead of ${name(expected?.object)}`);
      if(expected){assert.ok(Math.abs(actual.distance-expected.distance)<1e-6);found++;}
    }
  }
  assert.ok(found>50,`hits are exercised (${found})`);
});

// Times one geometry: build, one full raycast of the source, blocked() for rays that end blocked or clear,
// and firstBlocker().
function bench(t,label,geometry,samples){
  const mesh=new THREE.Mesh(geometry,opaque());mesh.updateMatrixWorld(true);
  let started=performance.now();const occluders=buildOccluders([mesh]);const buildMs=performance.now()-started;
  const raycaster=new THREE.Raycaster(),full=samples.slice(0,3);
  started=performance.now();for(const {origin,direction,distance} of full){raycaster.set(origin,direction);reference(raycaster,[mesh],distance);}
  const fullMs=(performance.now()-started)/full.length;
  const times={true:[],false:[]},nearest=[];
  for(const {origin,direction,distance} of samples){
    raycaster.set(origin,direction);let begin=performance.now();const answer=blocked(raycaster,occluders,distance);times[answer].push(performance.now()-begin);
    begin=performance.now();firstBlocker(raycaster,occluders,distance);nearest.push(performance.now()-begin);
  }
  const mean=list=>list.length?(list.reduce((a,b)=>a+b,0)/list.length).toFixed(2):'-',worst=list=>list.length?Math.max(...list).toFixed(2):'-';
  t.diagnostic(`${label}: ${triangleCount(geometry)} triangles, ${occluders.leafCount} leaves, build ${buildMs.toFixed(0)}ms, full source raycast ${fullMs.toFixed(1)}ms/ray`);
  t.diagnostic(`${label}: blocked() ${mean(times.true)}ms (blocked rays, n=${times.true.length}, max ${worst(times.true)}), ${mean(times.false)}ms (clear rays, n=${times.false.length}, max ${worst(times.false)}); firstBlocker() ${mean(nearest)}ms (max ${worst(nearest)})`);
  for(const {origin,direction,distance} of full){raycaster.set(origin,direction);assert.equal(blocked(raycaster,occluders,distance),Boolean(reference(raycaster,[mesh],distance)));}
  const all=[...times.true,...times.false],average=all.reduce((a,b)=>a+b,0)/all.length;
  assert.ok(average*4<fullMs,`${label}: leaves must be clearly faster (${average.toFixed(2)} vs ${fullMs.toFixed(1)}ms)`);
}

test('review g3b low 1: at the same distance the mesh earlier in the list wins, in the index and in the direct fallback',()=>{
  // Five overlapping target planes at the same depth, listed right to left so the tree (sorted by centre) visits
  // the last one first. three's raycast of the list returns the first one (stable sort); so must the index.
  const planes=[.5,.25,0,-.25,-.5].map((x,i)=>{const m=new THREE.Mesh(new THREE.PlaneGeometry(2,2),opaque());m.position.set(x,0,-3);m.name=`02-${i}`;m.userData.memoryId=m.name;m.updateMatrixWorld(true);return m;});
  const raycaster=cast(0,0,0),expected=raycaster.intersectObjects(planes,false)[0].object;
  assert.equal(name(expected),'02-0');
  for(const [label,index] of [['index',buildOccluders(planes,{accept:()=>true})],['index, split',buildOccluders(planes,{accept:()=>true,...SPLIT})],['direct',directOccluders(planes,{accept:()=>true})],['occluders',buildOccluders(planes)]]){
    for(const x of [-.05,0,.05]){
      const found=index.firstBlocker(cast(x,0,0),6,0);
      assert.ok(found?.object===planes[0],`${label} at x=${x}: ${name(found?.object)} instead of 02-0`);
    }
  }
});

test('review g3b low 6: with roots, a mesh removed from under them stops occluding; put back, it occludes again',()=>{
  const root=new THREE.Group(),plane=new THREE.Mesh(new THREE.PlaneGeometry(1,1),opaque());plane.position.z=-2;root.add(plane);root.updateMatrixWorld(true);
  for(const occluders of [buildOccluders([plane],{roots:[root]}),directOccluders([plane],{roots:[root]})]){
    assert.deepEqual(at(cast(),occluders),[true,2]);
    root.remove(plane);
    assert.deepEqual(at(cast(),occluders),[false,null],'detached from the root, visible and with its last matrix');
    root.add(plane);root.updateMatrixWorld(true);
    assert.deepEqual(at(cast(),occluders),[true,2]);
  }
});

test('review g3b medium 1: the direct fallback answers like the index and the reference, with the same rules',()=>{
  const meshes=Array.from({length:3},(_,i)=>{const m=new THREE.Mesh(soup(3000,{seed:91+i*5,size:.45}),i===1?glass():opaque());m.position.set(i*.1,0,0);m.updateMatrixWorld(true);return m;});
  const hidden=new THREE.Mesh(soup(800,{seed:97,size:.45}),opaque());hidden.visible=false;hidden.updateMatrixWorld(true);
  const all=[...meshes,hidden],direct=directOccluders(all);
  assert.equal(direct.leafCount,0);
  assert.ok(compare(all,direct,rays(120,101))>20);
  const index=buildOccluders(all),raycaster=new THREE.Raycaster();
  for(const {origin,direction,distance} of rays(120,103)){
    raycaster.set(origin,direction);
    assert.equal(direct.blocked(raycaster,distance),index.blocked(raycaster,distance));
  }
});

test('timing: split leaves against one full raycast of the source (recorded, loose bound)',t=>{
  bench(t,'uniform 80k',soup(80000,{seed:43}),rays(60,47));
});

// The forest-sized runs take several seconds; run them with OCCLUSION_BENCH=1 npm test.
test('timing: forest-sized meshes (1,145,368 triangles; 38 overlapping meshes)',{skip:!process.env.OCCLUSION_BENCH&&'set OCCLUSION_BENCH=1'},t=>{
  bench(t,'uniform forest-size',soup(1145368,{seed:43}),rays(60,47));
  const meshes=Array.from({length:38},(_,i)=>{const m=new THREE.Mesh(soup(30000,{seed:61+i*7,size:.03}),opaque());m.position.set((i%3)*.1,0,(i%5)*.05);m.updateMatrixWorld(true);return m;});
  globalThis.gc?.();const heap=process.memoryUsage().heapUsed;
  const started=performance.now(),occluders=buildOccluders(meshes),buildMs=performance.now()-started;
  globalThis.gc?.();const heapMb=(process.memoryUsage().heapUsed-heap)/1048576;
  const raycaster=new THREE.Raycaster(),times=[];
  for(const {origin,direction,distance} of rays(120,67)){raycaster.set(origin,direction);const begin=performance.now();blocked(raycaster,occluders,distance);times.push(performance.now()-begin);}
  times.sort((a,b)=>a-b);
  t.diagnostic(`38 overlapping 3cm: ${occluders.leafCount} leaves, build ${buildMs.toFixed(0)}ms, heap held ${globalThis.gc?heapMb.toFixed(1)+'MB':'(run node --expose-gc)'}, blocked() mean ${(times.reduce((a,b)=>a+b,0)/times.length).toFixed(2)}ms p95 ${times[Math.floor(times.length*.95)].toFixed(2)} max ${times.at(-1).toFixed(2)}`);
  assert.ok(times.at(-1)<50,'no single test takes a frame-breaking time');
});
