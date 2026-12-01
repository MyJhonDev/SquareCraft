const overrides=new Map<string,string>();

/** Temporary URL used by UI previews and hotbar icons for a user-imported PNG. */
export function setTextureOverrideURL(key:string,blob:Blob):void{
  const previous=overrides.get(key);if(previous)URL.revokeObjectURL(previous);
  overrides.set(key,URL.createObjectURL(blob));
}
export function clearTextureOverrideURL(key:string):void{
  const previous=overrides.get(key);if(previous)URL.revokeObjectURL(previous);
  overrides.delete(key);
}
export function textureOverrideURL(key:string):string|undefined{return overrides.get(key);}
