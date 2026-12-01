export const PLAYER_SKIN_SIZE=64;
export const MAX_PLAYER_SKIN_BYTES=1024*1024;
const PNG_SIGNATURE=[137,80,78,71,13,10,26,10] as const;
const OVERLAY_REGIONS=[
  [32,0,0,0,32,16], // hat -> head
  [16,32,16,16,24,16], // jacket -> body
  [40,32,40,16,16,16], // right sleeve -> right arm
  [0,32,0,16,16,16], // right pants -> right leg
  [48,48,32,48,16,16], // left sleeve -> left arm
  [0,48,16,48,16,16], // left pants -> left leg
] as const;

/** Composite Minecraft's transparent outer-layer UV islands over the supplied six-part Steve mesh. */
export function compositePlayerSkinLayers(source:Uint8ClampedArray):Uint8ClampedArray{
  const expected=PLAYER_SKIN_SIZE*PLAYER_SKIN_SIZE*4;if(source.length!==expected)throw new Error('A skin precisa ser normalizada para 64 × 64 RGBA.');
  const output=source.slice(),width=PLAYER_SKIN_SIZE;
  for(const[sx,sy,dx,dy,regionWidth,regionHeight]of OVERLAY_REGIONS)for(let y=0;y<regionHeight;y++)for(let x=0;x<regionWidth;x++){
    const sourceIndex=((sy+y)*width+sx+x)*4,destIndex=((dy+y)*width+dx+x)*4,alpha=source[sourceIndex+3]/255;
    if(alpha===0)continue;
    const inverse=1-alpha;
    output[destIndex]=Math.round(source[sourceIndex]*alpha+source[destIndex]*inverse);
    output[destIndex+1]=Math.round(source[sourceIndex+1]*alpha+source[destIndex+1]*inverse);
    output[destIndex+2]=Math.round(source[sourceIndex+2]*alpha+source[destIndex+2]*inverse);
    output[destIndex+3]=Math.round((alpha+source[destIndex+3]/255*inverse)*255);
  }
  return output;
}

/** Validate a classic/wide Minecraft skin before the browser decodes its pixels. */
export async function validatePlayerSkinPNG(file:Blob):Promise<void>{
  if(file.size===0||file.size>MAX_PLAYER_SKIN_BYTES)throw new Error('A skin PNG deve ter até 1 MB.');
  const header=new Uint8Array(await file.slice(0,24).arrayBuffer());
  if(header.length!==24||!PNG_SIGNATURE.every((value,index)=>header[index]===value)||String.fromCharCode(...header.slice(12,16))!=='IHDR')throw new Error('O arquivo selecionado não é um PNG válido.');
  const view=new DataView(header.buffer,header.byteOffset,header.byteLength),width=view.getUint32(16),height=view.getUint32(20);
  if(width!==PLAYER_SKIN_SIZE||height!==PLAYER_SKIN_SIZE)throw new Error('Use uma skin PNG clássica do Steve com exatamente 64 × 64 pixels.');
}

/** Decode and composite a user skin so both base pixels and transparent overlay layers appear on Steve. */
export async function loadPlayerSkinImage(file:Blob):Promise<HTMLCanvasElement>{
  await validatePlayerSkinPNG(file);
  if(typeof Image==='undefined'||typeof URL.createObjectURL!=='function')throw new Error('Este navegador não oferece suporte à leitura local de skins.');
  const url=URL.createObjectURL(file),image=new Image();image.decoding='async';
  try{
    image.src=url;await image.decode();
    if(image.naturalWidth!==PLAYER_SKIN_SIZE||image.naturalHeight!==PLAYER_SKIN_SIZE)throw new Error('A skin precisa ter 64 × 64 pixels.');
    const canvas=document.createElement('canvas');canvas.width=canvas.height=PLAYER_SKIN_SIZE;
    const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)throw new Error('Não foi possível preparar a skin.');
    context.clearRect(0,0,PLAYER_SKIN_SIZE,PLAYER_SKIN_SIZE);context.drawImage(image,0,0);
    const rgba=compositePlayerSkinLayers(context.getImageData(0,0,PLAYER_SKIN_SIZE,PLAYER_SKIN_SIZE).data);
    const output=context.createImageData(PLAYER_SKIN_SIZE,PLAYER_SKIN_SIZE);output.data.set(rgba);context.putImageData(output,0,0);
    return canvas;
  }catch(error){
    if(error instanceof Error&&error.message.includes('64 × 64'))throw error;
    if(error instanceof Error&&error.message.includes('preparar a skin'))throw error;
    throw new Error('Não foi possível decodificar essa skin PNG.');
  }finally{URL.revokeObjectURL(url);}
}
