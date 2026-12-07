import * as THREE from '../../vendor/three/three.module.js';
import {TRAIN} from '../config.js';
import {buildForestMoss,buildForestSnow} from './forest.js';

// The forest-only three.js addons (GLTFLoader with its SkeletonUtils, BufferGeometryUtils) are imported by load(),
// with the GLB, so the first page does not fetch them. A failed import fails load() like a failed download.
let mergeGeometries;
const loadAddons=()=>Promise.all([
 import('../../vendor/three/addons/loaders/GLTFLoader.js'),
 import('../../vendor/three/addons/utils/BufferGeometryUtils.js'),
]).then(([loader,utils])=>{mergeGeometries=utils.mergeGeometries;return loader.GLTFLoader;});
const label=node=>node.userData.name||node.name;
// A multi-primitive glTF mesh loads as a named Group of primitive meshes: name those by their node.
const sourceLabel=mesh=>mesh.userData.name||(mesh.parent?.userData.name?`${mesh.parent.userData.name} / ${mesh.name}`:mesh.name);
// Real Blender geometry, with only an axis conversion and a clear walking lane.
export function buildForestGLTFCarriage(){
 const group=new THREE.Group();group.name='forest-blender-05';
 const transform=new THREE.Group();transform.rotation.y=Math.PI/2;transform.position.set(-7,TRAIN.floorY-.13,TRAIN.centerZ);group.add(transform);
 const tree=new THREE.Group();
 const snow=buildForestSnow();group.add(snow.base);
 // The gaze target is the restored moss mound. The GLB moss fragments only follow its dissolve,
 // so they do not widen the target's bounds (portrait framing) or its pick area.
 const moss=buildForestMoss(),mossPatches=new THREE.Group();mossPatches.name='forest-moss-patches';group.add(moss.base,mossPatches);
 const targets=[
  {...moss.target,followers:[mossPatches]},
  snow.target,
  // On the bonsai's lower canopy: the whole scene's first opaque hit from both the landscape and portrait views.
  {id:'05-tree',group:tree,position:[0,0,0],aim:[-10.6295,TRAIN.floorY+2.1501,TRAIN.centerZ+1.5704]},
 ];
 const spec={group,targets,loaded:false,load:null};
 let loading;
 // A failed download or preparation is not cached: the next load() downloads again.
 spec.load=()=>loading||(loading=loadAddons().then(GLTFLoader=>new GLTFLoader().loadAsync(new URL('../../assets/models/forest.glb',import.meta.url).href)).then(gltf=>{
  const model=gltf.scene;model.name='blender-forest-model';transform.add(model);
  // World matrices below need the model in place; on any failure take it out again so a retry attaches one copy,
  // and free what this attempt made. The moss mound, its rock and the snow are reused and never in it.
  const attempt={geometries:new Set(),materials:new Set()};
  try{return prepare(model,gltf,attempt);}
  catch(error){release(model,attempt);transform.remove(model);mossPatches.clear();tree.clear();throw error;}
 }).catch(error=>{loading=null;throw error;}));
 // Everything a failed attempt owns: the parsed model (also the parts already moved under mossPatches and tree),
 // meshes taken out for merging, clones waiting to be merged, replaced materials, textures and their image bitmaps.
 const release=(model,attempt)=>{
  const geometries=new Set(attempt.geometries),materials=new Set(attempt.materials),textures=new Set();
  for(const root of [model,mossPatches,tree])root.traverse(node=>{
   if(!node.isMesh)return;if(node.isInstancedMesh)node.dispose();
   geometries.add(node.geometry);for(const material of [].concat(node.material))materials.add(material);
  });
  for(const geometry of geometries)geometry.dispose();
  for(const material of materials){for(const value of Object.values(material))if(value?.isTexture)textures.add(value);material.dispose();}
  for(const texture of textures){texture.dispose();texture.source?.data?.close?.();}
 };
 const prepare=(model,gltf,attempt)=>{
  const island=new THREE.Group();island.name='forest-island-clearance';island.position.x=-1.65;island.scale.x=.55;model.add(island);
  const islandParts=[];let mossNode,treeNode;
  model.traverse(node=>{
   const name=label(node);
   if(/^Granite (ascent|crown|monolith)/.test(name)||/^MOSS |^MAIN BONSAI |^SMALL PINE /.test(name)&&!node.isMesh)islandParts.push(node);
   if(name==='MOSS | root and rock crack patches'){mossNode=node;islandParts.push(node);}
   if(name==='MAIN BONSAI | layered mountain pine')treeNode=node;
  });
  // Move only the outermost match. Nested matches (needle foliage under MAIN BONSAI or SMALL PINE)
  // stay under their tree root and keep its transform.
  const selected=new Set(islandParts),roots=[...selected].filter(node=>{for(let p=node.parent;p;p=p.parent)if(selected.has(p))return false;return true;});
  for(const node of roots)island.add(node);
  if(!mossNode||!treeNode)throw new Error('Forest GLB is missing moss or main bonsai nodes');
  const correctedMaterials=new Set();
  model.traverse(mesh=>{
   if(!mesh.isMesh)return;
   const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
   if(!mesh.geometry.attributes.uv&&materials.some(m=>m.map||m.normalMap||m.roughnessMap)){
    const p=mesh.geometry.attributes.position,n=mesh.geometry.attributes.normal,uv=[];
    for(let i=0;i<p.count;i++){
     const nx=Math.abs(n.getX(i)),ny=Math.abs(n.getY(i)),nz=Math.abs(n.getZ(i));
     uv.push((nx>ny&&nx>nz?p.getZ(i):p.getX(i))*.5,(ny>nx&&ny>nz?p.getZ(i):p.getY(i))*.5);
    }
    mesh.geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
   }
   for(const material of materials){
    if(correctedMaterials.has(material))continue;correctedMaterials.add(material);
    // These Blender procedural colors were not baked into glTF (default white).
    if(!material.map&&material.color.r===1&&material.color.g===1&&material.color.b===1){
      if(/bark/i.test(material.name))material.color.setHex(0x68564a);
      else if(/bronze|brass/i.test(material.name))material.color.setHex(0x9b8050);
      else if(/pine litter/i.test(material.name))material.color.setHex(0x59624c);
      else if(/granite/i.test(material.name))material.color.setHex(0x96978b);
    }

    if(/pine needles/i.test(material.name)){material.sheen=0;material.roughness=.9;}
    if(material.normalMap)material.normalScale.set(.35,.35);
    material.envMapIntensity=.35;
    // Keep Blender's physical glass/water, without a second full-scene render pass.
    if(material.transmission>0){material.transmission=0;material.transparent=true;material.opacity=/water/i.test(material.name)?.35:.08;material.depthWrite=false;}
   }
   mesh.castShadow=false;mesh.receiveShadow=false;
  });
  group.updateMatrixWorld(true);
  // Attach real imported nodes with their final world transforms preserved.
  mossPatches.attach(mossNode);tree.attach(treeNode);
  for(const root of [mossPatches,tree])root.traverse(mesh=>{
   if(!mesh.isMesh)return;
   const convert=m=>{attempt.materials.add(m);const next=new THREE.MeshStandardMaterial();THREE.MeshStandardMaterial.prototype.copy.call(next,m);return next;};
   mesh.material=Array.isArray(mesh.material)?mesh.material.map(convert):convert(mesh.material);
   // The bonsai needles are double-sided and become transparent as a memory target, which would draw each of
   // their 103,680 triangles twice (back faces, then front faces). One pass looks the same here, also mid-dissolve.
   if(root===tree)for(const material of [].concat(mesh.material))if(/pine needles/i.test(material.name))material.forceSinglePass=true;
  });
  // Repeated GLB meshes share one vertex buffer and per-instance transforms.
  model.updateMatrixWorld(true);
  const inverse=model.matrixWorld.clone().invert(),buckets=new Map(),staticMeshes=[],repeated=new Map();
  model.traverse(mesh=>{if(mesh.isMesh)staticMeshes.push(mesh);});
  const sourceMeshCount=staticMeshes.length;
  const originals=new Set(staticMeshes.map(m=>m.geometry));
  for(const mesh of staticMeshes){attempt.geometries.add(mesh.geometry);for(const material of [].concat(mesh.material))attempt.materials.add(material);}
  for(const mesh of staticMeshes){
    if(Array.isArray(mesh.material))continue;
    const key=mesh.geometry.uuid+':'+mesh.material.uuid;
    if(!repeated.has(key))repeated.set(key,[]);repeated.get(key).push(mesh);
  }
  let instanceBatches=0,instanceCount=0;
  for(const meshes of repeated.values()){
    if(meshes.length>1&&!meshes[0].material.transparent){
      const batch=new THREE.InstancedMesh(meshes[0].geometry,meshes[0].material,meshes.length);
      batch.name='blender-instances-'+meshes[0].material.name;
      batch.userData.sourceNodes=meshes.map(sourceLabel);
      meshes.forEach((mesh,i)=>{batch.setMatrixAt(i,new THREE.Matrix4().multiplyMatrices(inverse,mesh.matrixWorld));mesh.removeFromParent();});
      batch.instanceMatrix.needsUpdate=true;batch.computeBoundingBox();batch.computeBoundingSphere();model.add(batch);
      instanceBatches++;instanceCount+=meshes.length;continue;
    }
    for(const mesh of meshes){
      const geometry=mesh.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse,mesh.matrixWorld));attempt.geometries.add(geometry);
      if(!geometry.attributes.uv)geometry.setAttribute('uv',new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count*2),2));
      for(const key of Object.keys(geometry.attributes))if(!['position','normal','uv'].includes(key))geometry.deleteAttribute(key);
      if(!geometry.attributes.normal)geometry.computeVertexNormals();
      const key=mesh.material.uuid+Boolean(geometry.index);
      if(!buckets.has(key))buckets.set(key,{material:mesh.material,geometries:[],names:[]});
      buckets.get(key).geometries.push(geometry);buckets.get(key).names.push(sourceLabel(mesh));mesh.removeFromParent();
    }
  }
  for(const {material,geometries,names} of buckets.values()){
    const merged=mergeGeometries(geometries,false);if(!merged)throw new Error('Forest static mesh merge failed');
    const mesh=new THREE.Mesh(merged,material);mesh.name='blender-static-'+material.name;mesh.userData.sourceNodes=names;model.add(mesh);
    // Freed here, so a later bucket's failure must not free them again.
    for(const geometry of geometries){geometry.dispose();attempt.geometries.delete(geometry);}
  }
  const retained=new Set();for(const root of [model,mossPatches,tree])root.traverse(n=>{if(n.isMesh)retained.add(n.geometry);});
  for(const geometry of originals)if(!retained.has(geometry))geometry.dispose();
  // Statistics become visible only for a prepared model.
  spec.sourceMeshCount=sourceMeshCount;spec.staticBatches=buckets.size;spec.instanceBatches=instanceBatches;spec.instanceCount=instanceCount;
  spec.source=gltf.asset;group.userData.model='forest.glb';
  spec.loaded=true;return spec;
 };
 return spec;
}
