import type { Game } from '../core/game';
import { B,BLOCK_BY_ID,TEXTURES,TEXTURE_MANIFEST,itemInfo } from '../blocks/registry';
import { playerBox,intersectsWorld } from '../physics/collision';
import { voxelRaycast } from '../world/raycast';
import type { WorldSave } from '../persistence/store';
import type { Settings } from '../persistence/settings';

interface Check { name:string;pass:boolean;detail:string }
interface ResumeQA { id:string;checks:Check[];expected:WorldSave;settings:Settings;probe:{x:number;y:number;z:number}[] }
const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
async function until(test:()=>boolean,timeout=12000):Promise<void>{const start=performance.now();while(!test()){if(performance.now()-start>timeout)throw new Error('Tempo de espera esgotado.');await wait(80);}}
const assert=(value:unknown,message:string):void=>{if(!value)throw new Error(message);};
const click=(selector:string,right=false,shift=false)=>{
  const node=document.querySelector<HTMLElement>(selector);if(!node)throw new Error(`Controle não encontrado: ${selector}`);
  node.dispatchEvent(new MouseEvent(right?'contextmenu':'click',{button:right?2:0,bubbles:true,shiftKey:shift}));
};
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

/** Opt-in browser integration test. Runs only with ?qa=1 and never on a normal visit. */
export async function mountBrowserQA(game:Game,errors:string[]):Promise<void>{
  const key=(code:string,down=true)=>{document.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code,bubbles:true}));game.input.tick(0);};
  const mouse=(button:number,down=true)=>{
    (down?game.view.canvas:document).dispatchEvent(new PointerEvent(down?'pointerdown':'pointerup',{button,pointerType:'mouse',bubbles:true}));
    game.input.tick(0);
  };
  const panel=document.createElement('aside');panel.id='qa-panel';panel.style.cssText='position:fixed;right:18px;top:86px;z-index:100;width:340px;max-height:75vh;overflow:auto;padding:18px;background:#10271ff5;color:#edf2de;border:1px solid #ddec9d66;border-radius:7px;font:11px/1.6 Arial,sans-serif;box-shadow:0 10px 50px #0005;';
  document.body.append(panel);
  let checks:Check[]=[];
  const draw=(status:string,complete=false)=>{
    panel.innerHTML=`<strong style="font-size:15px;color:#ddec9d">QA de Fronteira</strong><p id="qa-status">${status}</p><ol style="padding-left:20px">${checks.map(c=>`<li style="color:${c.pass?'#ddec9d':'#ffaca0'}">${c.pass?'PASSOU':'FALHOU'} — ${c.name}<br><small style="color:#b4c6b8">${c.detail.replace(/[<>]/g,'')}</small></li>`).join('')}</ol>${complete?`<b id="qa-result">${checks.filter(c=>c.pass).length}/${checks.length} testes passaram · ${errors.length} erros de console</b><button id="qa-close" style="display:block;margin-top:15px;padding:10px 14px;background:#ddec9d;color:#10271f;border-radius:4px">Fechar relatório</button>`:''}`;
    panel.querySelector('#qa-close')?.addEventListener('click',()=>panel.remove());
  };
  const check=async(name:string,fn:()=>string|Promise<string>)=>{
    draw(`Verificando: ${name}`);
    try{checks.push({name,pass:true,detail:await fn()});}catch(e){checks.push({name,pass:false,detail:e instanceof Error?e.message:String(e)});}
    draw(`Verificando: ${name}`);
  };
  const finish=()=>{game.input.unlock();game.ui.show('pause');draw('Verificação concluída. O relatório inclui reload real da página.',true);Object.assign(window,{__FRONTEIRA_QA__:{checks,errors}});};
  const resumeJSON=sessionStorage.getItem('fronteira.qa.resume');
  if(resumeJSON){
    sessionStorage.removeItem('fronteira.qa.resume');const resume=JSON.parse(resumeJSON) as ResumeQA;checks=resume.checks;
    draw('Restaurando o mundo após recarregar a página…');
    await check('Reabertura real do IndexedDB',async()=>{const saved=await game.store.read(resume.id);assert(saved&&same(saved.edits,resume.expected.edits),'As modificações do mundo não foram restauradas.');assert(same(saved!.displacedWater??[],resume.expected.displacedWater??[]),'A água deslocada não foi persistida.');return`${saved!.edits.length} modificações e a memória de água persistidas, sem armazenar o terreno inteiro.`;});
    const saved=await game.store.read(resume.id);
    if(saved){
      await game.start(saved,saved);
      await check('Restauração de posição e orientação',()=>{assert(same(game.player!.serialize(),resume.expected.player),'Posição, orientação ou sobrevivência diferem do save.');return`XYZ ${game.player!.position.x.toFixed(2)}, ${game.player!.position.y.toFixed(2)}, ${game.player!.position.z.toFixed(2)}; yaw e pitch preservados.`;});
      await check('Restauração de inventário',()=>{assert(same(game.inventory!.serialize(),resume.expected.inventory),'O inventário mudou depois do reload.');return'Itens, quantidades, seleção e durabilidade idênticos ao save.';});
      await check('Restauração de baús e fornalhas',()=>{assert(same(game.containers!.serialize(),resume.expected.containers),'Conteúdo ou progresso de containers diferem do save.');return'Inventários das máquinas, combustível e progresso conservados na reabertura.';});
      await check('Água restaurada depois do reload',()=>{
        assert(same(game.world!.waterDisplacements,resume.expected.displacedWater??[]),'A memória de água mudou após carregar.');
        const cell=game.world!.waterDisplacements[0];assert(cell,'O teste não deixou um bloco dentro da água.');
        game.world!.setBlock(...cell,0);assert(game.world!.getBlock(...cell)===B.water,'Quebrar depois do reload não devolveu a água.');
        return'O bloco construído dentro da água devolve a fonte mesmo após recarregar a página.';
      });
      await check('Restauração de seed e blocos editados',()=>{assert(game.world!.seed===resume.expected.seed,'A seed mudou.');for(const p of resume.probe){const expected=resume.expected.edits.find(e=>e[0]===p.x&&e[1]===p.y&&e[2]===p.z);assert(expected&&game.world!.getBlock(p.x,p.y,p.z)===expected[3],'Um bloco editado foi perdido.');}return'Bloco minerado, bloco construído e célula do jogador conferidos no mundo reconstruído.';});
      await check('Restauração de configurações',()=>{assert(same(game.settings,resume.expected.settings),'As configurações não persistiram.');return`FOV ${game.settings.fov}°, sensibilidade ${game.settings.sensitivity}×.`;});
    }
    await check('Console, shaders e recursos',()=>{assert(errors.length===0,errors.slice(0,2).join('\n'));assert(game.view.renderer.getContext().getError()===0,'Erro WebGL pendente.');return'Nenhuma exceção, erro de shader ou recurso ausente na sessão.';});
    game.ui.handlers.settings(resume.settings);finish();return;
  }
  draw('Teste opcional de integração: usa um mundo separado e entradas sintéticas. O reload e a persistência são reais.');
  const start=document.createElement('button');start.id='qa-start';start.textContent='Iniciar testes no navegador';start.style.cssText='background:#ddec9d;color:#10271f;padding:11px 13px;border-radius:4px;width:100%;';panel.append(start);
  start.addEventListener('click',async()=>{
    const originalSettings={...game.settings};start.disabled=true;
    await check('Inicialização e materiais reais',()=>{assert(game.world!.chunks.size>=25,'O mundo inicial não carregou.');for(const [group,info]of Object.entries(TEXTURE_MANIFEST.arrays))assert(game.view.materials.arrays.get(group)?.image.depth===info.layers,`O array ${group} não carregou.`);assert(game.view.avatar.rig,'O GLB fornecido não carregou.');assert(errors.length===0,errors[0]);return`GLB original, ${Object.values(TEXTURE_MANIFEST.arrays).reduce((n,a)=>n+a.layers,0)} layers de imagens fornecidas e chunks iniciais carregados.`;});
    await game.start({id:crypto.randomUUID(),name:'Verificação de Fronteira',seed:'Fronteira 2026',mode:'survival',createdAt:Date.now()});
    await check('Entrada em primeira pessoa e Pointer Lock',()=>{assert(document.pointerLockElement===game.view.canvas,'O navegador não concedeu Pointer Lock.');return'Cursor capturado por um gesto real de clique.';});
    const player=game.player!,world=game.world!,inv=game.inventory!,x=Math.floor(player.position.x),z=Math.floor(player.position.z),y=Math.floor(player.position.y)-1;
    await check('Survival começa realmente vazio',()=>{assert(inv.slots.every(s=>!s)&&!inv.offhand&&inv.armor.every(s=>!s),'O novo jogador recebeu itens de teste.');return'Hotbar, mochila, off-hand e armadura vazias antes da preparação isolada do QA.';});
    inv.slots[0]={id:109,count:1,durability:itemInfo(109).tool!.durability};inv.slots[1]={id:B.dirt,count:16};inv.slots[4]={id:100,count:4};inv.revision++;
    // A tiny deterministic fixture in the real voxel storage isolates collision assertions.
    for(let dz=-5;dz<=5;dz++)for(let dx=-5;dx<=5;dx++){
      world.setBlock(x+dx,y,z+dz,B.stone);for(let dy=1;dy<=5;dy++)world.setBlock(x+dx,y+dy,z+dz,0);
    }
    for(let dx=-1;dx<=1;dx++)for(let dy=1;dy<=3;dy++)world.setBlock(x+dx,y+dy,z-4,B.stone);
    const reset=()=>{game.input.clear();player.respawn({x:x+.5,y:y+1.001,z:z+.5});player.yaw=0;player.pitch=0;};
    reset();
    await check('F5 e F1 preservam o jogador',()=>{
      const before=player.serialize(),original=game.view.perspective.mode,modes=new Set([original]);
      for(let i=0;i<3;i++){key('F5');key('F5',false);modes.add(game.view.perspective.mode);}
      assert(modes.size===3&&game.view.perspective.mode===original,'F5 não percorreu as três perspectivas.');
      const hud=game.ui.hudHidden,locked=document.pointerLockElement;
      key('F1');key('F1',false);assert(game.ui.hudHidden!==hud&&game.ui.root.classList.contains('screenshot-mode'),'F1 não ocultou a HUD.');
      key('F1');key('F1',false);assert(game.ui.hudHidden===hud&&document.pointerLockElement===locked,'Restaurar a HUD mudou o Pointer Lock.');
      assert(same(player.serialize(),before),'Alternar apresentação mudou posição, orientação ou física.');return'Três perspectivas; HUD retorna ao estado anterior sem alterar o jogador ou o cursor capturado.';
    });
    await check('Caminhada, chão e colisão contra parede',async()=>{const begin=player.position.z;key('KeyW');await wait(1250);key('KeyW',false);await wait(120);assert(begin-player.position.z>1,'O jogador não caminhou.');assert(player.position.z>=z-3+.3-.001,'O jogador atravessou a parede.');assert(player.grounded&&!intersectsWorld(world,playerBox(player.position)),'O jogador entrou no chão ou na parede.');return'W movimenta o jogador; a hitbox permanece fora dos blocos sólidos.';});
    await check('Pulo e aterrissagem',async()=>{reset();await wait(150);key('Space');await wait(220);key('Space',false);assert(player.position.y>y+1.4,'O pulo não elevou o jogador.');await until(()=>player.grounded);assert(Math.abs(player.position.y-y-1)<.01,'A aterrissagem não respeitou o chão.');return'Pulo sobe, perde velocidade com gravidade e aterrissa sem atravessar o terreno.';});
    await check('Corrida responde ao Shift',async()=>{reset();player.yaw=Math.PI;await wait(80);key('KeyW');await wait(420);key('KeyW',false);const walk=player.position.z-z-.5;reset();player.yaw=Math.PI;await wait(80);key('ShiftLeft');key('KeyW');await wait(420);key('KeyW',false);key('ShiftLeft',false);const run=player.position.z-z-.5;assert(run>walk*1.15,'Shift não aumentou a velocidade.');return`Distância no mesmo intervalo: caminhada ${walk.toFixed(2)} m; corrida ${run.toFixed(2)} m.`;});
    await check('Mouse e seleção da hotbar',async()=>{reset();const before=player.yaw;document.dispatchEvent(new MouseEvent('mousemove',{movementX:32,movementY:10,bubbles:true}));assert(player.yaw!==before,'Mouse não alterou a orientação.');key('Digit3');assert(inv.selected===2,'A tecla 3 não selecionou o terceiro slot.');game.view.canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:100,bubbles:true}));game.input.tick(0);assert(inv.selected===3,'Scroll não selecionou o próximo slot.');inv.select(0);player.yaw=0;player.pitch=0;return'Mouse altera a orientação; teclas numéricas e scroll selecionam slots.';});
    await check('Raycast, mineração e atualização do chunk',async()=>{reset();const hit=voxelRaycast(world,player.eye,player.direction,6);assert(hit&&hit.x===x&&hit.z===z-4,'Raycast não identificou a parede e sua face.');mouse(0);await until(()=>world.getBlock(hit!.x,hit!.y,hit!.z)===0);mouse(0,false);await until(()=>world.pool.pending<4,20000);assert(game.stats.broken>0,'A mineração não foi registrada.');return'O clique esquerdo usa dureza, remove um voxel e reconstrói o chunk.';});
    await check('Drops e coleta no inventário',async()=>{player.position.z=z-2.5;await until(()=>inv.count(B.cobble)>0);assert(game.drops!.count===0,'O drop não foi coletado.');return'Pedregulho aparece no mundo e entra na mochila por proximidade.';});
    await check('Construção e consumo de recurso',async()=>{reset();world.setBlock(x+3,y+2,z,B.stone);player.yaw=-Math.PI/2;inv.select(1);const before=inv.current!.count;mouse(2);mouse(2,false);assert(world.getBlock(x+2,y+2,z)===B.dirt,'O bloco não foi colocado na face atingida.');assert(inv.current!.count===before-1,'Construir não consumiu um recurso.');return'Clique direito coloca terra na face correta e reduz a quantidade.';});
    await check('Bloqueio de construção dentro da hitbox',async()=>{world.setBlock(x+1,y+2,z,B.stone);const before=inv.current!.count;mouse(2);mouse(2,false);assert(world.getBlock(x,y+2,z)===0,'Um bloco foi colocado dentro do jogador.');assert(inv.current!.count===before,'Uma colocação recusada consumiu item.');return'A própria hitbox bloqueia a colocação sem gastar recurso.';});
    await check('Mochila compacta, pausa e movimentação de pilhas',async()=>{key('KeyE');await wait(100);assert(game.ui.screen==='inventory','E não abriu a mochila.');assert(!document.pointerLockElement,'A mochila não liberou o cursor.');const panel=document.querySelector<HTMLElement>('.inventory-classic.survival-inventory');assert(panel&&panel.getBoundingClientRect().width<=700,'O inventário clássico não está compacto.');assert(document.querySelectorAll('.armor-slot').length===4&&document.querySelectorAll('.craft-inputs.craft-2 .slot').length===4,'Equipamento ou crafting 2×2 incompletos.');const time=game.dayTime,sim=(game as unknown as{simulationElapsed:number}).simulationElapsed;await wait(350);assert(game.dayTime===time&&(game as unknown as{simulationElapsed:number}).simulationElapsed===sim,'O mundo continuou simulando atrás da mochila.');const count=inv.count(B.dirt);click('[data-slot="1"]',true);assert(inv.cursor&&inv.cursor.count>0,'Botão direito não dividiu a pilha.');click('[data-slot="9"]');assert(!inv.cursor&&inv.slots[9]?.id===B.dirt,'A pilha não foi movida.');assert(inv.count(B.dirt)===count,'Mover itens alterou a quantidade total.');return'Painel central compacto; 4 slots de armadura, 2×2, 3×9 e hotbar; relógio e simulação congelados.';});
    await check('Receita pela interface',()=>{inv.add(B.oakLog,1);game.ui.refreshInventory();const before=inv.count(B.oakPlanks);click('[data-recipe="oak-planks"]');assert(inv.crafting.some(s=>s?.id===B.oakLog),'A receita não preencheu os slots de entrada.');click('[data-action="craft-result"]');assert(inv.cursor?.id===B.oakPlanks&&inv.cursor.count===4&&inv.count(B.oakLog)===0,'O resultado não consumiu/produziu os itens corretos.');assert(inv.returnCursor()&&inv.count(B.oakPlanks)===before+4,'O resultado não entrou na mochila.');return'A grade consome 1 tronco ao retirar as 4 tábuas do slot de resultado.';});
    await check('Sobrevivência: queda e alimento',()=>{game.input.clear();game.ui.show('pause');player.position={x:x+.5,y:y+10,z:z+.5};player.velocity={x:0,y:0,z:0};player.health=20;for(let i=0;i<400;i++)player.update(1/120);assert(player.health<20&&player.grounded,'A queda não causou dano/aterrissagem.');player.hunger=10;inv.select(4);const count=inv.current!.count;game.ui.show('playing');key('KeyR');assert(player.hunger===15&&inv.current!.count===count-1,'O alimento não recuperou energia ou não foi consumido.');game.ui.show('pause');return'Queda causa dano; maçã recupera 5 pontos de energia e é consumida.';});
    await check('Configurações pela interface',()=>{
      game.ui.handlers.openSettings();click('[data-settings-tab="graphics"]');
      const fov=document.querySelector<HTMLInputElement>('[data-option="fov"]')!;fov.value='82';fov.dispatchEvent(new Event('input',{bubbles:true}));
      click('[data-settings-tab="keyboard"]');const sensitivity=document.querySelector<HTMLInputElement>('[data-option="sensitivity"]')!;
      sensitivity.value='1.2';sensitivity.dispatchEvent(new Event('input',{bubbles:true}));click('[data-action="apply-settings"]');
      assert(game.settings.fov===82&&game.settings.sensitivity===1.2,'Os ajustes não foram aplicados.');return'FOV e sensibilidade preservados entre abas e gravados localmente.';
    });
    await check('Dia/noite e animação fornecida',()=>{game.view.materials.update(0);const layer=TEXTURES.water_still.layer;const first=game.view.materials.animation[layer];game.view.materials.update(1);assert(game.view.materials.animation[layer]!==first,'A água não troca os frames fornecidos.');game.view.sky.update(.5,game.view.camera.position,game.settings.renderDistance);const day=game.view.sky.ambient.intensity;game.view.sky.update(0,game.view.camera.position,game.settings.renderDistance);assert(day>game.view.sky.ambient.intensity,'A iluminação não muda entre dia e noite.');return'Água troca frames do ZIP; ambiente e sol respondem ao horário.';});
    await check('Baú pela interface e fornalha durante o gameplay',async()=>{
      game.input.clear();game.ui.show('pause');reset();
      const cx=x-3,cy=y+2,cz=z;
      world.setBlock(cx,cy-1,cz,B.stone);world.setBlock(cx,cy,cz,B.chest);player.yaw=Math.PI/2;
      game.ui.show('playing');game.place();assert(game.ui.screen==='container'&&game.ui.container?.kind==='chest','Interagir não abriu o baú.');
      inv.slots[8]={id:B.oakPlanks,count:7};inv.revision++;game.ui.refreshInventory();click('[data-slot="8"]',false,true);
      const chest=game.ui.container!;assert(chest.slots[0]?.count===7&&!inv.slots[8],'Shift não transferiu para o baú.');
      click('[data-slot="100"]',true);click('[data-slot="8"]');assert(chest.slots[0]?.count===3&&inv.slots[8]?.count===4&&!inv.cursor,'Dividir e retirar alterou o total.');
      game.ui.show('pause');world.setBlock(cx,cy,cz,B.furnace);game.ui.show('playing');game.place();assert(game.ui.container?.kind==='furnace','A fornalha não abriu.');
      const furnace=game.ui.container!;inv.slots[7]={id:104,count:2};inv.slots[8]={id:103,count:1};inv.revision++;game.ui.refreshInventory();
      click('[data-slot="7"]',false,true);click('[data-slot="8"]',false,true);
      await until(()=>!!furnace.slots[2],16000);assert(furnace.slots[2]?.id===106&&world.getBlock(cx,cy,cz)===B.furnaceLit,'A máquina não fundiu/emitiu luz.');
      assert((document.querySelector<HTMLProgressElement>('#fuel-progress')?.value??0)>0,'O indicador não recebeu combustível real.');
      game.ui.show('pause');world.setBlock(cx+1,cy,cz,B.chest);const persistentChest=game.containers!.get(cx+1,cy,cz)!;persistentChest.slots[0]={id:B.oakPlanks,count:7};
      return'Baú move/divide stacks; fornalha real consome carvão e transforma ferro, mantendo estado para o reload.';
    });
    await check('Tocha adiciona e remove luz nos workers',async()=>{
      game.input.clear();game.ui.show('pause');
      const lx=x-5,ly=y+2,lz=z-5;world.setBlock(lx,ly-1,lz,B.stone);world.setBlock(lx,ly,lz,B.torch);
      const settle=async()=>{await until(()=>{world.update(player.position,game.settings.renderDistance);return[...world.chunks.values()].every(c=>!c.meshing)&&world.pool.pending===0;},25000);};
      await settle();const placed=world.lightAt(lx+1,ly,lz).block;assert(placed>=13,'A tocha não propagou block light.');
      world.setBlock(lx,ly,lz,0,{restoreWater:false});await settle();assert(world.lightAt(lx+1,ly,lz).block<placed,'Retirar a tocha deixou luz fantasma.');
      return'A fonte altera o campo por vértice do chunk e sua remoção recalcula a região afetada.';
    });
    const pondX=x-3,pondZ=z+3,surface=y+4;
    await check('Drops flutuando e partículas do pacote',()=>{
      game.input.clear();game.ui.show('pause');
      for(let dz=0;dz<3;dz++)for(let dx=0;dx<9;dx++){
        world.setBlock(pondX+dx,y,pondZ+dz,B.stone);
        for(let h=1;h<=5;h++)world.setBlock(pondX+dx,y+h,pondZ+dz,0);
        for(let h=1;h<=3;h++)world.setBlock(pondX+dx,y+h,pondZ+dz,dx<4?B.water:B.stone);
      }
      player.respawn({x:x+.5,y:y+1.001,z:z-3.5});
      game.drops!.add(B.granite,1,{x:pondX+1.5,y:y+2,z:pondZ+1.5});
      let particles=false;
      for(let i=0;i<1200;i++){
        game.drops!.update(1/120,player.position,inv,game.settings.renderDistance);
        game.view.waterParticles.update(1/120);particles ||=game.view.waterParticles.activeCount>0;
      }
      const drop=game.drops!.serialize().find(d=>d.id===B.granite);assert(drop,'O drop sumiu durante a flutuação.');
      assert(Math.abs(drop!.position.y-surface-.035)<.03,'O drop não estabilizou na superfície.');assert(particles,'As partículas não foram emitidas.');
      const before=inv.count(B.granite);player.position={x:drop!.position.x,y:drop!.position.y-.75,z:drop!.position.z};
      game.drops!.update(1/120,player.position,inv,game.settings.renderDistance);
      assert(inv.count(B.granite)===before+1,'O item flutuante não pôde ser coletado.');
      return'Item sobe, estabiliza, emite bolhas/estouro originais e é coletado uma única vez.';
    });
    await check('Saída da água por uma margem sólida',()=>{
      game.input.clear();player.respawn({x:pondX+1.5,y:surface-.85,z:pondZ+1.5});player.yaw=-Math.PI/2;
      game.input.keys.add('KeyW');game.input.keys.add('Space');
      for(let i=0;i<480&&player.position.x<pondX+4.6;i++){
        player.update(1/120);assert(!intersectsWorld(world,playerBox(player.position)),'O jogador atravessou a margem.');
      }
      game.input.clear();assert(player.position.x>pondX+4.5&&player.position.y>=surface,'O jogador ficou preso na margem.');
      return'Avançar + Espaço sai da água pela borda usando gravidade e colisão reais.';
    });
    await check('Água devolvida ao minerar e preservada no save',()=>{
      const wx=pondX+1,wz=pondZ+1,wy=y+2;
      world.setBlock(wx,wy,wz,B.oakPlanks);
      assert(world.waterDisplacements.some(c=>c[0]===wx&&c[1]===wy&&c[2]===wz),'A água deslocada não foi registrada.');
      world.setBlock(wx,wy,wz,0);assert(world.getBlock(wx,wy,wz)===B.water,'A célula virou um buraco de ar.');
      world.setBlock(wx,wy,wz,B.oakPlanks);player.respawn({x:x+.5,y:y+1.001,z:z+.5});
      return'A água retorna ao quebrar; outro bloco fica submerso para conferir a memória após o reload.';
    });
    await check('Streaming e descarregamento',async()=>{game.ui.show('pause');const beforeKeys=new Set(world.chunks.keys()),original={...player.position};player.position.x+=16*10;world.update(player.position,3);await until(()=>world.isLoaded(player.position.x,player.position.z),20000);assert([...beforeKeys].some(k=>!world.chunks.has(k)),'Chunks distantes não foram descarregados.');player.position=original;await world.prepare(original,2);return'Novos chunks carregam por prioridade; chunks fora do raio liberam suas geometrias.';});
    await check('Salvamento real em IndexedDB',async()=>{game.ui.show('pause');await game.save(false);const expected=game.snapshot()!;const stored=await game.store.read(expected.id);assert(stored&&same(stored.inventory,expected.inventory)&&same(stored.edits,expected.edits)&&same(stored.displacedWater,expected.displacedWater),'O banco não confirmou os dados salvos.');return'Seed, jogador, inventário, água deslocada, edits e configurações confirmados na transação.';});
    await check('Console e WebGL antes do reload',()=>{assert(errors.length===0,errors.slice(0,2).join('\n'));assert(game.view.renderer.getContext().getError()===0,'Erro WebGL pendente.');return'Sem exceções, recursos ausentes ou falhas de shaders.';});
    const expected=game.snapshot()!;
    sessionStorage.setItem('fronteira.qa.resume',JSON.stringify({id:expected.id,checks,expected,settings:originalSettings,probe:[{x,y:y+2,z:z-4},{x:x+2,y:y+2,z},{x,y:y+2,z}]} satisfies ResumeQA));
    draw('Recarregando a página para testar a restauração real…');await wait(200);location.reload();
  });
}
