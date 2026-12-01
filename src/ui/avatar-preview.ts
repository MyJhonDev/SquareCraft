import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import profile from '../content/player-model.json';
import type { Stack } from '../inventory/inventory';
import { rigSuppliedPlayer,type PlayerRig } from '../rendering/player-rig';
import { PlayerArmorLayer } from '../rendering/player-armor';

export const INVENTORY_AVATAR_YAW=Math.PI-.22;

/** A small real-time render of the supplied GLB for the classic inventory character panel. */
export class InventoryAvatarPreview{
  readonly canvas=document.createElement('canvas');
  readonly armor=new PlayerArmorLayer();
  private readonly scene=new THREE.Scene();
  private readonly camera=new THREE.PerspectiveCamera(28,1,.1,20);
  private renderer?:THREE.WebGLRenderer;private rig?:PlayerRig;private frame=0;private loaded=false;private defaultSkinImage?:THREE.Texture['image'];
  private lookX=0;private lookY=0;private pendingArmor?:readonly(Stack|null)[];
  constructor(){
    this.canvas.className='inventory-avatar-canvas';this.canvas.setAttribute('aria-label','Prévia tridimensional do personagem');
    this.scene.add(new THREE.HemisphereLight(0xeef5ff,0x524c42,2.25));const key=new THREE.DirectionalLight(0xfff4df,2.6);key.position.set(2.5,5,4);this.scene.add(key);
    this.camera.position.set(0,1.02,4.35);this.camera.lookAt(0,.94,0);
  }
  async load():Promise<void>{
    if(this.loaded)return;const response=await fetch(`${import.meta.env.BASE_URL}${profile.url}`);if(!response.ok)throw new Error('A prévia do personagem não carregou.');
    const bytes=await response.arrayBuffer();if(bytes.byteLength!==profile.bytes)throw new Error('O modelo da prévia está incompleto.');
    const gltf=await new GLTFLoader().parseAsync(bytes,'');this.rig=rigSuppliedPlayer(gltf);this.defaultSkinImage=this.rig.material.map!.image;this.rig.uniforms.uHideHead.value=0;this.rig.mesh.visible=true;this.rig.mesh.rotation.y=INVENTORY_AVATAR_YAW;this.scene.add(this.rig.mesh);
    await this.armor.load(this.rig);
    if(this.pendingArmor)this.armor.sync(this.pendingArmor,false);
    this.loaded=true;
    gltf.scene.traverse(object=>{const mesh=object as THREE.Mesh;if(mesh.isMesh){mesh.geometry.dispose();for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material])material.dispose();}});
  }
  applySkinImage(image:THREE.Texture['image']):void{
    const map=this.rig?.material.map;if(!map)throw new Error('A prévia do Steve ainda não carregou.');
    this.defaultSkinImage??=map.image;map.image=image;map.needsUpdate=true;
  }
  restoreDefaultSkin():void{
    const map=this.rig?.material.map;if(map&&this.defaultSkinImage){map.image=this.defaultSkinImage;map.needsUpdate=true;}
  }
  syncArmor(armor?:readonly(Stack|null)[]):void{
    this.pendingArmor=armor;
    this.armor.sync(armor,false);
  }
  lookAtPointer(clientX:number,clientY:number):void{
    if(!this.canvas.isConnected)return;
    const rect=this.canvas.getBoundingClientRect();
    const cx=rect.left+rect.width*.5,cy=rect.top+rect.height*.32;
    this.lookX=Math.max(-1,Math.min(1,(clientX-cx)/220));
    this.lookY=Math.max(-1,Math.min(1,(clientY-cy)/180));
  }
  mount(host:HTMLElement,crouching=false):void{
    host.replaceChildren(this.canvas);if(!this.renderer)this.renderer=new THREE.WebGLRenderer({canvas:this.canvas,alpha:true,antialias:false,powerPreference:'low-power'});
    const width=Math.max(80,host.clientWidth||120),height=Math.max(110,host.clientHeight||168);this.renderer.setPixelRatio(Math.min(devicePixelRatio,2));this.renderer.setSize(width,height,false);this.camera.aspect=width/height;this.camera.updateProjectionMatrix();
    if(this.rig){const b=this.rig.bones,w=crouching?1:0;b.body.position.copy(this.rig.rest.body).add(new THREE.Vector3(0,-.27*w,-.035*w));b.body.rotation.x=-.5*w;b.head.rotation.x=.42*w;b.leftLeg.rotation.x=.8*w;b.rightLeg.rotation.x=.8*w;b.leftArm.rotation.x=.16*w;b.rightArm.rotation.x=.16*w;}
    cancelAnimationFrame(this.frame);
    const draw=(now:number)=>{
      if(!this.canvas.isConnected||!this.renderer)return;
      if(this.rig){
        const bodyYaw=Math.PI+this.lookX*.38+Math.sin(now*.0006)*.02;
        this.rig.mesh.rotation.set(0,bodyYaw,0);
        this.rig.bones.head.rotation.y=this.lookX*.42;
        this.rig.bones.head.rotation.x=(crouching?.42:0)+this.lookY*.36;
      }
      this.renderer.render(this.scene,this.camera);
      this.frame=requestAnimationFrame(draw);
    };
    this.frame=requestAnimationFrame(draw);
  }
}
