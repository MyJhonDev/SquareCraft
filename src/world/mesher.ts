import {
  BLOCK_TABLE,B,FACES,TEXTURES,FACE_TILE_TABLE,FACE_TINT_TABLE,FOLIAGE_WEIGHT_TABLE,IS_OPAQUE_TABLE,
  blockTint,faceTexture,tileLayer,
} from '../blocks/registry';
import { findTorchSupport } from '../blocks/torch-support';
import { CHUNK_SIZE as S,PAD_SIZE as P,WORLD_HEIGHT as H,padIndex } from '../core/constants';
import type { ChunkMeshData,MeshBuffers } from './types';
import { computeSkylight } from './skylight';
import { architecturalQuads,inferDoorSupport,isArchitecturalShape,posePoint } from '../blocks/shapes';
import { computeBlockLight } from './block-light';
import { chestQuads } from '../blocks/chest-shape';
import { bedQuads } from '../blocks/bed-shape';
import { torchQuads } from '../blocks/torch-shape';

const STRIDE_X=1;
const STRIDE_Z=P;
const STRIDE_Y=P*P;
const AXIS_STRIDE=[STRIDE_X,STRIDE_Y,STRIDE_Z];
const AO_LUT=[.52,.68,.84,1];
const INV_15=1/15;
const CHEST_QUADS=chestQuads();
const BED_HEAD_QUADS=bedQuads('head');
const BED_FOOT_QUADS=bedQuads('foot');
const TORCH_QUADS=torchQuads();
const BEACH_SHORE_BLOCKS=new Set([B.sand,B.redSand,B.gravel,B.clay]);
const SHORE_WASH_WIDTH=.62;
const SHORE_WASH_LIFT=.008;

function colWaterDepth(data:Uint16Array,idx:number):number{
  if(data[idx]!==B.water)return 0;
  let d=1,scan=idx-STRIDE_Y;
  while(d<8&&scan>=0&&data[scan]===B.water){d++;scan-=STRIDE_Y;}
  return d;
}

function cornerFluidHeight(data:Uint16Array,levels:Uint8Array|undefined,i0:number,i1:number,i2:number,i3:number):number{
  if((data[i0]===B.water&&data[i0+STRIDE_Y]===B.water)||
     (data[i1]===B.water&&data[i1+STRIDE_Y]===B.water)||
     (data[i2]===B.water&&data[i2+STRIDE_Y]===B.water)||
     (data[i3]===B.water&&data[i3+STRIDE_Y]===B.water))return 1;
  let sum=0,count=0,hasSource=false;
  if(data[i0]===B.water){const lv=levels?.[i0]??0;if(lv===0)hasSource=true;sum+=(8-lv)*.125;count++;}
  if(data[i1]===B.water){const lv=levels?.[i1]??0;if(lv===0)hasSource=true;sum+=(8-lv)*.125;count++;}
  if(data[i2]===B.water){const lv=levels?.[i2]??0;if(lv===0)hasSource=true;sum+=(8-lv)*.125;count++;}
  if(data[i3]===B.water){const lv=levels?.[i3]??0;if(lv===0)hasSource=true;sum+=(8-lv)*.125;count++;}
  // Taper non-source spreading streams smoothly down onto dry solid ground (eliminates boxy side walls on spilled water!)
  if(!hasSource&&count>0){
    if(data[i0]===0&&i0>=STRIDE_Y&&IS_OPAQUE_TABLE[data[i0-STRIDE_Y]]){sum+=.04;count++;}
    if(data[i1]===0&&i1>=STRIDE_Y&&IS_OPAQUE_TABLE[data[i1-STRIDE_Y]]){sum+=.04;count++;}
    if(data[i2]===0&&i2>=STRIDE_Y&&IS_OPAQUE_TABLE[data[i2-STRIDE_Y]]){sum+=.04;count++;}
    if(data[i3]===0&&i3>=STRIDE_Y&&IS_OPAQUE_TABLE[data[i3-STRIDE_Y]]){sum+=.04;count++;}
  }
  return count>0?sum/count:1;
}

function cornerShoreFactor(data:Uint16Array,i0:number,i1:number,i2:number,i3:number):number{
  let dry=0;
  if(data[i0]!==B.water&&data[i0]!==0)dry++;
  if(data[i1]!==B.water&&data[i1]!==0)dry++;
  if(data[i2]!==B.water&&data[i2]!==0)dry++;
  if(data[i3]!==B.water&&data[i3]!==0)dry++;
  return dry*.25;
}

class Builder {
  private cap:number;
  private vCount=0;
  private iCount=0;
  private p:Float32Array;
  private n:Float32Array;
  private u:Float32Array;
  private c:Float32Array;
  private t:Float32Array;
  private e:Float32Array;
  private a:Float32Array;
  private w:Float32Array;
  private s:Float32Array;
  private l:Float32Array;
  private idx:Uint32Array;

  constructor(initialQuads=256){
    this.cap=initialQuads*4;
    this.p=new Float32Array(this.cap*3);
    this.n=new Float32Array(this.cap*3);
    this.u=new Float32Array(this.cap*2);
    this.c=new Float32Array(this.cap*3);
    this.t=new Float32Array(this.cap);
    this.e=new Float32Array(this.cap);
    this.a=new Float32Array(this.cap);
    this.w=new Float32Array(this.cap);
    this.s=new Float32Array(this.cap);
    this.l=new Float32Array(this.cap);
    this.idx=new Uint32Array(initialQuads*6);
  }

  private grow():void{
    const nextCap=this.cap*2,nextQuads=nextCap>>2;
    const growF32=(src:Float32Array,comp:number)=>{const dst=new Float32Array(nextCap*comp);dst.set(src);return dst;};
    this.p=growF32(this.p,3);this.n=growF32(this.n,3);this.u=growF32(this.u,2);this.c=growF32(this.c,3);
    this.t=growF32(this.t,1);this.e=growF32(this.e,1);this.a=growF32(this.a,1);this.w=growF32(this.w,1);
    this.s=growF32(this.s,1);this.l=growF32(this.l,1);
    const dstIdx=new Uint32Array(nextQuads*6);dstIdx.set(this.idx);this.idx=dstIdx;
    this.cap=nextCap;
  }

  quadFast(
    x0:number,y0:number,z0:number,x1:number,y1:number,z1:number,x2:number,y2:number,z2:number,x3:number,y3:number,z3:number,
    nx:number,ny:number,nz:number,
    u0:number,v0:number,u1:number,v1:number,u2:number,v2:number,u3:number,v3:number,
    tile:number,tr:number,tg:number,tb:number,emissive:number,
    ao0:number,ao1:number,ao2:number,ao3:number,
    s0:number,s1:number,s2:number,s3:number,
    l0:number,l1:number,l2:number,l3:number,
    w0:number,w1:number,w2:number,w3:number,
    flip:boolean,
    waveEdgeMask=0,
  ):void{
    if(this.vCount+4>this.cap)this.grow();
    const base=this.vCount,pOff=base*3,uOff=base*2,iOff=this.iCount;
    const p=this.p,n=this.n,u=this.u,c=this.c,t=this.t,e=this.e,a=this.a,w=this.w,s=this.s,l=this.l,idx=this.idx;
    p[pOff]=x0;p[pOff+1]=y0;p[pOff+2]=z0;
    p[pOff+3]=x1;p[pOff+4]=y1;p[pOff+5]=z1;
    p[pOff+6]=x2;p[pOff+7]=y2;p[pOff+8]=z2;
    p[pOff+9]=x3;p[pOff+10]=y3;p[pOff+11]=z3;

    n[pOff]=nx;n[pOff+1]=ny;n[pOff+2]=nz;
    n[pOff+3]=nx;n[pOff+4]=ny;n[pOff+5]=nz;
    n[pOff+6]=nx;n[pOff+7]=ny;n[pOff+8]=nz;
    n[pOff+9]=nx;n[pOff+10]=ny;n[pOff+11]=nz;

    u[uOff]=u0;u[uOff+1]=v0;u[uOff+2]=u1;u[uOff+3]=v1;u[uOff+4]=u2;u[uOff+5]=v2;u[uOff+6]=u3;u[uOff+7]=v3;

    c[pOff]=tr;c[pOff+1]=tg;c[pOff+2]=tb;
    c[pOff+3]=tr;c[pOff+4]=tg;c[pOff+5]=tb;
    c[pOff+6]=tr;c[pOff+7]=tg;c[pOff+8]=tb;
    c[pOff+9]=tr;c[pOff+10]=tg;c[pOff+11]=tb;

    t[base]=tile;t[base+1]=tile;t[base+2]=tile;t[base+3]=tile;
    e[base]=(waveEdgeMask&1)?1:emissive;e[base+1]=(waveEdgeMask&2)?1:emissive;e[base+2]=(waveEdgeMask&4)?1:emissive;e[base+3]=(waveEdgeMask&8)?1:emissive;
    a[base]=ao0;a[base+1]=ao1;a[base+2]=ao2;a[base+3]=ao3;
    s[base]=s0;s[base+1]=s1;s[base+2]=s2;s[base+3]=s3;
    l[base]=l0;l[base+1]=l1;l[base+2]=l2;l[base+3]=l3;
    w[base]=w0;w[base+1]=w1;w[base+2]=w2;w[base+3]=w3;

    if(flip){idx[iOff]=base;idx[iOff+1]=base+2;idx[iOff+2]=base+1;idx[iOff+3]=base;idx[iOff+4]=base+3;idx[iOff+5]=base+2;}
    else{idx[iOff]=base;idx[iOff+1]=base+1;idx[iOff+2]=base+2;idx[iOff+3]=base;idx[iOff+4]=base+2;idx[iOff+5]=base+3;}
    this.vCount+=4;this.iCount+=6;
  }

  waterTopQuad(
    x0:number,y0:number,z0:number,x1:number,y1:number,z1:number,x2:number,y2:number,z2:number,x3:number,y3:number,z3:number,
    nx:number,ny:number,nz:number,tile:number,
    wd0:number,wd1:number,wd2:number,wd3:number,
    sh0:number,sh1:number,sh2:number,sh3:number,
    flowG:number,flowB:number,
    sk0:number,sk1:number,sk2:number,sk3:number,
    bl0:number,bl1:number,bl2:number,bl3:number,
  ):void{
    if(this.vCount+4>this.cap)this.grow();
    const base=this.vCount,pOff=base*3,uOff=base*2,iOff=this.iCount;
    const p=this.p,n=this.n,u=this.u,c=this.c,t=this.t,e=this.e,a=this.a,w=this.w,s=this.s,l=this.l,idx=this.idx;
    p[pOff]=x0;p[pOff+1]=y0;p[pOff+2]=z0;
    p[pOff+3]=x1;p[pOff+4]=y1;p[pOff+5]=z1;
    p[pOff+6]=x2;p[pOff+7]=y2;p[pOff+8]=z2;
    p[pOff+9]=x3;p[pOff+10]=y3;p[pOff+11]=z3;

    n[pOff]=nx;n[pOff+1]=ny;n[pOff+2]=nz;
    n[pOff+3]=nx;n[pOff+4]=ny;n[pOff+5]=nz;
    n[pOff+6]=nx;n[pOff+7]=ny;n[pOff+8]=nz;
    n[pOff+9]=nx;n[pOff+10]=ny;n[pOff+11]=nz;

    u[uOff]=x0;u[uOff+1]=z0;u[uOff+2]=x1;u[uOff+3]=z1;u[uOff+4]=x2;u[uOff+5]=z2;u[uOff+6]=x3;u[uOff+7]=z3;

    c[pOff]=sh0;c[pOff+1]=flowG;c[pOff+2]=flowB;
    c[pOff+3]=sh1;c[pOff+4]=flowG;c[pOff+5]=flowB;
    c[pOff+6]=sh2;c[pOff+7]=flowG;c[pOff+8]=flowB;
    c[pOff+9]=sh3;c[pOff+10]=flowG;c[pOff+11]=flowB;

    t[base]=tile;t[base+1]=tile;t[base+2]=tile;t[base+3]=tile;
    e[base]=0;e[base+1]=0;e[base+2]=0;e[base+3]=0;
    a[base]=wd0;a[base+1]=wd1;a[base+2]=wd2;a[base+3]=wd3;
    s[base]=sk0;s[base+1]=sk1;s[base+2]=sk2;s[base+3]=sk3;
    l[base]=bl0;l[base+1]=bl1;l[base+2]=bl2;l[base+3]=bl3;
    w[base]=0;w[base+1]=0;w[base+2]=0;w[base+3]=0;

    idx[iOff]=base;idx[iOff+1]=base+1;idx[iOff+2]=base+2;idx[iOff+3]=base;idx[iOff+4]=base+2;idx[iOff+5]=base+3;
    this.vCount+=4;this.iCount+=6;
  }

  shoreWashQuad(
    x0:number,z0:number,x1:number,z1:number,x2:number,z2:number,x3:number,z3:number,
    y:number,tile:number,sky:number,block:number,
  ):void{
    this.waterTopQuad(
      x0,y,z0,x1,y,z1,x2,y,z2,x3,y,z3,
      0,1,0,tile,
      .25,.25,.25,.25,
      2,2,2,2,
      .5,.5,
      sky,sky,sky,sky,
      block,block,block,block,
    );
  }

  quad(points:number[][],normal:number[],width:number,height:number,tile:number,tint:number[],emissive:number,ao:number[],sky:number,flip=false,customUV?:number[][],wind?:number[],block=0):void{
    const p0=points[0],p1=points[1],p2=points[2],p3=points[3];
    const u0=customUV?customUV[0][0]:0,v0=customUV?customUV[0][1]:0;
    const u1=customUV?customUV[1][0]:width,v1=customUV?customUV[1][1]:0;
    const u2=customUV?customUV[2][0]:width,v2=customUV?customUV[2][1]:height;
    const u3=customUV?customUV[3][0]:0,v3=customUV?customUV[3][1]:height;
    this.quadFast(
      p0[0],p0[1],p0[2],p1[0],p1[1],p1[2],p2[0],p2[1],p2[2],p3[0],p3[1],p3[2],
      normal[0],normal[1],normal[2],
      u0,v0,u1,v1,u2,v2,u3,v3,
      tile,tint[0],tint[1],tint[2],emissive,
      ao[0],ao[1],ao[2],ao[3],
      sky,sky,sky,sky,
      block,block,block,block,
      wind?wind[0]:0,wind?wind[1]:0,wind?wind[2]:0,wind?wind[3]:0,
      flip,
    );
  }

  finish():MeshBuffers{
    const vc=this.vCount,ic=this.iCount;
    return{
      position:this.p.slice(0,vc*3),
      normal:this.n.slice(0,vc*3),
      uv:this.u.slice(0,vc*2),
      color:this.c.slice(0,vc*3),
      tile:this.t.slice(0,vc),
      emissive:this.e.slice(0,vc),
      ao:this.a.slice(0,vc),
      windWeight:this.w.slice(0,vc),
      skyLight:this.s.slice(0,vc),
      blockLight:this.l.slice(0,vc),
      indices:this.idx.slice(0,ic),
    };
  }
}

const scratchMask=new Uint32Array(S*H);
const scratchLightMask=new Uint32Array(S*H);
const scratchCoord=[0,0,0,0,0,0,0,0,0,0,0,0];

/** Greedy rectangles require identical block, orientation, skylight and four-corner AO. */
export function meshChunk(data:Uint16Array,levels?:Uint8Array,supports:[number,number,number,number,number,number][]=[],ambient?:Uint8Array,emitted?:Uint8Array):ChunkMeshData {
  const attachments=supports.length?new Map(supports.map(([x,y,z,dx,dy,dz])=>[`${x},${y},${z}`,[dx,dy,dz]])):null;
  const builders={opaque:new Builder(1024),cutout:new Builder(256),blend:new Builder(64),water:new Builder(128)};
  const skyLight=ambient??computeSkylight(data);
  const blockLight=emitted??computeBlockLight(data);
  const dims=[S,H,S],mask=scratchMask,lightMask=scratchLightMask,lights:number[]=[],containers:number[]=[];
  const padOrigin=padIndex(0,0,0),maxPadIdx=data.length;

  for(let d=0;d<3;d++){
    const u=(d+1)%3,v=(d+2)%3,nu=dims[u],nv=dims[v],nd=dims[d];
    const sdBase=AXIS_STRIDE[d],su=AXIS_STRIDE[u],sv=AXIS_STRIDE[v];
    for(let sIdx=0;sIdx<2;sIdx++){
      const sign=sIdx===0?-1:1,sd=sign*sdBase,faceIdx=d*2+(sign===1?0:1);
      const nx=d===0?sign:0,ny=d===1?sign:0,nz=d===2?sign:0,flip=sign<0;
      for(let slice=0;slice<nd;slice++){
        const sliceBase=padOrigin+slice*sdBase;
        let index=0;
        for(let j=0;j<nv;j++){
          let cellIdx=sliceBase+j*sv;
          for(let i=0;i<nu;i++,cellIdx+=su,index++){
            const id=data[cellIdx];
            if(!id){mask[index]=0;continue;}
            const b=BLOCK_TABLE[id];
            if(!b||id===B.water||b.shape!=='cube'||b.render==='cross'){mask[index]=0;continue;}
            const frontIdx=cellIdx+sd,neighbor=data[frontIdx];
            if(IS_OPAQUE_TABLE[neighbor]||(neighbor===id&&b.render!=='cutout')){mask[index]=0;continue;}

            // Sample 3×3 neighborhood in front plane once for AO + skyLight + blockLight.
            const idx00=frontIdx;
            const idxM0=frontIdx-su,idxP0=frontIdx+su;
            const idx0M=frontIdx-sv,idx0P=frontIdx+sv;
            const idxMM=idxM0-sv,idxPM=idxP0-sv,idxPP=idxP0+sv,idxMP=idxM0+sv;

            const op00=IS_OPAQUE_TABLE[neighbor];
            const opM0=IS_OPAQUE_TABLE[data[idxM0]],opP0=IS_OPAQUE_TABLE[data[idxP0]];
            const op0M=IS_OPAQUE_TABLE[data[idx0M]],op0P=IS_OPAQUE_TABLE[data[idx0P]];
            const opMM=IS_OPAQUE_TABLE[data[idxMM]],opPM=IS_OPAQUE_TABLE[data[idxPM]];
            const opPP=IS_OPAQUE_TABLE[data[idxPP]],opMP=IS_OPAQUE_TABLE[data[idxMP]];

            let packed=255;
            if(b.render==='opaque'||b.render==='cutout'){
              const ao0=(opM0&&op0M)?0:3-opM0-op0M-opMM;
              const ao1=(opP0&&op0M)?0:3-opP0-op0M-opPM;
              const ao2=(opP0&&op0P)?0:3-opP0-op0P-opPP;
              const ao3=(opM0&&op0P)?0:3-opM0-op0P-opMP;
              packed=ao0|(ao1<<2)|(ao2<<4)|(ao3<<6);
            }

            // Corner 0 (-u, -v)
            const c0=(1-op00)+(1-opM0)+(1-op0M)+(1-opMM);
            const s0=c0?Math.round(((op00?0:skyLight[idx00])+(opM0?0:skyLight[idxM0])+(op0M?0:skyLight[idx0M])+(opMM?0:skyLight[idxMM]))/c0):0;
            const g0=c0?Math.round(((op00?0:blockLight[idx00])+(opM0?0:blockLight[idxM0])+(op0M?0:blockLight[idx0M])+(opMM?0:blockLight[idxMM]))/c0):0;
            // Corner 1 (+u, -v)
            const c1=(1-op00)+(1-opP0)+(1-op0M)+(1-opPM);
            const s1=c1?Math.round(((op00?0:skyLight[idx00])+(opP0?0:skyLight[idxP0])+(op0M?0:skyLight[idx0M])+(opPM?0:skyLight[idxPM]))/c1):0;
            const g1=c1?Math.round(((op00?0:blockLight[idx00])+(opP0?0:blockLight[idxP0])+(op0M?0:blockLight[idx0M])+(opPM?0:blockLight[idxPM]))/c1):0;
            // Corner 2 (+u, +v)
            const c2=(1-op00)+(1-opP0)+(1-op0P)+(1-opPP);
            const s2=c2?Math.round(((op00?0:skyLight[idx00])+(opP0?0:skyLight[idxP0])+(op0P?0:skyLight[idx0P])+(opPP?0:skyLight[idxPP]))/c2):0;
            const g2=c2?Math.round(((op00?0:blockLight[idx00])+(opP0?0:blockLight[idxP0])+(op0P?0:blockLight[idx0P])+(opPP?0:blockLight[idxPP]))/c2):0;
            // Corner 3 (-u, +v)
            const c3=(1-op00)+(1-opM0)+(1-op0P)+(1-opMP);
            const s3=c3?Math.round(((op00?0:skyLight[idx00])+(opM0?0:skyLight[idxM0])+(op0P?0:skyLight[idx0P])+(opMP?0:skyLight[idxMP]))/c3):0;
            const g3=c3?Math.round(((op00?0:blockLight[idx00])+(opM0?0:blockLight[idxM0])+(op0P?0:blockLight[idx0P])+(opMP?0:blockLight[idxMP]))/c3):0;

            let waterCode=0;
            if(neighbor===B.water&&b.emissive===0&&(b.render==='opaque'||b.render==='cutout')){
              waterCode=1;
              let scan=frontIdx+STRIDE_Y;
              while(waterCode<8&&scan<maxPadIdx&&data[scan]===B.water){waterCode++;scan+=STRIDE_Y;}
            }

            lightMask[index]=(s0|(s1<<4)|(s2<<8)|(s3<<12)|(g0<<16)|(g1<<20)|(g2<<24)|(g3<<28))>>>0;
            mask[index]=id|(packed<<8)|(waterCode<<16);
          }
        }

        const planeCoord=slice+(sign>0?1:0);
        for(let j=0;j<nv;j++){
          for(let i=0;i<nu;){
            const start=i+j*nu,key=mask[start];
            if(!key){i++;continue;}
            const lightKey=lightMask[start];
            let w=1;
            while(i+w<nu&&mask[start+w]===key&&lightMask[start+w]===lightKey)w++;
            let h=1;
            outer:while(j+h<nv){
              const row=start+h*nu;
              for(let k=0;k<w;k++)if(mask[row+k]!==key||lightMask[row+k]!==lightKey)break outer;
              h++;
            }
            for(let yy=0;yy<h;yy++){
              const row=start+yy*nu;
              for(let xx=0;xx<w;xx++)mask[row+xx]=0;
            }

            const id=key&255,b=BLOCK_TABLE[id]!,packed=(key>>>8)&255,waterCode=(key>>>16)&15;
            const faceEmissive=waterCode>0?-waterCode:b.emissive;
            const tile=FACE_TILE_TABLE[id*6+faceIdx],tintBase=(id*6+faceIdx)*3;
            const tr=FACE_TINT_TABLE[tintBase],tg=FACE_TINT_TABLE[tintBase+1],tb=FACE_TINT_TABLE[tintBase+2];
            const weight=FOLIAGE_WEIGHT_TABLE[id];

            // Compute 4 corner 3D positions in scratchCoord without allocating arrays
            scratchCoord[d]=planeCoord;scratchCoord[u]=i;scratchCoord[v]=j;
            scratchCoord[3+d]=planeCoord;scratchCoord[3+u]=i+w;scratchCoord[3+v]=j;
            scratchCoord[6+d]=planeCoord;scratchCoord[6+u]=i+w;scratchCoord[6+v]=j+h;
            scratchCoord[9+d]=planeCoord;scratchCoord[9+u]=i;scratchCoord[9+v]=j+h;

            const x0=scratchCoord[0],y0=scratchCoord[1],z0=scratchCoord[2];
            const x1=scratchCoord[3],y1=scratchCoord[4],z1=scratchCoord[5];
            const x2=scratchCoord[6],y2=scratchCoord[7],z2=scratchCoord[8];
            const x3=scratchCoord[9],y3=scratchCoord[10],z3=scratchCoord[11];

            const u0=d===0?z0:x0,v0=d===1?z0:y0;
            const u1=d===0?z1:x1,v1=d===1?z1:y1;
            const u2=d===0?z2:x2,v2=d===1?z2:y2;
            const u3=d===0?z3:x3,v3=d===1?z3:y3;

            builders[b.render as 'opaque'|'cutout'|'blend'].quadFast(
              x0,y0,z0,x1,y1,z1,x2,y2,z2,x3,y3,z3,
              nx,ny,nz,
              u0,v0,u1,v1,u2,v2,u3,v3,
              tile,tr,tg,tb,faceEmissive,
              AO_LUT[packed&3],AO_LUT[(packed>>>2)&3],AO_LUT[(packed>>>4)&3],AO_LUT[(packed>>>6)&3],
              (lightKey&15)*INV_15,((lightKey>>>4)&15)*INV_15,((lightKey>>>8)&15)*INV_15,((lightKey>>>12)&15)*INV_15,
              ((lightKey>>>16)&15)*INV_15,((lightKey>>>20)&15)*INV_15,((lightKey>>>24)&15)*INV_15,((lightKey>>>28)&15)*INV_15,
              weight,weight,weight,weight,
              flip,
            );
            i+=w;
          }
        }
      }
    }
  }

  for(let z=0;z<S;z++)for(let x=0;x<S;x++){
    let idx=padIndex(x,0,z);
    for(let y=0;y<H;y++,idx+=STRIDE_Y){
      const id=data[idx];if(!id)continue;
      const b=BLOCK_TABLE[id];if(!b)continue;
      if(b.container)containers.push(x,y,z,id);
      if(b.emissive>0&&id!==B.lava)lights.push(x+.5,y+.6,z+.5,b.emissive);
      if(b.shape==='chest'||b.shape==='bedFoot'||b.shape==='bedHead'){
        const quads=b.shape==='chest'?CHEST_QUADS:b.shape==='bedHead'?BED_HEAD_QUADS:BED_FOOT_QUADS;
        const sky=skyLight[idx]*INV_15,bl=blockLight[idx]*INV_15;
        for(const q of quads){
          const p0=q.points[0],p1=q.points[1],p2=q.points[2],p3=q.points[3],uv=q.uv,n=q.normal;
          builders.cutout.quadFast(
            p0[0]+x,p0[1]+y,p0[2]+z,p1[0]+x,p1[1]+y,p1[2]+z,p2[0]+x,p2[1]+y,p2[2]+z,p3[0]+x,p3[1]+y,p3[2]+z,
            n[0],n[1],n[2],
            uv[0][0],uv[0][1],uv[1][0],uv[1][1],uv[2][0],uv[2][1],uv[3][0],uv[3][1],
            tileLayer(TEXTURES[faceTexture(b,q.face)]),1,1,1,0,
            1,1,1,1,sky,sky,sky,sky,bl,bl,bl,bl,0,0,0,0,false,
          );
        }
        continue;
      }
      if(isArchitecturalShape(b.shape)){
        const supArr=attachments?.get(`${x},${y},${z}`);
        const door=b.shape==='doorBottom'||b.shape==='doorTop';
        const sup=supArr?{x:supArr[0],y:supArr[1],z:supArr[2]}:door?inferDoorSupport({
          xm:data[idx-STRIDE_X],xp:data[idx+STRIDE_X],zm:data[idx-STRIDE_Z],zp:data[idx+STRIDE_Z],
        }):undefined;
        const neighbors=b.shape==='fence'?{
          xm:data[idx-STRIDE_X],xp:data[idx+STRIDE_X],
          zm:data[idx-STRIDE_Z],zp:data[idx+STRIDE_Z],
        }:undefined;
        const quads=architecturalQuads(b,sup,neighbors);
        const sky=Math.max(skyLight[idx],skyLight[idx+STRIDE_Y]??0)*INV_15;
        const bl=Math.max(blockLight[idx],blockLight[idx+STRIDE_Y]??0)*INV_15;
        for(const q of quads){
          const p0=q.points[0],p1=q.points[1],p2=q.points[2],p3=q.points[3],uv=q.uv,n=q.normal;
          const tint=blockTint(b,q.face);
          builders.cutout.quadFast(
            p0[0]+x,p0[1]+y,p0[2]+z,p1[0]+x,p1[1]+y,p1[2]+z,p2[0]+x,p2[1]+y,p2[2]+z,p3[0]+x,p3[1]+y,p3[2]+z,
            n[0],n[1],n[2],
            uv[0][0],uv[0][1],uv[1][0],uv[1][1],uv[2][0],uv[2][1],uv[3][0],uv[3][1],
            tileLayer(TEXTURES[faceTexture(b,q.face)]),tint[0],tint[1],tint[2],b.emissive,
            1,1,1,1,sky,sky,sky,sky,bl,bl,bl,bl,0,0,0,0,false,
          );
        }
        continue;
      }
      if(id===B.water){
        const hasWaterAbove=data[idx+STRIDE_Y]===B.water;
        const iMM=idx-STRIDE_X-STRIDE_Z,i0M=idx-STRIDE_Z,iPM=idx+STRIDE_X-STRIDE_Z;
        const iM0=idx-STRIDE_X,iP0=idx+STRIDE_X;
        const iMP=idx-STRIDE_X+STRIDE_Z,i0P=idx+STRIDE_Z,iPP=idx+STRIDE_X+STRIDE_Z;

        // Smooth 4-corner 3D fluid heights: c00=(-X,-Z), c01=(-X,+Z), c11=(+X,+Z), c10=(+X,-Z)
        const h00=hasWaterAbove?1:cornerFluidHeight(data,levels,iMM,i0M,iM0,idx);
        const h01=hasWaterAbove?1:cornerFluidHeight(data,levels,iM0,idx,iMP,i0P);
        const h11=hasWaterAbove?1:cornerFluidHeight(data,levels,idx,iP0,i0P,iPP);
        const h10=hasWaterAbove?1:cornerFluidHeight(data,levels,i0M,iPM,idx,iP0);

        const selfSky=skyLight[idx],selfBlock=blockLight[idx];

        // Emit 2x2 subdivided 3D sloped top surface when exposed above
        if(!hasWaterAbove&&!IS_OPAQUE_TABLE[data[idx+STRIDE_Y]]){
          const topIdx=idx+STRIDE_Y;
          const nSky=skyLight[topIdx]??0,nBlk=blockLight[topIdx]??0;
          const fallbackSky=(selfSky>nSky?selfSky:nSky)*INV_15;
          const fallbackBlock=(selfBlock>nBlk?selfBlock:nBlk)*INV_15;
          const sampleCornerLight=(c0:number,c1:number,c2:number,c3:number,arr:Uint8Array,fallback:number):number=>{
            let sum=0,cnt=0;
            for(const baseCell of[c0,c1,c2,c3]){
              const upCell=baseCell+STRIDE_Y;
              if(!IS_OPAQUE_TABLE[data[upCell]]){
                const a=arr[upCell]??0,bVal=IS_OPAQUE_TABLE[data[baseCell]]?0:(arr[baseCell]??0);
                sum+=a>bVal?a:bVal;cnt++;
              }
            }
            return cnt>0?(sum/cnt)*INV_15:fallback;
          };
          const sk00=sampleCornerLight(iMM,i0M,iM0,idx,skyLight,fallbackSky);
          const sk02=sampleCornerLight(iM0,idx,iMP,i0P,skyLight,fallbackSky);
          const sk22=sampleCornerLight(idx,iP0,i0P,iPP,skyLight,fallbackSky);
          const sk20=sampleCornerLight(i0M,iPM,idx,iP0,skyLight,fallbackSky);
          const sk01=(sk00+sk02)*.5,sk21=(sk20+sk22)*.5,sk10=(sk00+sk20)*.5,sk12=(sk02+sk22)*.5,sk11=(sk00+sk02+sk22+sk20)*.25;

          const bl00=sampleCornerLight(iMM,i0M,iM0,idx,blockLight,fallbackBlock);
          const bl02=sampleCornerLight(iM0,idx,iMP,i0P,blockLight,fallbackBlock);
          const bl22=sampleCornerLight(idx,iP0,i0P,iPP,blockLight,fallbackBlock);
          const bl20=sampleCornerLight(i0M,iPM,idx,iP0,blockLight,fallbackBlock);
          const bl01=(bl00+bl02)*.5,bl21=(bl20+bl22)*.5,bl10=(bl00+bl20)*.5,bl12=(bl02+bl22)*.5,bl11=(bl00+bl02+bl22+bl20)*.25;

          const topTile=FACE_TILE_TABLE[id*6+2];

          const d00=colWaterDepth(data,idx);
          const dM0=colWaterDepth(data,iM0),dP0=colWaterDepth(data,iP0);
          const d0M=colWaterDepth(data,i0M),d0P=colWaterDepth(data,i0P);
          const dMM=colWaterDepth(data,iMM),dPM=colWaterDepth(data,iPM);
          const dMP=colWaterDepth(data,iMP),dPP=colWaterDepth(data,iPP);
          const wd00=(dMM+d0M+dM0+d00)*(1/32);
          const wd01=(dM0+d00+dMP+d0P)*(1/32);
          const wd11=(d00+dP0+d0P+dPP)*(1/32);
          const wd10=(d0M+dPM+d00+dP0)*(1/32);

          const sh00=cornerShoreFactor(data,iMM,i0M,iM0,idx);
          const sh01=cornerShoreFactor(data,iM0,idx,iMP,i0P);
          const sh11=cornerShoreFactor(data,idx,iP0,i0P,iPP);
          const sh10=cornerShoreFactor(data,i0M,iPM,idx,iP0);

          const slopeX=(h00+h01)-(h10+h11),slopeZ=(h00+h10)-(h01+h11);
          const nLen=Math.hypot(slopeX*.5,1,slopeZ*.5)||1;
          const nx=(slopeX*.5)/nLen,ny=1/nLen,nz=(slopeZ*.5)/nLen;
          const flowG=Math.max(0,Math.min(1,slopeX*.5+.5));
          const flowB=Math.max(0,Math.min(1,slopeZ*.5+.5));

          // 3x3 vertex grid across the 1x1 block for 0.5m 3D wave geometry resolution
          const y00=y+h00,y02=y+h01,y22=y+h11,y20=y+h10;
          const y01=(y00+y02)*.5,y21=(y20+y22)*.5,y10=(y00+y20)*.5,y12=(y02+y22)*.5,y11=(y00+y02+y22+y20)*.25;
          const w01=(wd00+wd01)*.5,w21=(wd10+wd11)*.5,w10=(wd00+wd10)*.5,w12=(wd01+wd11)*.5,w11=(wd00+wd01+wd11+wd10)*.25;
          const s01=(sh00+sh01)*.5,s21=(sh10+sh11)*.5,s10=(sh00+sh10)*.5,s12=(sh01+sh11)*.5,s11=(sh00+sh01+sh11+sh10)*.25;
          const xm=x+.5,xE=x+1,zm=z+.5,zE=z+1;

          builders.water.waterTopQuad(x,y00,z, x,y01,zm, xm,y11,zm, xm,y10,z, nx,ny,nz,topTile, wd00,w01,w11,w10, sh00,s01,s11,s10, flowG,flowB, sk00,sk01,sk11,sk10, bl00,bl01,bl11,bl10);
          builders.water.waterTopQuad(x,y01,zm, x,y02,zE, xm,y12,zE, xm,y11,zm, nx,ny,nz,topTile, w01,wd01,w12,w11, s01,sh01,s12,s11, flowG,flowB, sk01,sk02,sk12,sk11, bl01,bl02,bl12,bl11);
          builders.water.waterTopQuad(xm,y11,zm, xm,y12,zE, xE,y22,zE, xE,y21,zm, nx,ny,nz,topTile, w11,w12,wd11,w21, s11,s12,sh11,s21, flowG,flowB, sk11,sk12,sk22,sk21, bl11,bl12,bl22,bl21);
          builders.water.waterTopQuad(xm,y10,z, xm,y11,zm, xE,y21,zm, xE,y20,z, nx,ny,nz,topTile, w10,w11,w21,wd10, s10,s11,s21,sh10, flowG,flowB, sk10,sk11,sk21,sk20, bl10,bl11,bl21,bl20);
        }

        // Bottom & external side faces (suppress internal vertical walls between connected water cells!)
        if(data[idx-STRIDE_Y]!==B.water&&!IS_OPAQUE_TABLE[data[idx-STRIDE_Y]]){
          const botIdx=idx-STRIDE_Y,nSky=skyLight[botIdx]??0,nBlk=blockLight[botIdx]??0;
          const faceSky=(selfSky>nSky?selfSky:nSky)*INV_15,faceBlock=(selfBlock>nBlk?selfBlock:nBlk)*INV_15;
          const botTile=FACE_TILE_TABLE[id*6+3];
          builders.water.quadFast(
            x,y,z, x,y,z+1, x+1,y,z+1, x+1,y,z,
            0,-1,0, x,z, x,z+1, x+1,z+1, x+1,z,
            botTile,0,.5,.5,0, .35,.35,.35,.35, faceSky,faceSky,faceSky,faceSky, faceBlock,faceBlock,faceBlock,faceBlock, 0,0,0,0, true,
          );
        }
        // 4 horizontal sides: -X, +X, -Z, +Z (only against non-opaque, non-connected-water cells such as air/glass waterfalls)
        for(let side=0;side<4;side++){
          const dx=side===0?-1:side===1?1:0,dz=side===2?-1:side===3?1:0;
          const nIdx=idx+dx*STRIDE_X+dz*STRIDE_Z,nId=data[nIdx];
          if(nId===B.water)continue;
          if(IS_OPAQUE_TABLE[nId]){
            const shoreTop=nIdx+STRIDE_Y;
            if(!hasWaterAbove&&(levels?.[idx]??0)===0&&BEACH_SHORE_BLOCKS.has(nId)&&data[shoreTop]===0){
              const washY=y+1+SHORE_WASH_LIFT;
              const washTile=FACE_TILE_TABLE[id*6+2];
              const washSky=Math.max(selfSky,skyLight[shoreTop]??0)*INV_15;
              const washBlock=Math.max(selfBlock,blockLight[shoreTop]??0)*INV_15;
              for(let segment=0;segment<2;segment++){
                const a=segment*.5,b=a+.5;
                if(side===0){
                  builders.water.shoreWashQuad(x-SHORE_WASH_WIDTH,z+a,x-SHORE_WASH_WIDTH,z+b,x,z+b,x,z+a,washY,washTile,washSky,washBlock);
                }else if(side===1){
                  builders.water.shoreWashQuad(x+1,z+a,x+1,z+b,x+1+SHORE_WASH_WIDTH,z+b,x+1+SHORE_WASH_WIDTH,z+a,washY,washTile,washSky,washBlock);
                }else if(side===2){
                  builders.water.shoreWashQuad(x+a,z,x+b,z,x+b,z-SHORE_WASH_WIDTH,x+a,z-SHORE_WASH_WIDTH,washY,washTile,washSky,washBlock);
                }else{
                  builders.water.shoreWashQuad(x+a,z+1+SHORE_WASH_WIDTH,x+b,z+1+SHORE_WASH_WIDTH,x+b,z+1,x+a,z+1,washY,washTile,washSky,washBlock);
                }
              }
            }
            continue;
          }
          const faceIdx=side===0?1:side===1?0:side===2?5:4,sideTile=FACE_TILE_TABLE[id*6+faceIdx];
          const nSky=skyLight[nIdx]??0,nBlk=blockLight[nIdx]??0;
          const faceSky=(selfSky>nSky?selfSky:nSky)*INV_15,faceBlock=(selfBlock>nBlk?selfBlock:nBlk)*INV_15;
          // Only mark true plunging waterfalls (water above or open drop below) for whitewater cascade foam!
          const belowSelf=y>0?data[idx-STRIDE_Y]:B.stone;
          const waterfallFlag=(hasWaterAbove||belowSelf===0||belowSelf===B.water)?1:0;
          const sideDepth=hasWaterAbove?.42:.16;
          if(side===0){
            builders.water.quadFast(x,y,z, x,y+h00,z, x,y+h01,z+1, x,y,z+1, -1,0,0, z,y, z,y+h00, z+1,y+h01, z+1,y, sideTile,waterfallFlag,.5,.5,0, sideDepth,sideDepth,sideDepth,sideDepth, faceSky,faceSky,faceSky,faceSky, faceBlock,faceBlock,faceBlock,faceBlock, 0,0,0,0, true, 0b0110);
          }else if(side===1){
            builders.water.quadFast(x+1,y,z, x+1,y+h10,z, x+1,y+h11,z+1, x+1,y,z+1, 1,0,0, z,y, z,y+h10, z+1,y+h11, z+1,y, sideTile,waterfallFlag,.5,.5,0, sideDepth,sideDepth,sideDepth,sideDepth, faceSky,faceSky,faceSky,faceSky, faceBlock,faceBlock,faceBlock,faceBlock, 0,0,0,0, false, 0b0110);
          }else if(side===2){
            builders.water.quadFast(x,y,z, x+1,y,z, x+1,y+h10,z, x,y+h00,z, 0,0,-1, x,y, x+1,y, x+1,y+h10, x,y+h00, sideTile,waterfallFlag,.5,.5,0, sideDepth,sideDepth,sideDepth,sideDepth, faceSky,faceSky,faceSky,faceSky, faceBlock,faceBlock,faceBlock,faceBlock, 0,0,0,0, true, 0b1100);
          }else{
            builders.water.quadFast(x,y,z+1, x+1,y,z+1, x+1,y+h11,z+1, x,y+h01,z+1, 0,0,1, x,y, x+1,y, x+1,y+h11, x,y+h01, sideTile,waterfallFlag,.5,.5,0, sideDepth,sideDepth,sideDepth,sideDepth, faceSky,faceSky,faceSky,faceSky, faceBlock,faceBlock,faceBlock,faceBlock, 0,0,0,0, false, 0b1100);
          }
        }
        continue;
      }
      if(b.shape==='cactus'){
        const lo=1/16,hi=15/16,tint=blockTint(b,'top'),builder=builders.cutout;
        const sky=skyLight[idx]*INV_15,bl=blockLight[idx]*INV_15;
        for(let d=0;d<3;d++)for(const sign of[-1,1]){
          if(d===1&&data[idx+sign*STRIDE_Y]===id)continue;
          const u=(d+1)%3,v=(d+2)%3,p=[x+lo,y,z+lo],end=[x+hi,y+1,z+hi];p[d]=sign>0?end[d]:p[d];
          const a=p.slice(),bb=p.slice(),c=p.slice(),dd=p.slice();bb[u]=end[u];c[u]=end[u];c[v]=end[v];dd[v]=end[v];
          const normal=[0,0,0];normal[d]=sign;
          const uv=d===1?[[lo,lo],[hi,lo],[hi,hi],[lo,hi]]:d===0?[[lo,0],[lo,1],[hi,1],[hi,0]]:[[lo,0],[hi,0],[hi,1],[lo,1]];
          builder.quad([a,bb,c,dd],normal,1,1,FACE_TILE_TABLE[id*6+(d*2+(sign>0?0:1))],tint,0,[1,1,1,1],sky,sign<0,uv,undefined,bl);
        }
        continue;
      }
      if(b.render!=='cross')continue;
      const tile=TEXTURES[faceTexture(b,'top')].layer,sky=skyLight[idx]*INV_15,bl=blockLight[idx]*INV_15;
      const tintBase=(id*6+2)*3,tr=FACE_TINT_TABLE[tintBase],tg=FACE_TINT_TABLE[tintBase+1],tb=FACE_TINT_TABLE[tintBase+2];
      if(b.shape==='torch'){
        const explicit=attachments?.get(`${x},${y},${z}`),support=explicit?{x:explicit[0],y:explicit[1],z:explicit[2]}:findTorchSupport((dx,dy,dz)=>data[padIndex(x+dx,y+dy,z+dz)]??0);
        const wall=support&&support.y===0?{x:support.x,y:support.y,z:support.z}:null;
        for(const q of TORCH_QUADS){
          const p0=wall?posePoint(b,q.points[0],wall):q.points[0];
          const p1=wall?posePoint(b,q.points[1],wall):q.points[1];
          const p2=wall?posePoint(b,q.points[2],wall):q.points[2];
          const p3=wall?posePoint(b,q.points[3],wall):q.points[3];
          let nx=q.normal[0],ny=q.normal[1],nz=q.normal[2];
          if(wall){
            const ux=p1[0]-p0[0],uy=p1[1]-p0[1],uz=p1[2]-p0[2],vx=p2[0]-p0[0],vy=p2[1]-p0[1],vz=p2[2]-p0[2];
            const cx=uy*vz-uz*vy,cy=uz*vx-ux*vz,cz=ux*vy-uy*vx,len=Math.hypot(cx,cy,cz)||1;
            nx=cx/len;ny=cy/len;nz=cz/len;
          }
          const uv=q.uv;
          const faceGlow=b.emissive*(q.face==='top'?1:q.face==='bottom'?.48:Math.abs(q.normal[0])>.5?.76:.88);
          const faceShade=q.face==='top'?1:q.face==='bottom'?.65:Math.abs(q.normal[0])>.5?.82:.92;
          builders.cutout.quadFast(
            p0[0]+x,p0[1]+y,p0[2]+z,p1[0]+x,p1[1]+y,p1[2]+z,p2[0]+x,p2[1]+y,p2[2]+z,p3[0]+x,p3[1]+y,p3[2]+z,
            nx,ny,nz,
            uv[0][0],uv[0][1],uv[1][0],uv[1][1],uv[2][0],uv[2][1],uv[3][0],uv[3][1],
            tile,tr*faceShade,tg*faceShade,tb*faceShade,faceGlow,
            1,1,1,1,sky,sky,sky,sky,bl,bl,bl,bl,0,0,0,0,false,
          );
        }
        continue;
      }
      const size=1,lo=(1-size)/2,hi=1-lo,w=FOLIAGE_WEIGHT_TABLE[id];
      builders.cutout.quadFast(
        x+lo,y,z+lo,x+hi,y,z+hi,x+hi,y+1,z+hi,x+lo,y+1,z+lo,-.707,0,.707,0,0,1,0,1,1,0,1,
        tile,tr,tg,tb,b.emissive,1,1,1,1,sky,sky,sky,sky,bl,bl,bl,bl,0,0,w,w,false,
      );
      builders.cutout.quadFast(
        x+hi,y,z+lo,x+lo,y,z+hi,x+lo,y+1,z+hi,x+hi,y+1,z+lo,-.707,0,-.707,0,0,1,0,1,1,0,1,
        tile,tr,tg,tb,b.emissive,1,1,1,1,sky,sky,sky,sky,bl,bl,bl,bl,0,0,w,w,false,
      );
    }
  }
  const opaque=builders.opaque.finish(),cutout=builders.cutout.finish(),blend=builders.blend.finish(),water=builders.water.finish();
  return{opaque,cutout,blend,water,lights:new Float32Array(lights),containers:new Int16Array(containers),skylight:skyLight,blocklight:blockLight,quads:(opaque.indices.length+cutout.indices.length+blend.indices.length+water.indices.length)/6};
}
