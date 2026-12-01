import catalog from '../content/hud.json';
import { clamp } from '../utils/math';

export type HUDAsset=keyof typeof catalog.assets;
export type ArmorHUDAsset=keyof typeof catalog.armorAssets;
export const HUD_ASSETS=catalog.assets;
export const ARMOR_HUD_ASSETS=catalog.armorAssets;
export const hudAssetURL=(key:HUDAsset):string=>`${import.meta.env?.BASE_URL??'/'}assets/original/${HUD_ASSETS[key].path}`;
export const armorHudAssetURL=(key:ArmorHUDAsset):string=>`${import.meta.env?.BASE_URL??'/'}assets/original/${ARMOR_HUD_ASSETS[key].path}`;
export function applyHUDTheme(root:HTMLElement):void{
  for(const key of Object.keys(HUD_ASSETS)as HUDAsset[])root.style.setProperty(`--hud-${key}`,`url("${hudAssetURL(key)}")`);
  for(const key of Object.keys(ARMOR_HUD_ASSETS)as ArmorHUDAsset[])root.style.setProperty(`--hud-${key}`,`url("${armorHudAssetURL(key)}")`);
}
export async function loadHUDAssets():Promise<void>{
  await Promise.all((Object.keys(HUD_ASSETS)as HUDAsset[]).map(key=>new Promise<void>((resolve,reject)=>{
    const image=new Image(),expected=HUD_ASSETS[key];image.onload=()=>image.naturalWidth===expected.width&&image.naturalHeight===expected.height?resolve():reject(new Error(`Dimensões do asset de HUD diferem do pacote: ${key}`));image.onerror=()=>reject(new Error(`O asset original da HUD não carregou: ${expected.path}`));image.src=hudAssetURL(key);
  })));
}
export function meterCells(value:number):('full'|'half'|'empty')[]{const points=Math.ceil(clamp(Number.isFinite(value)?value:0,0,20));return Array.from({length:10},(_,i)=>points-i*2>=2?'full':points-i*2===1?'half':'empty');}
export function meterHTML(kind:'health'|'hunger'|'breath',value:number):string{
  const prefix=kind==='health'?'heart':kind==='hunger'?'food':'air',label=kind==='health'?'Vida':kind==='hunger'?'Fome':'Fôlego';
  return`<div class="hud-meter hud-${kind}" data-hud-meter="${kind}" role="img" aria-label="${label}: ${Math.ceil(value)} de 20">${meterCells(value).map(state=>`<span class="vital-icon" style="background-image:var(--hud-${prefix}Empty)"><img src="${hudAssetURL(`${prefix}${state==='half'?'Half':'Full'}`as HUDAsset)}" ${state==='empty'?'hidden':''} alt="" draggable="false"/></span>`).join('')}</div>`;
}
export function updateMeter(root:HTMLElement,kind:'health'|'hunger'|'breath',value:number):void{
  const meter=root.querySelector<HTMLElement>(`[data-hud-meter="${kind}"]`);if(!meter)return;
  const prefix=kind==='health'?'heart':kind==='hunger'?'food':'air',label=kind==='health'?'Vida':kind==='hunger'?'Fome':'Fôlego';meter.setAttribute('aria-label',`${label}: ${Math.ceil(value)} de 20`);
  meterCells(value).forEach((state,i)=>{const image=meter.children[i]?.querySelector('img');if(!image)return;image.hidden=state==='empty';if(state!=='empty'){const url=hudAssetURL(`${prefix}${state==='half'?'Half':'Full'}`as HUDAsset);if(image.getAttribute('src')!==url)image.src=url;}});
}
export function armorMeterHTML(value:number):string{
  return`<div class="hud-meter hud-armor" data-hud-meter="armor" ${value<=0?'hidden':''} role="img" aria-label="Armadura: ${Math.ceil(value)} de 20">${meterCells(value).map(state=>`<span class="vital-icon" style="background-image:url('${armorHudAssetURL('armorEmpty')}')"><img src="${armorHudAssetURL(state==='half'?'armorHalf':'armorFull')}" ${state==='empty'?'hidden':''} alt="" draggable="false"/></span>`).join('')}</div>`;
}
export function updateArmorMeter(root:HTMLElement,value:number):void{
  const meter=root.querySelector<HTMLElement>('[data-hud-meter="armor"]');if(!meter)return;
  meter.hidden=value<=0;
  meter.setAttribute('aria-label',`Armadura: ${Math.ceil(value)} de 20`);
  meterCells(value).forEach((state,i)=>{const image=meter.children[i]?.querySelector('img');if(!image)return;image.hidden=state==='empty';if(state!=='empty'){const url=armorHudAssetURL(state==='half'?'armorHalf':'armorFull');if(image.getAttribute('src')!==url)image.src=url;}});
}
