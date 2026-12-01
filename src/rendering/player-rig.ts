import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import profile from '../content/player-model.json';
import { EYE_HEIGHT } from '../core/constants';

export const PLAYER_PARTS=['head','body','leftArm','rightArm','leftLeg','rightLeg'] as const;
export type PlayerPart=typeof PLAYER_PARTS[number];
export interface PlayerRig {
  mesh:THREE.SkinnedMesh;geometry:THREE.BufferGeometry;material:THREE.MeshStandardMaterial;
  skeleton:THREE.Skeleton;bones:Record<PlayerPart,THREE.Bone>;bounds:Record<PlayerPart,THREE.Box3>;
  rest:Record<PlayerPart,THREE.Vector3>;uniforms:{uHideHead:{value:number};uPlayerAmbient:{value:number}};
}

/** Add articulation to the six inspected vertex islands; keep every source vertex, triangle and UV. */
export function rigSuppliedPlayer(gltf:GLTF):PlayerRig{
  gltf.scene.updateMatrixWorld(true);
  const meshes:THREE.Mesh[]=[];gltf.scene.traverse(object=>{if((object as THREE.Mesh).isMesh)meshes.push(object as THREE.Mesh);});
  if(meshes.length!==1)throw new Error('O modelo fornecido precisa conter a malha inspecionada do personagem.');
  const source=meshes[0],sourceMaterial=source.material;
  if(Array.isArray(sourceMaterial)||!(sourceMaterial as THREE.MeshStandardMaterial).isMeshStandardMaterial)throw new Error('O material original do personagem não foi carregado.');
  const geometry=source.geometry.clone();
  if(geometry.getAttribute('position').count!==profile.vertices||!geometry.index||geometry.index.count!==216)throw new Error('A geometria do GLB difere do arquivo inspecionado.');
  if(!(sourceMaterial as THREE.MeshStandardMaterial).map)throw new Error('A textura embutida do personagem está ausente.');
  geometry.applyMatrix4(source.matrixWorld);geometry.computeBoundingBox();
  const original=geometry.boundingBox!,center=original.getCenter(new THREE.Vector3()),height=original.max.y-original.min.y;
  geometry.translate(-center.x,-original.min.y,-center.z);geometry.scale(profile.height/height,profile.height/height,profile.height/height);geometry.rotateY(profile.yawCorrection);
  geometry.computeBoundingBox();geometry.computeBoundingSphere();
  const position=geometry.getAttribute('position'),indices=new Uint16Array(profile.vertices*4),weights=new Float32Array(profile.vertices*4),assigned=new Uint8Array(profile.vertices);
  const bounds={} as Record<PlayerPart,THREE.Box3>,bones={} as Record<PlayerPart,THREE.Bone>,rest={} as Record<PlayerPart,THREE.Vector3>;
  const point=new THREE.Vector3();
  for(const [joint,name]of PLAYER_PARTS.entries()){
    const definition=profile.parts[name],box=new THREE.Box3();
    for(let v=definition.start;v<definition.start+definition.count;v++){
      if(v>=profile.vertices||assigned[v])throw new Error('Uma parte do modelo possui vértices inválidos ou duplicados.');
      assigned[v]=1;indices[v*4]=joint;weights[v*4]=1;point.fromBufferAttribute(position,v);box.expandByPoint(point);
    }
    bounds[name]=box;const bone=new THREE.Bone();bone.name=`Fronteira_${name}`;bones[name]=bone;
  }
  if(assigned.some(v=>v!==1))throw new Error('Há vértices do personagem sem articulação.');
  const hipY=bounds.body.min.y,neckY=bounds.head.min.y;
  bones.body.position.set(0,hipY,0);
  for(const name of PLAYER_PARTS){
    if(name==='body')continue;
    const box=bounds[name],x=(box.min.x+box.max.x)/2,y=name==='head'?neckY:box.max.y;
    bones[name].position.set(x,y-hipY,0);bones.body.add(bones[name]);
  }
  for(const name of PLAYER_PARTS)rest[name]=bones[name].position.clone();
  geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(indices,4));geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
  const material=(sourceMaterial as THREE.MeshStandardMaterial).clone(),uniforms={uHideHead:{value:1},uPlayerAmbient:{value:1}};
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms);
    shader.vertexShader='varying float vPlayerPart;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <skinning_vertex>','#include <skinning_vertex>\nvPlayerPart=skinIndex.x;');
    shader.fragmentShader='uniform float uHideHead; uniform float uPlayerAmbient; varying float vPlayerPart;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <alphatest_fragment>','#include <alphatest_fragment>\nif(uHideHead>.5 && (vPlayerPart<.5 || (vPlayerPart>1.5 && vPlayerPart<3.5))) discard;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <lights_fragment_end>','#include <lights_fragment_end>\nreflectedLight.indirectDiffuse*=uPlayerAmbient;');
  };
  material.customProgramCacheKey=()=> 'fronteira-supplied-player-1';
  const mesh=new THREE.SkinnedMesh(geometry,material);mesh.name='Personagem fornecido';mesh.add(bones.body);
  mesh.updateMatrixWorld(true);const skeleton=new THREE.Skeleton(PLAYER_PARTS.map(name=>bones[name]));mesh.bind(skeleton);
  mesh.castShadow=mesh.receiveShadow=true;mesh.frustumCulled=false;
  if(neckY>=EYE_HEIGHT||bounds.head.max.y<EYE_HEIGHT)throw new Error('A escala do personagem não corresponde à altura da câmera.');
  return{mesh,geometry,material,skeleton,bones,bounds,rest,uniforms};
}
