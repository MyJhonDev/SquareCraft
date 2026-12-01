import crypto from'node:crypto';
import{mkdir,readFile,rename,readdir,stat,unlink,writeFile,copyFile}from'node:fs/promises';
import path from'node:path';

const token=(bytes=18)=>crypto.randomBytes(bytes).toString('base64url');
export const defaultConfig=()=>({
  name:'Mundo de Fronteira',host:'0.0.0.0',port:8787,maxPlayers:8,seed:`fronteira-${Date.now().toString(36)}`,gamemode:'survival',generationVersion:6,
  inviteCode:token(5).slice(0,8).toUpperCase(),adminToken:token(24),whitelist:false,allowedPlayers:[],bannedPlayers:[],firstPlayerOperator:true,
  publicGameUrl:'https://seu-jogo.netlify.app',publicSocketUrl:'',backupMinutes:15,maxBackups:12,messageOfTheDay:'Explore, construa e cuide deste mundo em conjunto.'
});
const defaultWorld=config=>({version:1,name:config.name,seed:config.seed,mode:config.gamemode,generationVersion:config.generationVersion,time:.36,weather:{raining:false,remaining:1200,intensity:0,event:0},edits:[],containers:[],mobsByDimension:{overworld:[],nether:[]},defeatedByDimension:{overworld:[],nether:[]},players:{},updatedAt:Date.now()});
async function json(file,fallback){try{return JSON.parse(await readFile(file,'utf8'));}catch{return fallback;}}
export class ServerStorage{
  constructor(root,configPath){this.root=path.resolve(root);this.configPath=path.resolve(configPath);this.worldPath=path.join(this.root,'world.json');this.backupDir=path.join(this.root,'backups');}
  async load(){
    await mkdir(this.root,{recursive:true});await mkdir(this.backupDir,{recursive:true});
    let config=await json(this.configPath,null);if(!config){config=defaultConfig();await this.atomic(this.configPath,config);}
    config={...defaultConfig(),...config};let world=await json(this.worldPath,null);if(!world)world=defaultWorld(config);
    world={...defaultWorld(config),...world,players:world.players??{},edits:Array.isArray(world.edits)?world.edits:[],containers:Array.isArray(world.containers)?world.containers:[],mobsByDimension:world.mobsByDimension??{overworld:Array.isArray(world.mobs)?world.mobs:[],nether:[]},defeatedByDimension:world.defeatedByDimension??{overworld:Array.isArray(world.defeatedMobs)?world.defeatedMobs:[],nether:[]}};delete world.mobs;delete world.defeatedMobs;return{config,world};
  }
  async atomic(file,value){await mkdir(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.tmp`;await writeFile(temp,JSON.stringify(value,null,2));await rename(temp,file);}
  async save(world){world.updatedAt=Date.now();await this.atomic(this.worldPath,world);}
  async backup(world,max=12){
    await this.save(world);const name=`world-${new Date().toISOString().replace(/[:.]/g,'-')}.json`;await copyFile(this.worldPath,path.join(this.backupDir,name));
    const files=(await readdir(this.backupDir)).filter(file=>file.endsWith('.json'));const dated=await Promise.all(files.map(async file=>({file,time:(await stat(path.join(this.backupDir,file))).mtimeMs})));dated.sort((a,b)=>b.time-a.time);
    await Promise.all(dated.slice(Math.max(1,max)).map(entry=>unlink(path.join(this.backupDir,entry.file))));return name;
  }
}

