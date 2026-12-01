export interface PCMClip {channels:readonly Float32Array[];length:number}

/** Joins short ambience clips into one circular, equal-power crossfaded bed. */
export function mixLoopBed(clips:readonly PCMClip[],overlapFrames:number):Float32Array[]{
  if(!clips.length)return[];const overlap=Math.max(1,Math.floor(overlapFrames)),channels=Math.max(...clips.map(clip=>clip.channels.length)),hops=clips.map(clip=>Math.max(1,clip.length-Math.min(overlap,Math.max(1,clip.length-1)))),length=hops.reduce((sum,value)=>sum+value,0),output=Array.from({length:channels},()=>new Float32Array(length));let start=0;
  for(let index=0;index<clips.length;index++){
    const clip=clips[index],fade=Math.min(overlap,Math.max(1,clip.length-1));
    for(let channel=0;channel<channels;channel++){
      const source=clip.channels[Math.min(channel,clip.channels.length-1)];if(!source)continue;
      for(let frame=0;frame<clip.length;frame++){
        let gain=1;if(frame<fade)gain=Math.sin(frame/fade*Math.PI/2);else if(frame>=clip.length-fade)gain=Math.cos((frame-(clip.length-fade))/fade*Math.PI/2);
        output[channel][(start+frame)%length]+=source[frame]*gain;
      }
    }
    start+=hops[index];
  }
  let peak=0;for(const channel of output)for(const sample of channel)peak=Math.max(peak,Math.abs(sample));if(peak>.98){const scale=.98/peak;for(const channel of output)for(let i=0;i<channel.length;i++)channel[i]*=scale;}
  return output;
}
