export const IMPORTED_TEXTURE_SIZE=16;
export const MAX_IMPORTED_TEXTURE_BYTES=1024*1024;

/** Decode a square, user-provided PNG as nearest-neighbor 16x16 RGBA voxel pixels. */
export async function decodeTexturePNG(file:Blob):Promise<Uint8Array>{
  if(file.size===0||file.size>MAX_IMPORTED_TEXTURE_BYTES)throw new Error('O PNG deve ter até 1 MB.');
  const header=new Uint8Array(await file.slice(0,24).arrayBuffer());
  if(header.length!==24||![137,80,78,71,13,10,26,10].every((value,index)=>header[index]===value)||String.fromCharCode(...header.slice(12,16))!=='IHDR')throw new Error('O arquivo selecionado não é um PNG válido.');
  const dimensions=new DataView(header.buffer,header.byteOffset,header.byteLength),width=dimensions.getUint32(16),height=dimensions.getUint32(20);
  if(width!==height||width<8||width>512)throw new Error('Use uma textura PNG quadrada entre 8×8 e 512×512 pixels.');
  if(typeof createImageBitmap!=='function')throw new Error('Este navegador não oferece suporte à leitura local de PNG.');
  let image:ImageBitmap;
  try{image=await createImageBitmap(file);}catch{throw new Error('Não foi possível decodificar esse PNG.');}
  try{
    if(image.width!==image.height||image.width<8||image.width>512)throw new Error('Use uma textura PNG quadrada entre 8×8 e 512×512 pixels.');
    const canvas=document.createElement('canvas');canvas.width=IMPORTED_TEXTURE_SIZE;canvas.height=IMPORTED_TEXTURE_SIZE;
    const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)throw new Error('Não foi possível preparar a textura.');
    context.imageSmoothingEnabled=false;context.clearRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
    return new Uint8Array(context.getImageData(0,0,canvas.width,canvas.height).data);
  }finally{image.close();}
}
