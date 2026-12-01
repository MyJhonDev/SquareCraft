import * as THREE from 'three';
import definitions from '../content/water-effects.json';
import type { Vec3 } from '../utils/math';

type Kind=keyof typeof definitions;
interface Frame { mesh:THREE.InstancedMesh;texture:THREE.Texture;material:THREE.MeshBasicMaterial }
interface Particle {
  active:boolean;kind:Kind;position:Vec3;velocity:Vec3;
  age:number;life:number;surface:number;size:number;rotation:number;
}
const CAPACITY=64;

/** Billboard batches use only original PNGs, including every supplied animation frame. */
export class WaterParticles {
  private mode:'all'|'reduced'|'off'='all';
  private readonly frames=new Map<Kind,Frame[]>();
  private readonly geometry=new THREE.PlaneGeometry(1,1);
  private readonly particles:Particle[]=Array.from({length:CAPACITY},()=>({
    active:false,kind:'bubble',position:{x:0,y:0,z:0},velocity:{x:0,y:0,z:0},
    age:0,life:0,surface:0,size:0,rotation:0,
  }));
  private readonly matrix=new THREE.Matrix4();
  private readonly position=new THREE.Vector3();
  private readonly scale=new THREE.Vector3();
  private readonly rotation=new THREE.Quaternion();
  private readonly spin=new THREE.Quaternion();
  private readonly normal=new THREE.Vector3(0,0,1);
  constructor(readonly scene:THREE.Scene,readonly camera:THREE.Camera){}
  configure(mode:'all'|'reduced'|'off'):void{this.mode=mode;if(mode==='off')this.clear();}
  async load(progress:(p:number)=>void):Promise<void>{
    const loader=new THREE.TextureLoader();let done=0;
    const total=Object.values(definitions).reduce((count,effect)=>count+effect.frames.length,0);
    await Promise.all((Object.keys(definitions) as Kind[]).map(async kind=>{
      const frames=await Promise.all(definitions[kind].frames.map(async(source,index)=>{
        const texture=await loader.loadAsync(`${import.meta.env.BASE_URL}assets/original/${source}`);
        texture.colorSpace=THREE.SRGBColorSpace;texture.magFilter=THREE.NearestFilter;
        texture.minFilter=THREE.NearestFilter;texture.generateMipmaps=false;
        const material=new THREE.MeshBasicMaterial({map:texture,transparent:true,alphaTest:.01,depthWrite:false,depthTest:true,side:THREE.DoubleSide});
        const mesh=new THREE.InstancedMesh(this.geometry,material,CAPACITY);
        mesh.name=`water-particle-${kind}-${index}`;mesh.count=0;mesh.visible=false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.frustumCulled=false;
        this.scene.add(mesh);progress(++done/total);
        return{mesh,material,texture};
      }));
      this.frames.set(kind,frames);
    }));
  }
  private emit(kind:Kind,x:number,y:number,z:number,surface:number):Particle|undefined{
    if(this.mode==='off'||this.mode==='reduced'&&Math.random()>.38)return;
    if(!this.frames.has(kind))return;
    const p=this.particles.find(p=>!p.active);if(!p)return;
    p.active=true;p.kind=kind;p.position.x=x;p.position.y=y;p.position.z=z;
    p.velocity.x=0;p.velocity.y=0;p.velocity.z=0;p.age=0;p.surface=surface;
    p.size=definitions[kind].size*(.85+Math.random()*.3);p.rotation=Math.random()*Math.PI*2;
    p.life=kind==='bubble'?.8+Math.random()*.4:definitions[kind].frames.length*definitions[kind].frameSeconds;
    return p;
  }
  bubble(position:Vec3,surface:number):void{
    const p=this.emit('bubble',position.x+(Math.random()-.5)*.28,Math.min(position.y,surface-.02),position.z+(Math.random()-.5)*.28,surface);
    if(p){p.velocity.y=.65+Math.random()*.35;p.velocity.x=(Math.random()-.5)*.12;p.velocity.z=(Math.random()-.5)*.12;p.life=Math.min(5,Math.max(p.life,(surface-p.position.y)/p.velocity.y+.12));}
  }
  splash(position:Vec3,surface:number):void{
    for(let i=0;i<5;i++){
      const p=this.emit('splash',position.x,surface+.015,position.z,surface);if(!p)break;
      const angle=i*Math.PI*2/5+Math.random()*.4;
      p.velocity.x=Math.cos(angle)*.55;p.velocity.z=Math.sin(angle)*.55;p.velocity.y=.7+Math.random()*.7;
    }
  }
  ripple(position:Vec3,surface:number):void{
    this.emit('pop',position.x+(Math.random()-.5)*.3,surface+.035,position.z+(Math.random()-.5)*.3,surface);
  }
  update(dt:number):void{
    if(this.mode==='off'){this.clear();return;}
    for(const frames of this.frames.values())for(const frame of frames)frame.mesh.count=0;
    for(const p of this.particles){
      if(!p.active)continue;
      p.age+=dt;if(p.age>=p.life){p.active=false;continue;}
      if(p.kind==='splash')p.velocity.y-=3.5*dt;
      p.position.x+=p.velocity.x*dt;p.position.y+=p.velocity.y*dt;p.position.z+=p.velocity.z*dt;
      if(p.kind==='bubble'&&p.position.y>=p.surface-.005){
        p.kind='pop';p.age=0;p.life=definitions.pop.frames.length*definitions.pop.frameSeconds;
        p.position.y=p.surface+.02;p.velocity.x=0;p.velocity.y=0;p.velocity.z=0;p.size=definitions.pop.size;
      }
      const frames=this.frames.get(p.kind);if(!frames)continue;
      const frame=frames[Math.min(frames.length-1,Math.floor(p.age/definitions[p.kind].frameSeconds))];
      const size=p.size*Math.min(1,(p.life-p.age)/.09);
      this.position.set(p.position.x,p.position.y,p.position.z);this.scale.setScalar(size);
      this.spin.setFromAxisAngle(this.normal,p.rotation);this.rotation.copy(this.camera.quaternion).multiply(this.spin);
      this.matrix.compose(this.position,this.rotation,this.scale);
      frame.mesh.setMatrixAt(frame.mesh.count++,this.matrix);
    }
    for(const frames of this.frames.values())for(const frame of frames){
      frame.mesh.visible=frame.mesh.count>0;if(frame.mesh.visible)frame.mesh.instanceMatrix.needsUpdate=true;
    }
  }
  get activeCount():number{return this.particles.reduce((count,p)=>count+Number(p.active),0);}
  clear():void{
    for(const p of this.particles)p.active=false;
    for(const frames of this.frames.values())for(const frame of frames){frame.mesh.count=0;frame.mesh.visible=false;}
  }
  dispose():void{
    this.clear();for(const frames of this.frames.values())for(const frame of frames){this.scene.remove(frame.mesh);frame.mesh.dispose();frame.material.dispose();frame.texture.dispose();}
    this.frames.clear();this.geometry.dispose();
  }
}
