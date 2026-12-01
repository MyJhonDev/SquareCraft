import { GAMEMODES,MODE_ALIASES,type GameMode } from '../player/gamemode';
import { parseStructureKind,type StructureKind } from '../terrain/structures';
import type { Dimension } from '../world/types';
export interface LocatedStructure {id:string;kind:StructureKind;label:string;x:number;y:number;z:number;distance:number;}
export interface CommandContext {
  seed:string;position:{x:number;y:number;z:number};
  mode:(mode:GameMode)=>void;time:(time:number)=>void;weather:(state:'clear'|'rain')=>void;clear:()=>void;
  dimension?:(dimension:Dimension)=>void;
  teleport?:(position:{x:number;y:number;z:number})=>void;
  locate?:(kind:StructureKind|'any')=>LocatedStructure|null;
}
export interface Command {name:string;aliases?:string[];usage:string;description:string;execute:(args:string[],context:CommandContext)=>string|string[];}
export class CommandRegistry {
  private commands=new Map<string,Command>();
  register(command:Command):void{for(const name of[command.name,...command.aliases??[]]){if(this.commands.has(name))throw new Error(`Comando duplicado: ${name}`);this.commands.set(name,command);}}
  get all():Command[]{return Array.from(new Set(this.commands.values()));}
  execute(line:string,context:CommandContext):string[]{
    const [name,...args]=line.slice(1).trim().split(/\s+/),command=this.commands.get(name.toLowerCase());
    if(!command)return[`Comando desconhecido: /${name}. Use /help.`];
    try{const result=command.execute(args,context);return Array.isArray(result)?result:[result];}catch(e){return[e instanceof Error?e.message:'Não foi possível executar o comando.'];}
  }
}
const usage=(text:string):never=>{throw new Error(`Use ${text}`);};
export function createCommands():CommandRegistry{
  const registry=new CommandRegistry();
  registry.register({name:'dimension',aliases:['dim'],usage:'/dimension overworld|nether',description:'Viajar entre a superfície e o Nether',execute:(args,c)=>{if(args.length!==1||!['overworld','nether'].includes(args[0]))return usage('/dimension overworld|nether');if(!c.dimension)throw new Error('Viagem indisponível neste contexto.');c.dimension(args[0]as Dimension);return'Preparando a travessia…';}});
  registry.register({name:'gamemode',aliases:['gm'],usage:'/gamemode creative|survival|adventure|spectator',description:'Trocar modo de jogo',execute:(args,c)=>{
    const key=args[0]?.toLowerCase(),mode=Object.hasOwn(MODE_ALIASES,key??'')?MODE_ALIASES[key]:undefined;if(!mode||args.length!==1)return usage('/gamemode creative|survival|adventure|spectator');c.mode(mode);return`Modo: ${GAMEMODES[mode].name}.`;
  }});
  registry.register({name:'time',usage:'/time set day|night|noon|midnight',description:'Ajustar o ciclo celeste',execute:(args,c)=>{
    const times:Record<string,number>={day:.28,noon:.5,night:.78,midnight:0};if(args[0]!=='set'||!Object.hasOwn(times,args[1]??'')||args.length!==2)return usage('/time set day|night|noon|midnight');c.time(times[args[1]]);return`Horário ajustado: ${args[1]}.`;
  }});
  registry.register({name:'weather',usage:'/weather clear|rain',description:'Mudar o clima gradualmente',execute:(args,c)=>{if(!['clear','rain'].includes(args[0])||args.length!==1)return usage('/weather clear|rain');c.weather(args[0] as 'clear'|'rain');return args[0]==='rain'?'A chuva está chegando.':'O céu está abrindo.';}});
  registry.register({name:'seed',usage:'/seed',description:'Consultar a seed',execute:(_,c)=>`Seed: ${c.seed}`});
  registry.register({name:'position',aliases:['pos'],usage:'/position',description:'Consultar coordenadas',execute:(_,c)=>`XYZ: ${c.position.x.toFixed(2)} / ${c.position.y.toFixed(2)} / ${c.position.z.toFixed(2)}`});
  registry.register({name:'tp',aliases:['teleport'],usage:'/tp <x> <y> <z>',description:'Teleportar para coordenadas do mundo atual',execute:(args,c)=>{
    if(args.length!==3)return usage('/tp <x> <y> <z>');const values=args.map(Number);
    if(values.some(value=>!Number.isFinite(value)))return usage('/tp <x> <y> <z>');
    const[x,y,z]=values;if(Math.abs(x)>1_000_000||Math.abs(z)>1_000_000||y<1||y>108)throw new Error('Coordenadas fora dos limites do mundo.');
    if(!c.teleport)throw new Error('Teleporte indisponível neste contexto.');c.teleport({x,y,z});return`Teleportando para XYZ: ${x} / ${y} / ${z}…`;
  }});
  registry.register({name:'locate',aliases:['localizar'],usage:'/locate structure vila|torre|poço|cabana|ruína|qualquer',description:'Localizar a estrutura gerada mais próxima',execute:(args,c)=>{
    const offset=['structure','estrutura'].includes(args[0]?.toLowerCase()??'')?1:0;if(args.length!==offset+1)return usage('/locate structure vila|torre|poço|cabana|ruína|qualquer');
    const kind=parseStructureKind(args[offset]);if(!kind)return usage('/locate structure vila|torre|poço|cabana|ruína|qualquer');if(!c.locate)throw new Error('Localização indisponível neste contexto.');
    const found=c.locate(kind);if(!found)return'Nenhuma estrutura desse tipo foi encontrada num raio de 8.192 blocos.';
    return`${found.label} mais próxima — XYZ: ${found.x} / ${found.y} / ${found.z} · ${Math.round(found.distance)} blocos · ID: ${found.id}`;
  }});
  registry.register({name:'clear',usage:'/clear',description:'Limpar o histórico do chat',execute:(_,c)=>{c.clear();return'Chat limpo.';}});
  registry.register({name:'help',aliases:['?'],usage:'/help',description:'Listar os comandos',execute:()=>registry.all.map(cmd=>`${cmd.usage} — ${cmd.description}`)});
  return registry;
}
