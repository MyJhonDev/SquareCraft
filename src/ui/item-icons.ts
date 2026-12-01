import { B,BLOCK_BY_ID,ITEM_BY_ID,TEXTURES,textureURL,iconURL,tileLayer } from '../blocks/registry';
import { blockGeometry } from '../rendering/block-geometry';
import { escapeHTML } from '../utils/math';

const cache=new Map<number,string>();
const byTile=new Map(Object.entries(TEXTURES).map(([key,t])=>[tileLayer(t),key]));
const pixel=(v:number):number=>Math.round((v<=.0031308?v*12.92:1.055*Math.pow(v,1/2.4)-.055)*255);
const n=(v:number):string=>String(Math.round(v*10000)/10000);
/** CSS projects the same textured quads used by block entities. No new image or texture is produced. */
export function itemIconHTML(id:number):string{
  const stored=cache.get(id);if(stored)return stored;
  const item=ITEM_BY_ID.get(id);
  if(id===B.oakDoor){
    const html=`<img class="item-sprite" src="${iconURL(id)}" alt="" draggable="false"/>`;
    cache.set(id,html);return html;
  }
  if(item?.key==='shield'){
    const url=iconURL(id);
    const u0=2/64,uw=12/64,v0=2/64,vh=22/64;
    const posX=`${n(u0/(1-uw)*100)}%`,posY=`${n(v0/(1-vh)*100)}%`,size=`${n(100/uw)}% ${n(100/vh)}%`;
    const html=`<span class="item-sprite" data-shield-uv="1" style="display:inline-block;width:calc(var(--icon-size,28px)*.62);height:var(--icon-size,28px);background-image:url('${url}');background-size:${size};background-position:${posX} ${posY};image-rendering:pixelated"></span>`;
    cache.set(id,html);return html;
  }
  if(item?.armor?.material==='leather'){
    const base=iconURL(id),overlay=textureURL(item.texture).replace(/\.png$/,'_overlay.png');
    const style=`--leather-base:url('${base}')`;
    const html=`<span class="item-sprite leather-armor-icon" style="${escapeHTML(style)}" aria-hidden="true"><img class="leather-armor-overlay" src="${escapeHTML(overlay)}" alt="" draggable="false"/></span>`;
    cache.set(id,html);return html;
  }
  const block=BLOCK_BY_ID.get(id);let html:string;
  if(!block||block.render==='cross')html=`<img class="item-sprite" src="${iconURL(id)}" alt="" draggable="false"/>`;
  else{
    const geometry=blockGeometry(id),pos=geometry.getAttribute('position'),uv=geometry.getAttribute('uv'),normal=geometry.getAttribute('normal'),tiles=geometry.getAttribute('tile'),color=geometry.getAttribute('color'),faces:string[]=[];
    for(let start=0;start<pos.count;start+=4){
      const key=byTile.get(tiles.getX(start));if(!key)throw new Error(`A miniatura não possui textura registrada: ${id}`);
      const texture=TEXTURES[key],points=Array.from({length:4},(_,j)=>({x:pos.getX(start+j),y:pos.getY(start+j),z:pos.getZ(start+j),u:uv.getX(start+j),v:uv.getY(start+j)}));
      const bounds={x:[Math.min(...points.map(p=>p.x)),Math.max(...points.map(p=>p.x))],y:[Math.min(...points.map(p=>p.y)),Math.max(...points.map(p=>p.y))],z:[Math.min(...points.map(p=>p.z)),Math.max(...points.map(p=>p.z))]};
      const nx=normal.getX(start),ny=normal.getY(start),nz=normal.getZ(start),width=nx?bounds.z[1]-bounds.z[0]:bounds.x[1]-bounds.x[0],height=ny?bounds.z[1]-bounds.z[0]:bounds.y[1]-bounds.y[0];
      const u0=Math.min(...points.map(p=>p.u)),u1=Math.max(...points.map(p=>p.u)),v0=Math.min(...points.map(p=>p.v)),v1=Math.max(...points.map(p=>p.v)),uw=u1-u0,vh=v1-v0;
      const rotation=nx?`rotateY(${nx>0?90:-90}deg)`:ny?`rotateX(${ny>0?90:-90}deg)`:`rotateY(${nz>0?0:180}deg)`;
      const cx=(bounds.x[0]+bounds.x[1])/2,cy=-(bounds.y[0]+bounds.y[1])/2,cz=(bounds.z[0]+bounds.z[1])/2,url=texture.frames.length?iconURL(id):textureURL(key);
      const brightness=ny>0?1:nx?.68:.86;
      const position=`${n(uw>=.999?0:u0/(1-uw)*100)}% ${n(vh>=.999?0:(1-v1)/(1-vh)*100)}%`,size=`${n(100/uw)}% ${n(100/vh)}%`;
      const style=`--face-w:${n(width)};--face-h:${n(height)};--face-shade:${brightness};transform:translate3d(calc(var(--cube-unit)*${n(cx)}),calc(var(--cube-unit)*${n(cy)}),calc(var(--cube-unit)*${n(cz)})) ${rotation};background-image:url('${url}');background-size:${size};background-position:${position};mask-image:url('${url}');mask-size:${size};mask-position:${position};background-color:rgb(${pixel(color.getX(start))},${pixel(color.getY(start))},${pixel(color.getZ(start))});`;
      faces.push(`<i class="voxel-icon-face" style="${escapeHTML(style)}"></i>`);
    }
    geometry.dispose();const iconClass=block.key==='bed'?'item-icon-3d bed-item-icon':'item-icon-3d';html=`<span class="${iconClass}" aria-hidden="true"><img class="item-icon-fallback" src="${iconURL(id)}" alt="" draggable="false"><span class="voxel-icon">${faces.join('')}</span></span>`;
  }
  cache.set(id,html);return html;
}
