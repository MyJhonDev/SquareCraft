import './ui/style.css';
import './ui/settings.css';
import './ui/mobile.css';
import './ui/expansion.css';
import './ui/hud.css';
import './ui/touch-layout.css';
import './ui/inventory.css';
import './multiplayer/multiplayer.css';
import { Game } from './core/game';

const canvas=document.querySelector<HTMLCanvasElement>('#game')!;
const root=document.querySelector<HTMLElement>('#ui')!;
const qa=new URLSearchParams(location.search).has('qa');
const qaErrors:string[]=[];
if(qa){
  const original=console.error.bind(console);
  console.error=(...args:unknown[])=>{qaErrors.push(args.map(String).join(' ').slice(0,1500));original(...args);};
  window.addEventListener('error',e=>qaErrors.push(e.message));
  window.addEventListener('unhandledrejection',e=>qaErrors.push(String(e.reason)));
}
const boot=(game:Game)=>{if(import.meta.env.DEV)Object.assign(window,{__FRONTEIRA__:game});void game.boot().then(async()=>{if(/\/multiplayer\/?$/.test(location.pathname))game.ui.show('multiplayer');if(qa){const {mountBrowserQA}=await import('./diagnostics/browser-qa');await mountBrowserQA(game,qaErrors);}});};
try{
  boot(new Game(canvas,root));
}catch(error){
  root.style.pointerEvents='auto';
  const box=document.createElement('div');box.className='screen screen-error';
  const panel=document.createElement('section');panel.className='panel error-panel';
  const title=document.createElement('h2');title.textContent='Não foi possível iniciar Fronteira';
  const p=document.createElement('p');p.textContent=error instanceof Error?error.message:String(error);panel.append(title,p);box.append(panel);root.append(box);
}
