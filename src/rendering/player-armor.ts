import * as THREE from 'three';
import { itemInfo, type ArmorSpec } from '../blocks/registry';
import type { Stack } from '../inventory/inventory';
import { mcBoxGeometry } from './mob-models';
import type { PlayerRig } from './player-rig';

const HUMANOID_TEX: Record<ArmorSpec['material'], string> = {
  leather: 'textures/entity/equipment/humanoid/leather.png',
  iron: 'textures/entity/equipment/humanoid/iron.png',
  gold: 'textures/entity/equipment/humanoid/gold.png',
  diamond: 'textures/entity/equipment/humanoid/diamond.png',
};

const LEGGINGS_TEX: Record<ArmorSpec['material'], string> = {
  leather: 'textures/entity/equipment/humanoid_leggings/leather.png',
  iron: 'textures/entity/equipment/humanoid_leggings/iron.png',
  gold: 'textures/entity/equipment/humanoid_leggings/gold.png',
  diamond: 'textures/entity/equipment/humanoid_leggings/diamond.png',
};

const LEATHER_OVERLAY_TEX={
  outer:'textures/entity/equipment/humanoid/leather_overlay.png',
  legs:'textures/entity/equipment/humanoid_leggings/leather_overlay.png',
} as const;

function sizedMcBox(w: number, h: number, d: number, dx: number, dy: number, dz: number, u: number, v: number): THREE.BufferGeometry {
  const geo = mcBoxGeometry(dx, dy, dz, u, v, 64, 32, 1, 0);
  geo.scale(w / dx, h / dy, d / dz);
  return geo;
}

export class PlayerArmorLayer {
  private readonly textures = new Map<string, THREE.Texture>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly leatherOverlays:Record<string,THREE.Mesh>={};
  private helmetMesh?: THREE.Mesh;
  private chestBodyMesh?: THREE.Mesh;
  private chestLeftArmMesh?: THREE.Mesh;
  private chestRightArmMesh?: THREE.Mesh;
  private legsBodyMesh?: THREE.Mesh;
  private legsLeftMesh?: THREE.Mesh;
  private legsRightMesh?: THREE.Mesh;
  private bootsLeftMesh?: THREE.Mesh;
  private bootsRightMesh?: THREE.Mesh;
  private currentKey = '';
  private ready = false;

  async load(rig: PlayerRig): Promise<void> {
    const base = import.meta.env?.BASE_URL ?? '/';
    const loader = new THREE.TextureLoader();
    const paths = new Set([...Object.values(HUMANOID_TEX), ...Object.values(LEGGINGS_TEX), ...Object.values(LEATHER_OVERLAY_TEX)]);
    await Promise.all([...paths].map(async rel => {
      const tex = await loader.loadAsync(`${base}assets/original/${rel}`);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      this.textures.set(rel, tex);
    }));

    for (const matKey of ['leather', 'iron', 'gold', 'diamond'] as const) {
      for (const layer of ['outer', 'legs'] as const) {
        const tex = this.textures.get(layer === 'outer' ? HUMANOID_TEX[matKey] : LEGGINGS_TEX[matKey])!;
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          color: matKey === 'leather' ? 0xa06540 : 0xffffff,
          alphaTest: 0.35,
          transparent: false,
          roughness: matKey === 'diamond' ? 0.35 : matKey === 'iron' || matKey === 'gold' ? 0.45 : 0.9,
          metalness: matKey === 'iron' || matKey === 'gold' ? 0.25 : 0.05,
          side: THREE.DoubleSide,
        });
        this.materials.set(`${matKey}:${layer}`, mat);
        if(matKey==='leather'){
          const overlayTexture=this.textures.get(LEATHER_OVERLAY_TEX[layer])!;
          this.materials.set(`leather:${layer}:overlay`,new THREE.MeshStandardMaterial({
            map:overlayTexture,color:0xffffff,alphaTest:0.1,transparent:false,
            roughness:0.9,metalness:0,side:THREE.DoubleSide,
            polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
          }));
        }
      }
    }

    const headSize = rig.bounds.head.getSize(new THREE.Vector3());
    const bodySize = rig.bounds.body.getSize(new THREE.Vector3());
    const armSize = rig.bounds.leftArm.getSize(new THREE.Vector3());
    const legSize = rig.bounds.leftLeg.getSize(new THREE.Vector3());

    const makeMesh = (geo: THREE.BufferGeometry, bone: THREE.Bone, yOffset: number): THREE.Mesh => {
      this.geometries.push(geo);
      const m = new THREE.Mesh(geo, this.materials.get('iron:outer')!);
      m.position.set(0, yOffset, 0);
      m.visible = false;
      m.castShadow = true;
      m.receiveShadow = true;
      bone.add(m);
      return m;
    };
    const makeLeatherOverlay=(key:string,base:THREE.Mesh|undefined,bone:THREE.Bone,layer:'outer'|'legs')=>{
      if(!base)return;
      const overlay=new THREE.Mesh(base.geometry,this.materials.get(`leather:${layer}:overlay`)!);
      overlay.position.copy(base.position);
      overlay.scale.setScalar(1.006);
      overlay.visible=false;
      overlay.castShadow=false;
      overlay.receiveShadow=false;
      overlay.renderOrder=2;
      bone.add(overlay);
      this.leatherOverlays[key]=overlay;
    };

    // Helmet (outer +0.055m)
    this.helmetMesh = makeMesh(
      sizedMcBox(headSize.x + 0.065, headSize.y + 0.065, headSize.z + 0.065, 8, 8, 8, 0, 0),
      rig.bones.head,
      headSize.y * 0.5 + 0.01,
    );

    // Chestplate torso + left/right pauldrons
    this.chestBodyMesh = makeMesh(
      sizedMcBox(bodySize.x + 0.055, bodySize.y + 0.045, bodySize.z + 0.06, 8, 12, 4, 16, 16),
      rig.bones.body,
      bodySize.y * 0.5,
    );
    this.chestLeftArmMesh = makeMesh(
      sizedMcBox(armSize.x + 0.052, armSize.y + 0.04, armSize.z + 0.052, 4, 12, 4, 40, 16),
      rig.bones.leftArm,
      -armSize.y * 0.5 + 0.01,
    );
    this.chestRightArmMesh = makeMesh(
      sizedMcBox(armSize.x + 0.052, armSize.y + 0.04, armSize.z + 0.052, 4, 12, 4, 40, 16),
      rig.bones.rightArm,
      -armSize.y * 0.5 + 0.01,
    );

    // Leggings pelvis + left/right legs (slightly slimmer than chest/boots so layers never z-fight!)
    this.legsBodyMesh = makeMesh(
      sizedMcBox(bodySize.x + 0.03, bodySize.y + 0.025, bodySize.z + 0.032, 8, 12, 4, 16, 16),
      rig.bones.body,
      bodySize.y * 0.5 - 0.01,
    );
    this.legsLeftMesh = makeMesh(
      sizedMcBox(legSize.x + 0.032, legSize.y + 0.02, legSize.z + 0.032, 4, 12, 4, 0, 16),
      rig.bones.leftLeg,
      -legSize.y * 0.5,
    );
    this.legsRightMesh = makeMesh(
      sizedMcBox(legSize.x + 0.032, legSize.y + 0.02, legSize.z + 0.032, 4, 12, 4, 0, 16),
      rig.bones.rightLeg,
      -legSize.y * 0.5,
    );

    // Boots (outer layer over lower legs)
    this.bootsLeftMesh = makeMesh(
      sizedMcBox(legSize.x + 0.062, legSize.y + 0.045, legSize.z + 0.062, 4, 12, 4, 0, 16),
      rig.bones.leftLeg,
      -legSize.y * 0.5 - 0.008,
    );
    this.bootsRightMesh = makeMesh(
      sizedMcBox(legSize.x + 0.062, legSize.y + 0.045, legSize.z + 0.062, 4, 12, 4, 0, 16),
      rig.bones.rightLeg,
      -legSize.y * 0.5 - 0.008,
    );

    makeLeatherOverlay('helmet',this.helmetMesh,rig.bones.head,'outer');
    makeLeatherOverlay('chestBody',this.chestBodyMesh,rig.bones.body,'outer');
    makeLeatherOverlay('chestLeftArm',this.chestLeftArmMesh,rig.bones.leftArm,'outer');
    makeLeatherOverlay('chestRightArm',this.chestRightArmMesh,rig.bones.rightArm,'outer');
    makeLeatherOverlay('legsBody',this.legsBodyMesh,rig.bones.body,'legs');
    makeLeatherOverlay('legsLeft',this.legsLeftMesh,rig.bones.leftLeg,'legs');
    makeLeatherOverlay('legsRight',this.legsRightMesh,rig.bones.rightLeg,'legs');
    makeLeatherOverlay('bootsLeft',this.bootsLeftMesh,rig.bones.leftLeg,'outer');
    makeLeatherOverlay('bootsRight',this.bootsRightMesh,rig.bones.rightLeg,'outer');

    this.ready = true;
  }

  sync(armor: readonly (Stack | null)[] | undefined, hideFirstPerson = false): void {
    if (!this.ready) return;
    const ids = armor ? armor.map(s => s?.id ?? 0) : [0, 0, 0, 0];
    const key = `${ids.join(',')}:${hideFirstPerson ? 1 : 0}`;
    if (key === this.currentKey) return;
    this.currentKey = key;

    const specAt = (idx: number): ArmorSpec | undefined => ids[idx] ? itemInfo(ids[idx]).armor : undefined;
    const helm = specAt(0);
    const chest = specAt(1);
    const legs = specAt(2);
    const boots = specAt(3);

    const applyPart=(mesh:THREE.Mesh|undefined,overlayKey:string,spec:ArmorSpec|undefined,layer:'outer'|'legs',visible=true)=>{
      if(!mesh)return;
      mesh.visible=Boolean(spec)&&visible;
      if(spec)mesh.material=this.materials.get(`${spec.material}:${layer}`)!;
      const overlay=this.leatherOverlays[overlayKey];
      if(overlay)overlay.visible=Boolean(spec?.material==='leather'&&visible);
    };
    applyPart(this.helmetMesh,'helmet',helm,'outer',!hideFirstPerson);
    applyPart(this.chestBodyMesh,'chestBody',chest,'outer');
    applyPart(this.chestLeftArmMesh,'chestLeftArm',chest,'outer',!hideFirstPerson);
    applyPart(this.chestRightArmMesh,'chestRightArm',chest,'outer',!hideFirstPerson);
    applyPart(this.legsBodyMesh,'legsBody',legs,'legs');
    applyPart(this.legsLeftMesh,'legsLeft',legs,'legs');
    applyPart(this.legsRightMesh,'legsRight',legs,'legs');
    applyPart(this.bootsLeftMesh,'bootsLeft',boots,'outer');
    applyPart(this.bootsRightMesh,'bootsRight',boots,'outer');
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.geometries.length = 0;
    for (const m of this.materials.values()) m.dispose();
    this.materials.clear();
    for (const t of this.textures.values()) t.dispose();
    this.textures.clear();
    this.ready = false;
  }
}
