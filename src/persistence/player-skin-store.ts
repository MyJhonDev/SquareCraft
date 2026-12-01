export interface PlayerSkinRecord{id:'active';blob:Blob;updatedAt:number}

/** Keep the local Steve skin outside world saves and block texture overrides. */
export class PlayerSkinStore{
  private db?:Promise<IDBDatabase>;
  private database():Promise<IDBDatabase>{
    if(this.db)return this.db;
    this.db=new Promise((resolve,reject)=>{
      if(typeof indexedDB==='undefined'){reject(new Error('O armazenamento local de skins não está disponível.'));return;}
      const request=indexedDB.open('fronteira-player-skin',1);
      request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('skins'))request.result.createObjectStore('skins',{keyPath:'id'});};
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(new Error('Não foi possível abrir o armazenamento local de skins.'));
      request.onblocked=()=>reject(new Error('Feche outra aba do jogo para liberar o armazenamento de skins.'));
    });
    return this.db;
  }
  async get():Promise<Blob|null>{
    const db=await this.database();return new Promise((resolve,reject)=>{
      const request=db.transaction('skins','readonly').objectStore('skins').get('active');
      request.onsuccess=()=>resolve((request.result as PlayerSkinRecord|undefined)?.blob??null);
      request.onerror=()=>reject(request.error??new Error('Falha ao ler a skin salva.'));
    });
  }
  async put(blob:Blob):Promise<void>{
    const db=await this.database();return new Promise((resolve,reject)=>{
      const transaction=db.transaction('skins','readwrite');transaction.objectStore('skins').put({id:'active',blob,updatedAt:Date.now()} satisfies PlayerSkinRecord);
      transaction.oncomplete=()=>resolve();transaction.onerror=()=>reject(new Error('Não foi possível salvar a skin. Verifique o espaço disponível.'));
      transaction.onabort=()=>reject(new Error('O salvamento da skin foi interrompido.'));
    });
  }
  async delete():Promise<void>{
    const db=await this.database();return new Promise((resolve,reject)=>{
      const transaction=db.transaction('skins','readwrite');transaction.objectStore('skins').delete('active');
      transaction.oncomplete=()=>resolve();transaction.onerror=()=>reject(new Error('Não foi possível restaurar a skin original.'));
      transaction.onabort=()=>reject(new Error('A restauração da skin foi interrompida.'));
    });
  }
}
