import { B,isCollidable } from '../blocks/registry';
import { EYE_HEIGHT,GRAVITY,PLAYER_HEIGHT } from '../core/constants';
import { intersectsWorld,moveAxis,playerBox,type BlockQuery } from '../physics/collision';
import { clamp,damp,type Vec3 } from '../utils/math';
import type { PlayerInput } from './control-state';
import { waterSurfaceAt,inWater } from '../physics/water';
import { GAMEMODES,type GameMode } from './gamemode';

export interface PlayerState { position:Vec3;yaw:number;pitch:number;health:number;hunger:number;breath:number;flying?:boolean;crouching?:boolean }
export class Player {
  position:Vec3={x:0,y:50,z:0};velocity:Vec3={x:0,y:0,z:0};yaw=.45;pitch=-.12;
  grounded=false;sprinting=false;health=20;hunger=20;breath=20;
  private lastGroundY=0;private coyote=0;private jumpBuffer=0;private survivalClock=0;private damageTimer=0;
  private shoreGrace=0;private waterSurface:number|null=null;
  distanceWalked=0;onDamage:(amount:number)=>void=()=>{};
  mode:GameMode;flying=false;crouching=false;eyeHeight=EYE_HEIGHT;feetWet=false;bodyWet=false;headSubmerged=false;
  private clock=0;private lastJump=-Infinity;
  constructor(readonly world:BlockQuery,readonly input:PlayerInput,mode:GameMode|boolean=false){this.mode=typeof mode==='boolean'?(mode?'creative':'survival'):mode;this.flying=this.mode==='spectator';}
  get creative():boolean{return this.mode==='creative';}
  get rules(){return GAMEMODES[this.mode];}
  get height():number{return this.crouching?1.45:PLAYER_HEIGHT;}
  get box(){return playerBox(this.position,this.height);}
  setMode(mode:GameMode,safePosition?:()=>Vec3):void{
    const wasSpectator=this.mode==='spectator';this.mode=mode;this.flying=mode==='spectator';this.crouching=false;this.sprinting=false;
    this.velocity={x:0,y:0,z:0};this.coyote=0;this.jumpBuffer=0;this.lastJump=-Infinity;this.shoreGrace=0;this.grounded=false;
    if(wasSpectator&&mode!=='spectator'&&!this.canStand(this.position)){
      const p={...this.position};let found=false;
      for(let r=1;r<=5&&!found;r++)for(let dy=-r;dy<=r&&!found;dy++)for(let dz=-r;dz<=r&&!found;dz++)for(let dx=-r;dx<=r;dx++){
        if(Math.max(Math.abs(dx),Math.abs(dy),Math.abs(dz))!==r)continue;
        const q={x:p.x+dx,y:p.y+dy,z:p.z+dz};if(this.canStand(q)){this.position=q;found=true;break;}
      }
      if(!found&&safePosition)this.position={...safePosition()};
    }
  }
  load(s:PlayerState):void{this.position={...s.position};this.yaw=Number.isFinite(s.yaw)?s.yaw:0;this.pitch=clamp(Number.isFinite(s.pitch)?s.pitch:0,-1.54,1.54);this.health=s.health;this.hunger=s.hunger;this.breath=s.breath??20;this.velocity={x:0,y:0,z:0};this.lastGroundY=this.position.y;this.flying=this.mode==='spectator'||this.creative&&s.flying===true;this.crouching=!this.flying&&s.crouching===true;this.eyeHeight=this.crouching?1.27:EYE_HEIGHT;}
  look(dx:number,dy:number,sensitivity:number):void{if(!Number.isFinite(dx)||!Number.isFinite(dy))return;this.yaw-=dx*sensitivity*.0022;this.pitch=clamp(this.pitch-dy*sensitivity*.0022,-1.54,1.54);}
  get eye():Vec3{return{x:this.position.x,y:this.position.y+this.eyeHeight,z:this.position.z};}
  get direction():Vec3{const cp=Math.cos(this.pitch);return{x:-Math.sin(this.yaw)*cp,y:Math.sin(this.pitch),z:-Math.cos(this.yaw)*cp};}
  update(dt:number):void{
    this.clock+=dt;
    const p=this.position,jumping=this.input.held('jump');
    const water=inWater(this.world,p.x,p.y+.6,p.z);
    const wetFeet=inWater(this.world,p.x,p.y+.05,p.z);
    this.feetWet=wetFeet;this.bodyWet=water;
    const descending=this.input.held('crouch')||this.input.held('dive'),pressedJump=this.input.consumeJump();
    if(this.creative&&pressedJump){if(this.clock-this.lastJump<.3){this.flying=!this.flying;this.velocity.y=0;this.jumpBuffer=0;this.lastJump=-Infinity;}else this.lastJump=this.clock;}
    if(this.mode==='spectator')this.flying=true;
    this.crouching=!this.flying&&!water&&(descending||this.crouching&&!this.canStand(p));
    this.eyeHeight=damp(this.eyeHeight,this.crouching?1.27:EYE_HEIGHT,14,dt);
    this.headSubmerged=inWater(this.world,p.x,p.y+this.eyeHeight,p.z);
    if(this.flying){this.fly(dt,jumping,descending);this.damageTimer=Math.max(0,this.damageTimer-dt);return;}
    const inCobweb=this.touchesBlock(B.cobweb);
    if(wetFeet){this.shoreGrace=.16;this.waterSurface=waterSurfaceAt(this.world,p.x,p.y+.05,p.z);}
    else this.shoreGrace=Math.max(0,this.shoreGrace-dt);
    const swimming=water||(wetFeet&&jumping);
    const underwater=this.headSubmerged;
    const onLadder=this.touchesBlock(B.ladder);
    const {x:fx,y:fz}=this.input.movement;
    const length=Math.max(1,Math.hypot(fx,fz));
    this.sprinting=this.input.held('sprint')&&fz>0&&(this.creative||this.hunger>4)&&!swimming&&!this.crouching&&!onLadder;
    const dimensionBoost=this.world.dimension==='nether'&&!swimming&&!onLadder&&!this.crouching?1.2:1;
    const speed=(swimming?2.8:onLadder?2.6:this.crouching?1.45:this.sprinting?6.8:wetFeet?3.2:4.3)*(inCobweb?.18:1)*dimensionBoost;
    const flow=(water||wetFeet)&&this.world.getFluidFlow?this.world.getFluidFlow(p.x,p.y+(water?.6:.08),p.z):null;
    const currentScale=flow?(water?1.55:.85):0;
    const targetX=(fx/length*Math.cos(this.yaw)-fz/length*Math.sin(this.yaw))*speed+(flow?flow.x*currentScale:0);
    const targetZ=(-fx/length*Math.sin(this.yaw)-fz/length*Math.cos(this.yaw))*speed+(flow?flow.z*currentScale:0);
    const rate=inCobweb?14:this.grounded?16:swimming||onLadder?7:4.8;
    this.velocity.x=damp(this.velocity.x,targetX,rate,dt);this.velocity.z=damp(this.velocity.z,targetZ,rate,dt);
    if(this.grounded)this.coyote=.09;else this.coyote=Math.max(0,this.coyote-dt);
    if(pressedJump)this.jumpBuffer=.12;else this.jumpBuffer=Math.max(0,this.jumpBuffer-dt);
    if(this.jumpBuffer>0&&this.coyote>0&&!onLadder){this.velocity.y=inCobweb?2.6:8.3;this.grounded=false;this.coyote=0;this.jumpBuffer=0;}
    this.velocity.y-=GRAVITY*(swimming?.2:onLadder?0:1)*dt;
    if(inCobweb&&!swimming&&!onLadder)this.velocity.y=Math.max(-1.35,this.velocity.y);
    if(swimming){this.velocity.y=damp(this.velocity.y,jumping?4:descending?-3:-.35,3.5,dt);}
    else if(onLadder){
      const climbingUp=jumping||fz>.15;
      this.velocity.y=climbingUp?3.9:descending?0:-2.35;
    }
    this.velocity.y=Math.max(swimming?-5:onLadder?-2.6:-34,this.velocity.y);
    const wasGrounded=this.grounded,impactSpeed=onLadder?0:this.velocity.y;
    let dx=this.velocity.x*dt,dz=this.velocity.z*dt;
    if(this.crouching&&this.grounded){
      const supported=(x:number,z:number)=>{const box=playerBox({x:p.x+x,y:p.y,z:p.z+z},this.height);box.min.y-=.1;box.max.y=p.y;return intersectsWorld(this.world,box);};
      while(Math.abs(dx)>.00001&&!supported(dx,0))dx=Math.abs(dx)<.025?0:dx-Math.sign(dx)*.025;
      while(Math.abs(dz)>.00001&&!supported(0,dz))dz=Math.abs(dz)<.025?0:dz-Math.sign(dz)*.025;
      while((Math.abs(dx)>.00001||Math.abs(dz)>.00001)&&!supported(dx,dz)){dx=Math.abs(dx)<.025?0:dx-Math.sign(dx)*.025;dz=Math.abs(dz)<.025?0:dz-Math.sign(dz)*.025;}
    }
    const prevX=p.x,prevZ=p.z;
    let blockedX=moveAxis(this.world,p,'x',dx,this.height);
    let blockedZ=moveAxis(this.world,p,'z',dz,this.height);
    // Smooth 0.56m step-up onto slabs & stairs while grounded so the player walks up stairs without jumping!
    if((blockedX||blockedZ)&&wasGrounded&&!swimming&&!onLadder){
      const test={x:prevX,y:p.y,z:prevZ};
      if(!moveAxis(this.world,test,'y',.56,this.height)){
        const bx=moveAxis(this.world,test,'x',dx,this.height);
        const bz=moveAxis(this.world,test,'z',dz,this.height);
        moveAxis(this.world,test,'y',-.56,this.height);
        if(test.y>p.y+.01&&test.y<=p.y+.56&&(Math.hypot(test.x-prevX,test.z-prevZ)>Math.hypot(p.x-prevX,p.z-prevZ)+1e-4)){
          p.x=test.x;p.y=test.y;p.z=test.z;blockedX=bx;blockedZ=bz;
        }
      }
    }
    if(blockedX){if(onLadder&&fz>.15)this.velocity.y=3.9;this.velocity.x=0;}
    if(blockedZ){if(onLadder&&fz>.15)this.velocity.y=3.9;this.velocity.z=0;}
    if((blockedX||blockedZ)&&jumping&&this.shoreGrace>0&&this.canReachBank(targetX,targetZ)){
      this.velocity.y=Math.max(this.velocity.y,7.2);
    }
    const vertical=moveAxis(this.world,p,'y',this.velocity.y*dt,this.height);
    this.grounded=vertical&&this.velocity.y<0;
    if(vertical)this.velocity.y=0;
    if(this.grounded){
      if(!wasGrounded&&impactSpeed< -11&&!water)this.damage(Math.ceil((Math.abs(impactSpeed)-11)*.7));
      this.lastGroundY=p.y;
    }
    if(wasGrounded&&!this.grounded&&impactSpeed>0)this.lastGroundY=p.y;
    this.distanceWalked+=Math.hypot(this.velocity.x,this.velocity.z)*dt;
    this.damageTimer=Math.max(0,this.damageTimer-dt);
    if(this.rules.damage){
      this.hunger=Math.max(0,this.hunger-dt*(this.sprinting?.026:.011));
      this.breath=underwater?Math.max(0,this.breath-dt*1.5):Math.min(20,this.breath+dt*5);
      this.survivalClock+=dt;
      if(this.survivalClock>=1){this.survivalClock-=1;
        if(this.hunger>=15&&this.health<20){this.health=Math.min(20,this.health+.35);this.hunger=Math.max(0,this.hunger-.12);}
        if(this.hunger===0&&this.health>1)this.damage(1);
        if(this.breath===0)this.damage(2);
        const feet=this.world.getBlock(Math.floor(p.x),Math.floor(p.y),Math.floor(p.z));if(feet===B.lava)this.damage(5);else if(feet===B.fire)this.damage(2);
      }
    }
    if(p.y< -8)this.damage(20);
  }
  private fly(dt:number,up:boolean,down:boolean):void{
    const {x,y}=this.input.movement,speed=this.input.held('sprint')?13:7,cp=this.mode==='spectator'?Math.cos(this.pitch):1;
    const tx=(x*Math.cos(this.yaw)-y*Math.sin(this.yaw)*cp)*speed,tz=(-x*Math.sin(this.yaw)-y*Math.cos(this.yaw)*cp)*speed;
    const ty=((up?1:0)-(down?1:0))*speed+(this.mode==='spectator'?y*Math.sin(this.pitch)*speed:0);
    this.velocity.x=damp(this.velocity.x,tx,12,dt);this.velocity.z=damp(this.velocity.z,tz,12,dt);this.velocity.y=damp(this.velocity.y,ty,12,dt);
    for(const axis of ['x','y','z'] as const){if(this.rules.collision){if(moveAxis(this.world,this.position,axis,this.velocity[axis]*dt,this.height))this.velocity[axis]=0;}else this.position[axis]+=this.velocity[axis]*dt;}
    this.grounded=false;this.sprinting=this.input.held('sprint');
  }
  private canReachBank(dx:number,dz:number):boolean{
    const surface=this.waterSurface,p=this.position,length=Math.hypot(dx,dz);
    if(surface===null||!length||p.y<surface-1.25)return false;
    const probe={x:p.x+dx/length*.65,y:p.y,z:p.z+dz/length*.65};
    for(let top=Math.ceil(p.y+.01);top<=surface+1;top++){
      probe.y=top+.001;
      if(!isCollidable(this.world.getBlock(Math.floor(probe.x),top-1,Math.floor(probe.z)))||intersectsWorld(this.world,playerBox(probe)))continue;
      const lifted={...p};
      // Check the whole upward sweep; a low ceiling must not become a teleport path.
      if(!moveAxis(this.world,lifted,'y',probe.y-p.y))return true;
    }
    return false;
  }
  damage(amount:number):void{if(!this.rules.damage||this.damageTimer>0)return;this.health=Math.max(0,this.health-amount);this.damageTimer=.45;this.onDamage(amount);}
  eat(value:number):boolean{if(this.hunger>=20&&!this.creative)return false;this.hunger=Math.min(20,this.hunger+value);return true;}
  canStand(position:Vec3):boolean{return!intersectsWorld(this.world,playerBox(position));}
  canOccupy(position:Vec3):boolean{return!intersectsWorld(this.world,playerBox(position,this.height));}
  touchesBlock(targetId:number):boolean{
    const box=this.box;
    for(let y=Math.floor(box.min.y+.02);y<=Math.floor(box.max.y-.02);y++){
      for(let z=Math.floor(box.min.z+.02);z<=Math.floor(box.max.z-.02);z++){
        for(let x=Math.floor(box.min.x+.02);x<=Math.floor(box.max.x-.02);x++){
          if(this.world.getBlock(x,y,z)===targetId)return true;
        }
      }
    }
    return false;
  }
  respawn(position:Vec3):void{this.position={...position};this.velocity={x:0,y:0,z:0};this.health=20;this.hunger=20;this.breath=20;this.damageTimer=2;this.grounded=false;this.shoreGrace=0;this.waterSurface=null;this.crouching=false;this.eyeHeight=EYE_HEIGHT;this.flying=this.mode==='spectator';this.lastJump=-Infinity;this.jumpBuffer=0;this.feetWet=false;this.bodyWet=false;this.headSubmerged=false;}
  serialize():PlayerState{return{position:{...this.position},yaw:this.yaw,pitch:this.pitch,health:this.health,hunger:this.hunger,breath:this.breath,flying:this.flying,crouching:this.crouching};}
}
