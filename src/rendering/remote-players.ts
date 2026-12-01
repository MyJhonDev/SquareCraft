import * as THREE from 'three';
import type { Player } from '../player/player';
import type { Dimension } from '../world/types';
import type { NetworkPlayer } from '../multiplayer/protocol';
import { damp } from '../utils/math';
import { PlayerAvatar } from './player-avatar';

interface RemoteVisual {avatar:PlayerAvatar;label:THREE.Sprite;state:NetworkPlayer;display:NetworkPlayer;distance:number;ready:boolean;disposed:boolean}
function labelSprite(name:string):THREE.Sprite{
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=48;const context=canvas.getContext('2d')!;context.fillStyle='#0b130dcc';context.fillRect(0,4,256,38);context.strokeStyle='#ddeb9e88';context.strokeRect(.5,4.5,255,37);context.font='600 22px "Segoe UI", sans-serif';context.textAlign='center';context.textBaseline='middle';context.fillStyle='#fff';context.fillText(name,128,23,230);
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;const material=new THREE.SpriteMaterial({map:texture,transparent:true,depthTest:true,depthWrite:false});const sprite=new THREE.Sprite(material);sprite.scale.set(2.65,.5,1);return sprite;
}
export class RemotePlayers{
  private visuals=new Map<string,RemoteVisual>();
  constructor(private readonly scene:THREE.Scene){}
  sync(players:readonly NetworkPlayer[],localId:string,dimension:Dimension,dt:number,time:number):void{
    const active=new Set(players.filter(player=>player.id!==localId).map(player=>player.id));for(const[id,visual]of this.visuals)if(!active.has(id))this.remove(id,visual);
    for(const state of players){if(state.id===localId)continue;let visual=this.visuals.get(state.id);if(!visual){visual=this.create(state);this.visuals.set(state.id,visual);}
      visual.state=state;const visible=state.dimension===dimension;visual.label.visible=visible;visual.avatar.rig&&(visual.avatar.rig.mesh.visible=visible);
      if(!visible||!visual.ready)continue;const display=visual.display,rate=Math.min(1,dt*14),dx=state.position.x-display.position.x,dz=state.position.z-display.position.z;display.position.x+=dx*rate;display.position.y+= (state.position.y-display.position.y)*rate;display.position.z+=dz*rate;
      const yawDelta=Math.atan2(Math.sin(state.yaw-display.yaw),Math.cos(state.yaw-display.yaw));display.yaw+=yawDelta*rate;display.pitch=damp(display.pitch,state.pitch,15,dt);display.velocity={...state.velocity};display.grounded=state.grounded;display.sprinting=state.sprinting;display.crouching=state.crouching;display.flying=state.flying;display.mode=state.mode;visual.distance+=Math.hypot(dx,dz)*rate;
      const facade={...display,distanceWalked:visual.distance,bodyWet:false,eyeHeight:display.crouching?1.27:1.62} as unknown as Player;visual.avatar.update(facade,'third',4,dt,time,(state.armor??[null,null,null,null]).map(id=>id?{id,count:1}:null));visual.label.position.set(display.position.x,display.position.y+2.25,display.position.z);
    }
  }
  private create(state:NetworkPlayer):RemoteVisual{
    const avatar=new PlayerAvatar(this.scene),label=labelSprite(state.name),display=structuredClone(state),visual:RemoteVisual={avatar,label,state,display,distance:0,ready:false,disposed:false};this.scene.add(label);
    void avatar.load().then(()=>{if(visual.disposed){avatar.dispose();return;}visual.ready=true;}).catch(error=>console.warn('Jogador remoto:',error));return visual;
  }
  private remove(id:string,visual=this.visuals.get(id)):void{if(!visual)return;visual.disposed=true;visual.avatar.dispose();this.scene.remove(visual.label);const material=visual.label.material as THREE.SpriteMaterial;material.map?.dispose();material.dispose();this.visuals.delete(id);}
  clear():void{for(const[id,visual]of[...this.visuals])this.remove(id,visual);}
  get count():number{return this.visuals.size;}
}

