import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import profile from '../content/player-model.json';
import type { Player } from '../player/player';
import type { Stack } from '../inventory/inventory';
import type { CameraMode } from '../player/perspective';
import { damp } from '../utils/math';
import { rigSuppliedPlayer,type PlayerRig } from './player-rig';
import { PlayerArmorLayer } from './player-armor';

export type AnimationState='idle'|'walk'|'run'|'jump'|'fall'|'crouch'|'swim'|'fly';
export class PlayerAvatar {
  rig?:PlayerRig;state:AnimationState='idle';
  readonly armor=new PlayerArmorLayer();
  readonly weights:Record<AnimationState,number>={idle:1,walk:0,run:0,jump:0,fall:0,crouch:0,swim:0,fly:0};
  private yaw=0;private lastPlayer?:Player;private defaultSkinImage?:THREE.Texture['image'];
  constructor(readonly scene:THREE.Scene){}
  async load():Promise<void>{
    const response=await fetch(`${import.meta.env.BASE_URL}${profile.url}`);if(!response.ok)throw new Error('O GLB original do personagem não carregou.');
    const bytes=await response.arrayBuffer();if(bytes.byteLength!==profile.bytes)throw new Error('O GLB do personagem está incompleto.');
    const original=await new GLTFLoader().parseAsync(bytes,'');this.rig=rigSuppliedPlayer(original);this.defaultSkinImage=this.rig.material.map!.image;this.scene.add(this.rig.mesh);this.rig.mesh.visible=false;
    await this.armor.load(this.rig);
    original.scene.traverse(object=>{const mesh=object as THREE.Mesh;if(mesh.isMesh){mesh.geometry.dispose();for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material])material.dispose();}});
  }
  applySkinImage(image:THREE.Texture['image']):void{
    const map=this.rig?.material.map;if(!map)throw new Error('A textura do Steve ainda não carregou.');
    // Preserve the GLTF texture object: first-person arms share this same map.
    this.defaultSkinImage??=map.image;map.image=image;map.needsUpdate=true;
  }
  restoreDefaultSkin():void{
    const map=this.rig?.material.map;if(map&&this.defaultSkinImage){map.image=this.defaultSkinImage;map.needsUpdate=true;}
  }
  update(player:Player|undefined,mode:CameraMode,distance:number,dt:number,time:number,equippedArmor?:readonly(Stack|null)[],blockingHand:'none'|'left'|'right'='none'):void{
    const rig=this.rig;if(!rig)return;
    rig.mesh.visible=!!player&&player.mode!=='spectator'&&mode!=='first'&&distance>.65;if(!player){this.lastPlayer=undefined;return;}
    const speed=Math.hypot(player.velocity.x,player.velocity.z);
    this.state=player.flying?'fly':player.bodyWet?'swim':player.crouching?'crouch':!player.grounded?player.velocity.y>.5?'jump':'fall':speed>.18?player.sprinting?'run':'walk':'idle';
    for(const state of Object.keys(this.weights)as AnimationState[])this.weights[state]=damp(this.weights[state],state===this.state?1:0,12,dt);
    if(this.lastPlayer!==player){this.yaw=player.yaw;this.lastPlayer=player;}
    const difference=Math.atan2(Math.sin(player.yaw-this.yaw),Math.cos(player.yaw-this.yaw));this.yaw+=difference*(1-Math.exp(-16*dt));
    const w=this.weights,b=rig.bones,phase=player.distanceWalked*3.3,gait=Math.sin(phase),stride=w.walk*.65+w.run*.98+w.crouch*Math.min(speed/1.45,1)*.28;
    // Crouch is an articulated pose: lower hips, a forward torso and supporting legs.
    // Deliberately do not translate the torso back to cancel its lean.
    const crouchPitch=-w.crouch*.5,swimPitch=-w.swim*Math.PI/2,bodyPitch=crouchPitch+swimPitch;
    const hip=player.eyeHeight-.27-.675*Math.cos(bodyPitch),bodyZ=-.675*Math.sin(swimPitch)-w.crouch*.035;
    b.body.position.set(0,hip,bodyZ);b.body.rotation.set(bodyPitch,0,0);
    const support=w.crouch*.3;
    b.leftLeg.rotation.set(-bodyPitch-w.swim*Math.PI/2+support+gait*stride+w.jump*.22-w.fly*.12+swimKick(time,w.swim),0,0);
    b.rightLeg.rotation.set(-bodyPitch-w.swim*Math.PI/2+support-gait*stride-w.jump*.32+w.fly*.08-swimKick(time,w.swim),0,0);
    const swim=Math.sin(time*4.3)*w.swim;
    b.leftArm.rotation.set(blockingHand==='left'?-1.05:-gait*stride-w.fly*.35-swim*.75+w.crouch*.16,blockingHand==='left'?.45:w.swim*.18,-.05-w.run*.05-w.swim*.3);
    b.rightArm.rotation.set(blockingHand==='right'?-1.05:gait*stride-w.fly*.35+swim*.75+w.crouch*.16,blockingHand==='right'?-.45:-w.swim*.18,.05+w.run*.05+w.swim*.3);
    b.head.rotation.set(player.pitch-bodyPitch-w.crouch*.08,Math.max(-.65,Math.min(.65,player.yaw-this.yaw)),0,'YXZ');
    rig.mesh.position.set(player.position.x,player.position.y,player.position.z);rig.mesh.rotation.y=this.yaw;
    rig.uniforms.uHideHead.value=mode==='first'?1:0;
    this.armor.sync(equippedArmor,mode==='first');
    rig.mesh.updateMatrixWorld(true);rig.skeleton.update();
  }
  wrist(left=false):{position:THREE.Vector3;quaternion:THREE.Quaternion}|undefined{
    const bone=this.rig?.bones[left?'leftArm':'rightArm'];if(!bone)return;
    return{position:bone.localToWorld(new THREE.Vector3(0,-.62,0)),quaternion:bone.getWorldQuaternion(new THREE.Quaternion())};
  }
  armGeometry(left=false):THREE.BufferGeometry{
    if(!this.rig)throw new Error('O personagem ainda não carregou.');
    const part=profile.parts[left?'leftArm':'rightArm'],source=this.rig.geometry,geometry=new THREE.BufferGeometry();
    for(const name of['position','normal','uv']){const a=source.getAttribute(name);geometry.setAttribute(name,new THREE.Float32BufferAttribute(Array.from(a.array).slice(part.start*a.itemSize,(part.start+part.count)*a.itemSize),a.itemSize));}
    const indices=Array.from(source.index!.array).filter(i=>i>=part.start&&i<part.start+part.count).map(i=>i-part.start);geometry.setIndex(indices);
    const box=this.rig.bounds[left?'leftArm':'rightArm'];geometry.translate(-(box.min.x+box.max.x)/2,-box.min.y,-(box.min.z+box.max.z)/2);return geometry;
  }
  dispose():void{if(!this.rig)return;this.armor.dispose();this.scene.remove(this.rig.mesh);this.rig.geometry.dispose();this.rig.material.map?.dispose();this.rig.material.dispose();this.rig.skeleton.dispose();this.rig=undefined;this.lastPlayer=undefined;}
}
function swimKick(time:number,weight:number):number{return Math.sin(time*5.4)*weight*.16;}
