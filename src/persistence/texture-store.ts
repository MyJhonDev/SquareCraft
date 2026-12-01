export interface TextureOverrideRecord{key:string;blob:Blob;updatedAt:number}

/** Custom texture blobs live in their own IndexedDB database, outside world saves and settings. */
export class TextureOverrideStore{
  private db?:Promise<IDBDatabase>;
  private database():Promise<IDBDatabase>{
    if(this.db)return this.db;
    this.db=new Promise((resolve,reject)=>{
      if(typeof indexedDB==='undefined'){reject(new Error('O armazenamento local de texturas não está disponível.'));return;}
      const request=indexedDB.open('fronteira-texturas',1);
      request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('overrides'))request.result.createObjectStore('overrides',{keyPath:'key'});};
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(new Error('Não foi possível abrir o armazenamento local de texturas.'));
      request.onblocked=()=>reject(new Error('Feche outra aba do jogo para liberar o armazenamento de texturas.'));
    });
    return this.db;
  }
  async list():Promise<TextureOverrideRecord[]>{
    const db=await this.database();return new Promise((resolve,reject)=>{
      const request=db.transaction('overrides','readonly').objectStore('overrides').getAll();
      request.onsuccess=()=>resolve(request.result as TextureOverrideRecord[]);request.onerror=()=>reject(request.error??new Error('Falha ao ler texturas personalizadas.'));
    });
  }
  async put(key:string,blob:Blob):Promise<void>{
    const db=await this.database();return new Promise((resolve,reject)=>{
      const transaction=db.transaction('overrides','readwrite');transaction.objectStore('overrides').put({key,blob,updatedAt:Date.now()} satisfies TextureOverrideRecord);
      transaction.oncomplete=()=>resolve();transaction.onerror=()=>reject(new Error('Não foi possível salvar o PNG. Verifique o espaço disponível.'));
      transaction.onabort=()=>reject(new Error('O salvamento da textura foi interrompido.'));
    });
  }
  async delete(key:string):Promise<void>{
    const db=await this.database();return new Promise((resolve,reject)=>{
      const transaction=db.transaction('overrides','readwrite');transaction.objectStore('overrides').delete(key);
      transaction.oncomplete=()=>resolve();transaction.onerror=()=>reject(new Error('Não foi possível restaurar a textura.'));
      transaction.onabort=()=>reject(new Error('A restauração da textura foi interrompida.'));
    });
  }
}
