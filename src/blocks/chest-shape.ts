import type { Face } from './registry';
export interface ShapeQuad{points:number[][];normal:number[];uv:number[][];face:Face;}
/** UV regions from the supplied 64×64 single-chest sheet; no pixels are generated. */
export function chestQuads():ShapeQuad[]{
  const result:ShapeQuad[]=[];
  const box=(lo:number[],hi:number[],u:number,v:number,w:number,h:number,d:number)=>{
    const rectangles:Record<Face,number[]>={right:[u+d+w,v+d,d,h],left:[u,v+d,d,h],front:[u+d,v+d,w,h],back:[u+d+w+d,v+d,w,h],top:[u+d+w,v,w,d],bottom:[u+d,v,w,d]};
    const faces:Face[]=['right','left','top','bottom','front','back'];
    for(let axis=0;axis<3;axis++)for(const sign of[1,-1]){
      const a=(axis+1)%3,b=(axis+2)%3,p=[...lo];p[axis]=sign>0?hi[axis]:lo[axis];
      const points=[p,p.slice(),p.slice(),p.slice()];points[1][a]=hi[a];points[2][a]=hi[a];points[2][b]=hi[b];points[3][b]=hi[b];
      const normal=[0,0,0];normal[axis]=sign;const face=faces[axis*2+(sign>0?0:1)],[x,y,fw,fh]=rectangles[face];
      let uv=[[x/64,1-(y+fh)/64],[(x+fw)/64,1-(y+fh)/64],[(x+fw)/64,1-y/64],[x/64,1-y/64]];
      if(axis===0)uv=[uv[0],uv[3],uv[2],uv[1]];
      if(axis===1)uv=[[x/64,1-y/64],[x/64,1-(y+fh)/64],[(x+fw)/64,1-(y+fh)/64],[(x+fw)/64,1-y/64]]; // Horizontal faces: U follows world X, V follows Z.
      if(sign<0){points.reverse();uv=uv.slice().reverse();}
      result.push({points,normal,uv,face});
    }
  };
  box([1/16,0,1/16],[15/16,10/16,15/16],0,19,14,10,14);
  box([1/16,9/16,1/16],[15/16,14/16,15/16],0,0,14,5,14);
  box([7/16,8/16,15/16],[9/16,12/16,1],0,0,2,4,1);
  return result;
}

/** Mining overlays follow the actual inset chest shell instead of drawing a noisy full-cube crack box. */
export function chestCrackQuads():ShapeQuad[]{
  const epsilon=1/256;
  return chestQuads().map(q=>({
    ...q,
    points:q.points.map(p=>[p[0]+q.normal[0]*epsilon,p[1]+q.normal[1]*epsilon,p[2]+q.normal[2]*epsilon]),
    uv:q.points.map(p=>q.face==='top'||q.face==='bottom'?[p[0],p[2]]:
      Math.abs(q.normal[0])>.5?[p[2],p[1]/.875]:[p[0],p[1]/.875]),
  }));
}
