import * as THREE from '../vendor/three/three.module.js';

// Occlusion for gaze picks: a memory target hit by the gaze ray counts only when no opaque, visible scene mesh
// lies between the camera and that hit. Large static meshes are split into octree leaves (index runs of a
// private copy of their index) and a bounding-volume tree over all leaves and small meshes lets one test visit
// only what the ray passes. Anything the split cannot follow exactly (a moved or edited mesh, skinning, morph
// targets, batched meshes) is tested with the mesh's own three.js raycast instead.
// cell: smallest leaf size in world metres. leafTriangles: a leaf is split further while it holds more.
export const OCCLUSION=Object.freeze({cell:.25,leafTriangles:256,minTriangles:4096,eps:.02,minOpacity:.9});

// A material blocks the view unless it is see-through or not drawn at all.
export function occludes(material){
  if(!material||material.visible===false||material.colorWrite===false)return false;
  return !(material.transparent&&(material.opacity<OCCLUSION.minOpacity||material.depthWrite===false));
}
const materialOf=(mesh,materialIndex=0)=>Array.isArray(mesh.material)?mesh.material[materialIndex]:mesh.material;
const shown=object=>{for(let n=object;n;n=n.parent)if(!n.visible)return false;return true;};
// Shown, and (when roots are given) still attached under one of them: a mesh removed from the scene keeps
// visible=true and its last matrix, so without the roots it would go on occluding until the next collection.
const shownWithin=(object,roots)=>{
  let inside=!roots;
  for(let n=object;n;n=n.parent){if(!n.visible)return false;if(!inside&&roots.has(n))inside=true;}
  return inside;
};

// Opaque, visible meshes under roots. Points, lines and sprites are not meshes and never occlude.
// excludeMeshes may hold meshes or whole groups (every target's parts, followers included); meshes carrying
// userData.memoryId are always left out. Visibility is read up the whole parent chain; assumeVisible names
// objects to treat as shown (a carriage group that is still hidden while it loads). Queries check visibility
// and materials again at hit time, so a mesh hidden or faded after collection does not occlude.
export function collectOccluders(roots,{excludeMeshes=new Set(),assumeVisible=new Set()}={}){
  const list=[],seen=new Set();
  for(const root of [].concat(roots)){
    if(!root)continue;
    root.traverse(node=>{
      if(!node.isMesh||seen.has(node)||node.userData?.memoryId)return;
      for(let n=node;n;n=n.parent)if(excludeMeshes.has(n)||!n.visible&&!assumeVisible.has(n))return;
      if(![].concat(node.material).some(occludes))return;
      seen.add(node);list.push(node);
    });
  }
  return list;
}

const slotCount=geometry=>geometry.index?geometry.index.count:geometry.attributes.position.count;
export const triangleCount=geometry=>Math.floor(slotCount(geometry)/3);
const morphed=mesh=>{const attributes=mesh.geometry?.morphAttributes;for(const key in attributes)if(attributes[key]?.length)return true;return false;};
// Meshes whose drawn shape is not their stored positions and matrix: always tested with their own raycast.
const live=mesh=>mesh.isSkinnedMesh||mesh.isBatchedMesh||morphed(mesh);
// three's raycast reads three slots from any start below the range end; only whole-triangle ranges split exactly.
const whole=n=>n===Infinity||n%3===0;
const aligned=(geometry,material)=>whole(geometry.drawRange.start)&&whole(geometry.drawRange.count)
  &&(!Array.isArray(material)||geometry.groups.every(g=>whole(g.start)&&whole(g.count)));
const splittable=(mesh,minTriangles)=>mesh.isMesh&&!mesh.isInstancedMesh&&!live(mesh)&&Boolean(mesh.geometry?.attributes.position)
  &&triangleCount(mesh.geometry)>=minTriangles&&aligned(mesh.geometry,mesh.material);

// Everything about a mesh that changes what its raycast can hit, apart from its matrix. Compared by identity
// and version, so a replaced or edited attribute, index, group list, draw range or instance set is noticed.
export function shapeOf(mesh){
  const g=mesh.geometry,p=g?.attributes.position,i=g?.index,data=p?.isInterleavedBufferAttribute?p.data:null;
  const list=[g,p,data,data?data.version:p?.version,i,i?.version,g?.drawRange.start,g?.drawRange.count,
    Array.isArray(mesh.material)?mesh.material.length:-1,morphed(mesh)];
  for(const group of g?.groups||[])list.push(group.start,group.count,group.materialIndex);
  if(mesh.isInstancedMesh)list.push(mesh.instanceMatrix,mesh.instanceMatrix.version,mesh.count);
  return list;
}
const sameShape=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
// sameShape(shape, shapeOf(mesh)) without building the new list: refresh() runs on every pick, for every record.
export function matchesShape(s,mesh){
  const g=mesh.geometry,p=g?.attributes.position,i=g?.index,data=p?.isInterleavedBufferAttribute?p.data:null;
  if(s[0]!==g||s[1]!==p||s[2]!==data||s[3]!==(data?data.version:p?.version)||s[4]!==i||s[5]!==i?.version
    ||s[6]!==g?.drawRange.start||s[7]!==g?.drawRange.count||s[8]!==(Array.isArray(mesh.material)?mesh.material.length:-1)||s[9]!==morphed(mesh))return false;
  let k=10;const groups=g?.groups;
  if(groups)for(let n=0;n<groups.length;n++,k+=3){const group=groups[n];if(s[k]!==group.start||s[k+1]!==group.count||s[k+2]!==group.materialIndex)return false;}
  if(mesh.isInstancedMesh){if(s[k]!==mesh.instanceMatrix||s[k+1]!==mesh.instanceMatrix.version||s[k+2]!==mesh.count)return false;k+=3;}
  return k===s.length;
}

// The slot ranges Mesh.raycast would test, with the material index each range uses.
function ranges(geometry,material){
  const count=slotCount(geometry),draw=geometry.drawRange;
  if(Array.isArray(material))return geometry.groups.map(group=>({start:Math.max(group.start,draw.start),
    end:Math.min(count,group.start+group.count,draw.start+draw.count),material:group.materialIndex}));
  return [{start:Math.max(0,draw.start),end:Math.min(count,draw.start+draw.count),material:0}];
}

// Octree over triangle centroids: reorders ids so every leaf is one contiguous run, and reports the runs.
// Stops at leafTriangles, at cell size, when halving no longer shrinks the box (huge coordinates) or at depth 48.
function octree(ids,centroids,box,cell,leafTriangles,leaves){
  const scratch=new Uint32Array(ids.length);
  const split=(start,end,minX,minY,minZ,maxX,maxY,maxZ,depth)=>{
    const size=Math.max(maxX-minX,maxY-minY,maxZ-minZ),midX=(minX+maxX)/2,midY=(minY+maxY)/2,midZ=(minZ+maxZ)/2;
    const stuck=!(midX>minX&&midX<maxX)&&!(midY>minY&&midY<maxY)&&!(midZ>minZ&&midZ<maxZ);
    if(end-start<=leafTriangles||!(size>cell)||stuck||depth>=48){leaves.push([start,end]);return;}
    const counts=new Uint32Array(9),octant=id=>(centroids[id*3]>=midX?1:0)|(centroids[id*3+1]>=midY?2:0)|(centroids[id*3+2]>=midZ?4:0);
    for(let i=start;i<end;i++)counts[octant(ids[i])+1]++;
    for(let o=1;o<9;o++)counts[o]+=counts[o-1];
    const cursor=counts.slice(0,8);
    for(let i=start;i<end;i++){const id=ids[i];scratch[start+cursor[octant(id)]++]=id;}
    ids.set(scratch.subarray(start,end),start);
    for(let o=0;o<8;o++){
      if(counts[o+1]===counts[o])continue;
      split(start+counts[o],start+counts[o+1],o&1?midX:minX,o&2?midY:minY,o&4?midZ:minZ,o&1?maxX:midX,o&2?maxY:midY,o&4?maxZ:midZ,depth+1);
    }
  };
  split(0,ids.length,box.min.x,box.min.y,box.min.z,box.max.x,box.max.y,box.max.z,0);
}

// Leaves of one geometry for one option set: a private sorted copy of the index (the source index is never
// written), and per leaf its index run, material index and local bounds. Shared by meshes using the geometry.
function buildLeaves(mesh,cell,leafTriangles){
  const geometry=mesh.geometry,position=geometry.attributes.position,source=geometry.index;
  const vertex=source?slot=>source.getX(slot):slot=>slot;
  const slots=[],materials=[];
  for(const range of ranges(geometry,mesh.material))for(let slot=range.start;slot+2<range.end;slot+=3){slots.push(slot);materials.push(range.material);}
  const count=slots.length,centroids=new Float64Array(count*3),a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();
  for(let t=0;t<count;t++){
    const slot=slots[t];
    a.fromBufferAttribute(position,vertex(slot));b.fromBufferAttribute(position,vertex(slot+1));c.fromBufferAttribute(position,vertex(slot+2));
    centroids[t*3]=(a.x+b.x+c.x)/3;centroids[t*3+1]=(a.y+b.y+c.y)/3;centroids[t*3+2]=(a.z+b.z+c.z)/3;
  }
  // Leaves never mix materials, so a leaf can be skipped as a whole when its material does not occlude.
  const byMaterial=new Map();
  for(let t=0;t<count;t++){if(!byMaterial.has(materials[t]))byMaterial.set(materials[t],[]);byMaterial.get(materials[t]).push(t);}
  const ids=new Uint32Array(count),runs=[];let offset=0;
  for(const [material,list] of byMaterial){
    const part=ids.subarray(offset,offset+list.length);part.set(list);
    const box=new THREE.Box3();for(const t of list)box.expandByPoint(a.fromArray(centroids,t*3));
    const leaves=[];octree(part,centroids,box,cell,leafTriangles,leaves);
    for(const [start,end] of leaves)runs.push([offset+start,offset+end,material]);
    offset+=list.length;
  }
  const sorted=position.count<65536?new Uint16Array(count*3):new Uint32Array(count*3);
  for(let i=0;i<count;i++){const slot=slots[ids[i]];sorted[i*3]=vertex(slot);sorted[i*3+1]=vertex(slot+1);sorted[i*3+2]=vertex(slot+2);}
  const leafCount=runs.length,starts=new Uint32Array(leafCount),counts=new Uint32Array(leafCount),leafMaterials=new Uint32Array(leafCount),boxes=new Float64Array(leafCount*6);
  runs.forEach(([start,end,material],k)=>{
    starts[k]=start*3;counts[k]=(end-start)*3;leafMaterials[k]=material;
    let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
    for(let s=start*3;s<end*3;s++){a.fromBufferAttribute(position,sorted[s]);x0=Math.min(x0,a.x);y0=Math.min(y0,a.y);z0=Math.min(z0,a.z);x1=Math.max(x1,a.x);y1=Math.max(y1,a.y);z1=Math.max(z1,a.z);}
    boxes.set([x0,y0,z0,x1,y1,z1],k*6);
  });
  return {position,index:new THREE.BufferAttribute(sorted,1),starts,counts,materials:leafMaterials,boxes,count:leafCount};
}
// geometry -> up to four {shape, options, leaves}; a rebuild after an edit or with other options never reuses stale leaves.
const leafCache=new WeakMap();
function leavesFor(mesh,shape,cell,leafTriangles){
  const options=`${cell}|${leafTriangles}`,list=leafCache.get(mesh.geometry)||[];
  const found=list.find(e=>e.options===options&&sameShape(e.shape,shape));
  if(found)return found.leaves;
  const leaves=buildLeaves(mesh,cell,leafTriangles);
  leafCache.set(mesh.geometry,[{shape,options,leaves},...list.filter(e=>e.options!==options)].slice(0,4));
  return leaves;
}

// One leaf tested by three's own Mesh.raycast on a scratch mesh: the source's position, matrix and material,
// the leaf's index run as drawRange, and its local box. The world bounding-sphere test is switched off (infinite
// sphere): the tree has already tested the exact world box, and three's sphere scaling underestimates sheared
// matrices. Hits are reported on the source mesh; faceIndex would point into the private index, so it is cleared.
const scratchGeometry=new THREE.BufferGeometry(),scratch=new THREE.Mesh(scratchGeometry);
scratchGeometry.boundingSphere=new THREE.Sphere(new THREE.Vector3(),Infinity);scratchGeometry.boundingBox=new THREE.Box3();
function raycastLeaf(raycaster,record,leaf,material,hits){
  const leaves=record.leaves,b=leaves.boxes,k=leaf*6;
  scratchGeometry.attributes.position=leaves.position;scratchGeometry.index=leaves.index;
  scratchGeometry.drawRange.start=leaves.starts[leaf];scratchGeometry.drawRange.count=leaves.counts[leaf];
  scratchGeometry.boundingBox.min.set(b[k],b[k+1],b[k+2]);scratchGeometry.boundingBox.max.set(b[k+3],b[k+4],b[k+5]);
  scratch.material=material;scratch.matrixWorld=record.mesh.matrixWorld;
  const before=hits.length;
  try{scratch.raycast(raycaster,hits);}finally{scratch.material=null;scratchGeometry.attributes.position=undefined;scratchGeometry.index=null;}
  // The scratch mesh has one material, so three reports material index 0: restore the leaf's group material.
  for(let i=before;i<hits.length;i++){hits[i].object=record.mesh;hits[i].faceIndex=undefined;if(hits[i].face)hits[i].face.materialIndex=leaves.materials[leaf];}
}

// World box of a whole mesh in a Box3 the module owns. The mesh's own optional boundingBox/boundingSphere
// (and the geometry's) are never created or changed: three's raycast reads them, so a box installed here
// would go stale after a later edit and make the original raycast miss (final review, medium 2).
const instanceMatrix=new THREE.Matrix4();
function worldBox(mesh){
  const position=mesh.geometry?.attributes.position,local=position?new THREE.Box3().setFromBufferAttribute(position):new THREE.Box3();
  if(!mesh.isInstancedMesh)return local.applyMatrix4(mesh.matrixWorld);
  const all=new THREE.Box3();
  for(let i=0;i<mesh.count;i++){mesh.getMatrixAt(i,instanceMatrix);all.union(local.clone().applyMatrix4(instanceMatrix));}
  return all.applyMatrix4(mesh.matrixWorld);
}
const box=new THREE.Box3();

// The occluders of one carriage. Build once per occluder list (buildOccluders); every query first checks each
// source mesh's matrix and shape, and a mesh that changed is from then on tested with its own raycast.
// accept(mesh, material), when given, replaces the occluder rule (mesh shown, face material occludes): the same
// index then finds hits the way three's raycast of those meshes does, filtered only by accept (memory-objects
// uses it to find the first target hit without raycasting every target triangle).
export class Occluders{
  // roots (optional): a mesh counts only while it is still attached under one of them (see shownWithin).
  constructor(meshes,{cell=OCCLUSION.cell,leafTriangles=OCCLUSION.leafTriangles,minTriangles=OCCLUSION.minTriangles,accept=null,roots=null}={}){
    this.meshes=Object.freeze([...meshes]);this.accept=accept;this.roots=roots?new Set([].concat(roots)):null;
    this.records=this.meshes.map((mesh,rank)=>{
      mesh.updateWorldMatrix(true,false);
      const shape=shapeOf(mesh),record={mesh,rank,shape,matrix:mesh.matrixWorld.elements.slice(),live:live(mesh),leaves:null};
      if(splittable(mesh,minTriangles))record.leaves=leavesFor(mesh,shape,cell/(mesh.matrixWorld.getMaxScaleOnAxis()||1),leafTriangles);
      return record;
    });
    this.build();
  }
  get leafCount(){return this.records.reduce((n,r)=>n+(r.leaves&&!r.live?r.leaves.count:0),0);}
  // Tree items: [record, leaf] with leaf -1 for a whole mesh. Live records are tested on every query.
  build(){
    const items=[],bounds=[];this.dynamic=this.records.filter(r=>r.live);
    for(const record of this.records){
      if(record.live)continue;
      const matrix=record.mesh.matrixWorld;
      if(record.leaves){
        const b=record.leaves.boxes;
        for(let leaf=0;leaf<record.leaves.count;leaf++){
          box.min.set(b[leaf*6],b[leaf*6+1],b[leaf*6+2]);box.max.set(b[leaf*6+3],b[leaf*6+4],b[leaf*6+5]);
          items.push([record,leaf]);bounds.push(box.clone().applyMatrix4(matrix));
        }
      }else{items.push([record,-1]);bounds.push(worldBox(record.mesh));}
    }
    const order=items.map((_,i)=>i),centre=bounds.map(b=>b.getCenter(new THREE.Vector3())),nodes=[],nodeBoxes=[];
    const make=(start,end)=>{
      const id=nodes.length,node=new THREE.Box3();nodes.push(null);
      for(let i=start;i<end;i++)node.union(bounds[order[i]]);nodeBoxes[id]=node;
      if(end-start<=4){nodes[id]=[-1,start,end];return id;}
      const spread=new THREE.Box3();for(let i=start;i<end;i++)spread.expandByPoint(centre[order[i]]);
      const size=spread.getSize(new THREE.Vector3()),axis=size.x>=size.y&&size.x>=size.z?'x':size.y>=size.z?'y':'z';
      const part=order.slice(start,end).sort((p,q)=>centre[p][axis]-centre[q][axis]);for(let i=start;i<end;i++)order[i]=part[i-start];
      const middle=(start+end)>>1,left=make(start,middle),right=make(middle,end);nodes[id]=[left,right];return id;
    };
    if(items.length)make(0,items.length);
    this.items=items;this.order=order;this.nodes=nodes;
    this.boxes=new Float64Array(nodeBoxes.length*6);nodeBoxes.forEach((b,i)=>this.boxes.set([b.min.x,b.min.y,b.min.z,b.max.x,b.max.y,b.max.z],i*6));
  }
  // A mesh whose matrix or shape changed since the build is tested with its own raycast from then on.
  refresh(){
    let changed=false;
    for(const record of this.records){
      if(record.live)continue;
      const e=record.mesh.matrixWorld.elements;
      let moved=false;for(let i=0;i<16;i++)if(e[i]!==record.matrix[i]){moved=true;break;}
      if(moved||!matchesShape(record.shape,record.mesh)){record.live=true;changed=true;}
    }
    if(changed)this.build();
  }
  // Calls test(record, leaf) for live records, then for tree items whose box the ray enters before limit().
  query(ray,near,limit,test){
    for(const record of this.dynamic)if(test(record,-1))return true;
    if(!this.nodes.length)return false;
    const o=[ray.origin.x,ray.origin.y,ray.origin.z],d=[ray.direction.x,ray.direction.y,ray.direction.z],inv=d.map(v=>1/v),b=this.boxes,stack=[0];
    // Slab test of the ray against a node box; an axis the ray runs parallel to only checks the origin.
    const enters=k=>{
      let tmin=near,tmax=Infinity;
      for(let axis=0;axis<3;axis++){
        const low=b[k+axis],high=b[k+3+axis];
        if(d[axis]===0){if(o[axis]<low||o[axis]>high)return false;continue;}
        const t1=(low-o[axis])*inv[axis],t2=(high-o[axis])*inv[axis];
        tmin=Math.max(tmin,Math.min(t1,t2));tmax=Math.min(tmax,Math.max(t1,t2));
      }
      return tmax>=tmin&&tmin<=limit();
    };
    while(stack.length){
      const id=stack.pop();
      if(!enters(id*6))continue;
      const node=this.nodes[id];
      if(node[0]===-1){for(let i=node[1];i<node[2];i++){const [record,leaf]=this.items[this.order[i]];if(test(record,leaf))return true;}}
      else stack.push(node[1],node[0]);
    }
    return false;
  }
  // Hits of one item that count: strictly nearer than far, an occluding material for the face hit, the mesh shown.
  collect(raycaster,record,leaf,far,hits){
    const mesh=record.mesh;
    const accept=this.accept,counts=material=>accept?accept(mesh,material):occludes(material);
    if(!mesh.layers.test(raycaster.layers)||!accept&&!shownWithin(mesh,this.roots))return;
    const found=[];
    if(leaf<0||record.live)mesh.raycast(raycaster,found);
    else{const material=materialOf(mesh,record.leaves.materials[leaf]);if(!counts(material))return;raycastLeaf(raycaster,record,leaf,material,found);}
    for(const hit of found)if(hit.distance<far&&counts(materialOf(mesh,hit.face?.materialIndex)))hits.push(hit);
  }
  // True when an occluder is hit strictly nearer than distance-eps (eps absorbs coplanar or touching surfaces
  // such as a mural on its wall). Stops at the first one. raycaster.far is restored.
  blocked(raycaster,distance,eps=OCCLUSION.eps){
    return withFar(raycaster,distance,eps,false,far=>{
      this.refresh();
      const hits=[];
      return this.query(raycaster.ray,raycaster.near,()=>far,(record,leaf)=>{this.collect(raycaster,record,leaf,far,hits);return hits.length>0;});
    });
  }
  // The nearest occluder hit strictly nearer than distance-eps, or null; object is the scene mesh. Hits at the
  // same distance go to the mesh earlier in the list (three's raycast of the list in order does the same, since
  // its sort is stable), whatever order the tree visits them in. pick() relies on this for targets in a tie.
  firstBlocker(raycaster,distance,eps=OCCLUSION.eps){
    return withFar(raycaster,distance,eps,null,far=>{
      this.refresh();
      let best=null,bestRank=Infinity;
      this.query(raycaster.ray,raycaster.near,()=>best?best.distance:far,(record,leaf)=>{
        const hits=[];this.collect(raycaster,record,leaf,far,hits);
        for(const hit of hits)if(!best||hit.distance<best.distance||hit.distance===best.distance&&record.rank<bestRank){best=hit;bestRank=record.rank;}
        return false;
      });
      return best;
    });
  }
}

// The same rule without any index: every mesh is raycast whole with three, in list order. TrainWorld and
// MemoryObjects fall back to it when building an index throws, so a failed build costs time, not correctness.
export class DirectOccluders{
  constructor(meshes,{accept=null,roots=null}={}){
    this.meshes=Object.freeze([...meshes]);this.accept=accept;this.roots=roots?new Set([].concat(roots)):null;this.direct=true;
    this.records=this.meshes.map((mesh,rank)=>{mesh.updateWorldMatrix(true,false);return {mesh,rank,live:true,leaves:null};});
  }
  get leafCount(){return 0;}
  blocked(raycaster,distance,eps=OCCLUSION.eps){
    return withFar(raycaster,distance,eps,false,far=>{
      const hits=[];
      for(const record of this.records){Occluders.prototype.collect.call(this,raycaster,record,-1,far,hits);if(hits.length)return true;}
      return false;
    });
  }
  firstBlocker(raycaster,distance,eps=OCCLUSION.eps){
    return withFar(raycaster,distance,eps,null,far=>{
      let best=null;
      for(const record of this.records){
        const hits=[];Occluders.prototype.collect.call(this,raycaster,record,-1,far,hits);
        for(const hit of hits)if(!best||hit.distance<best.distance)best=hit;
      }
      return best;
    });
  }
}

function withFar(raycaster,distance,eps,none,run){
  const far=distance-eps;if(!(far>raycaster.near))return none;
  const previous=raycaster.far;raycaster.far=far;
  try{return run(far);}finally{raycaster.far=previous;}
}

export const buildOccluders=(meshes,options)=>new Occluders(meshes,options);
export const directOccluders=(meshes,options)=>new DirectOccluders(meshes,options);
// blocked/firstBlocker also accept a plain mesh array; its Occluders is kept until the array's contents change.
const fromArray=new WeakMap();
function occludersOf(list){
  if(list instanceof Occluders||list instanceof DirectOccluders)return list;
  const known=fromArray.get(list);
  if(known&&known.meshes.length===list.length&&known.meshes.every((m,i)=>m===list[i]))return known;
  const made=new Occluders(list);fromArray.set(list,made);return made;
}
export const blocked=(raycaster,occluders,distance,eps=OCCLUSION.eps)=>occludersOf(occluders).blocked(raycaster,distance,eps);
export const firstBlocker=(raycaster,occluders,distance,eps=OCCLUSION.eps)=>occludersOf(occluders).firstBlocker(raycaster,distance,eps);
// One call for pick(): is this target hit hidden? raycaster must still hold the gaze ray that produced hit.
// No result cache: a test costs well under a millisecond, and a cache keyed by camera and hit point returned
// stale answers across occluder edges and after scene changes (review findings 1 and 2).
export const hitOccluded=(raycaster,hit,{occluders,eps=OCCLUSION.eps})=>blocked(raycaster,occluders,hit.distance,eps);
