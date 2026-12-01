import { escapeHTML } from '../utils/math';
export interface ChatMessage {text:string;system:boolean;time:number;author:string;}
export class ChatPanel {
  readonly messages:ChatMessage[]=[];private history:string[]=[];private historyIndex=0;private draft='';
  private readonly log:HTMLElement;private readonly form:HTMLFormElement;private readonly input:HTMLInputElement;
  private opened=false;private visibleCount=-1;
  constructor(root:HTMLElement,submit:(line:string)=>void,close:()=>void){
    this.log=document.createElement('div');this.log.className='chat-log';this.log.setAttribute('aria-live','polite');root.append(this.log);
    this.form=document.createElement('form');this.form.className='chat-entry';this.form.hidden=true;this.form.innerHTML='<button class="chat-close" type="button" aria-label="Fechar chat" title="Fechar chat">×</button><label for="chat-input">Chat local · comandos com /</label><div><input id="chat-input" maxlength="256" autocomplete="off" spellcheck="false" aria-label="Mensagem ou comando" placeholder="Digite uma mensagem ou /help…"/><button type="submit">Enviar ↗</button></div><small>Enter envia · Esc fecha · ↑ ↓ histórico</small>';root.append(this.form);this.input=this.form.querySelector('input')!;
    this.form.querySelector<HTMLButtonElement>('.chat-close')!.addEventListener('click',()=>{if(this.opened)close();});
    this.form.addEventListener('submit',e=>{e.preventDefault();const line=this.input.value.trim();if(!line)return;this.history.push(line);if(this.history.length>100)this.history.shift();this.historyIndex=this.history.length;this.input.value='';this.draft='';submit(line);this.input.focus();});
    this.input.addEventListener('keydown',e=>{
      if(e.code==='Escape'){e.preventDefault();if(this.opened)close();}
      if(e.code==='ArrowUp'||e.code==='ArrowDown'){e.preventDefault();if(this.historyIndex===this.history.length)this.draft=this.input.value;this.historyIndex=Math.max(0,Math.min(this.history.length,this.historyIndex+(e.code==='ArrowUp'?-1:1)));this.input.value=this.historyIndex===this.history.length?this.draft:this.history[this.historyIndex];}
    });
  }
  open():void{this.opened=true;this.form.hidden=false;this.log.classList.add('expanded');this.input.value='';this.historyIndex=this.history.length;this.draft='';this.render();queueMicrotask(()=>this.input.focus());}
  close():void{this.opened=false;this.form.hidden=true;this.log.classList.remove('expanded');this.input.blur();this.render();}
  add(text:string,system=true,author='Você'):void{this.messages.push({text,system,time:performance.now(),author});if(this.messages.length>150)this.messages.shift();this.render();}
  clear():void{this.messages.length=0;this.render();}
  update():void{const n=this.messages.filter(m=>performance.now()-m.time<10000).length;if(!this.opened&&n!==this.visibleCount)this.render();}
  private render():void{const now=performance.now(),messages=this.opened?this.messages:this.messages.filter(m=>now-m.time<10000);this.visibleCount=messages.length;this.log.innerHTML=messages.slice(this.opened?-100:-6).map(m=>`<p class="${m.system?'system':'message'}">${m.system?'':`<b>${escapeHTML(m.author)}</b> `}${escapeHTML(m.text)}</p>`).join('');this.log.scrollTop=this.log.scrollHeight;}
  setVisible(visible:boolean):void{this.log.hidden=!visible;}
  setMultiplayer(active:boolean):void{const label=this.form.querySelector('label');if(label)label.textContent=active?'Chat do servidor · comandos com /':'Chat local · comandos com /';}
}
