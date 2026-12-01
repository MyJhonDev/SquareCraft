import type { Face } from './registry';
import type { ShapeQuad } from './chest-shape';

function uvRect(Points:number[][],axis:number,sign:number,x:number,y:number,fw:number,fh:number,face:Face,flipTopZ=false):ShapeQuad{
  const points=Points.map(p=>p.slice());
  let uv=[[x/64,1-(y+fh)/64],[(x+fw)/64,1-(y+fh)/64],[(x+fw)/64,1-y/64],[x/64,1-y/64]];
  if(axis===1&&flipTopZ){
    // For top/bottom faces: points are [loX,loZ], [loX,hiZ], [hiX,hiZ], [hiX,loZ].
    // Map image X across world X and image Y across world Z (so Z=0 gets top of rect = pillow).
    uv=[[x/64,1-y/64],[x/64,1-(y+fh)/64],[(x+fw)/64,1-(y+fh)/64],[(x+fw)/64,1-y/64]];
  }else if(axis===0){
    uv=[uv[0],uv[3],uv[2],uv[1]];
  }
  if(sign<0){points.reverse();uv=uv.slice().reverse();}
  const normal=[0,0,0];normal[axis]=sign;
  return{points,normal,uv,face};
}

function addBox(out:ShapeQuad[],lo:number[],hi:number[],rects:Record<Face,[number,number,number,number]>,skipFaces:Partial<Record<Face,boolean>>={},flipTopZ=false):void{
  const faces:Face[]=['right','left','top','bottom','front','back'];
  for(let axis=0;axis<3;axis++)for(const sign of[1,-1]){
    const face=faces[axis*2+(sign>0?0:1)];
    if(skipFaces[face])continue;
    const a=(axis+1)%3,b=(axis+2)%3,p=[...lo];p[axis]=sign>0?hi[axis]:lo[axis];
    const points=[p,p.slice(),p.slice(),p.slice()];
    points[1][a]=hi[a];points[2][a]=hi[a];points[2][b]=hi[b];points[3][b]=hi[b];
    const [x,y,fw,fh]=rects[face];
    out.push(uvRect(points,axis,sign,x,y,fw,fh,face,flipTopZ));
  }
}

/** UV regions from the supplied 64×64 red bed sheet; no pixels are generated. */
export function bedQuads(part:'head'|'foot'|'icon'):ShapeQuad[]{
  const out:ShapeQuad[]=[];
  const woodSide:[number,number,number,number]=[28,6,16,3];
  const woodBottom:[number,number,number,number]=[28,6,16,16];
  const legRects:Record<Face,[number,number,number,number]>={
    right:[50,3,3,3],left:[50,3,3,3],front:[50,3,3,3],back:[50,3,3,3],top:[50,0,3,3],bottom:[53,0,3,3],
  };

  if(part==='head'){
    // Wooden frame base (y = 3/16..6/16), open on +Z seam
    addBox(out,[0,3/16,0],[1,6/16,1],{
      right:woodSide,left:woodSide,front:woodSide,back:woodSide,top:woodBottom,bottom:woodBottom,
    },{top:true,front:true});
    // Mattress + pillow layer (y = 6/16..9/16): Z=0..7/16 white pillow, Z=7/16..1 red blanket, top uses full 16×16 head sheet (6,6,16,16)
    addBox(out,[0,6/16,0],[1,9/16,1],{
      right:[6,16,16,3],left:[6,16,16,3],back:[6,3,16,3],front:[22,25,16,3],top:[6,6,16,16],bottom:woodBottom,
    },{bottom:true,front:true,right:true,left:true},true);
    // Split side strips so Z=0..7/16 shows white pillow side and Z=7/16..1 shows red blanket side cleanly without 90° UV rotation
    addBox(out,[0,6/16,0],[1,9/16,7/16],{
      right:[6,3,7,3],left:[6,3,7,3],back:[6,3,16,3],front:[6,3,16,3],top:[6,6,16,7],bottom:woodBottom,
    },{top:true,bottom:true,back:true,front:true});
    addBox(out,[0,6/16,7/16],[1,9/16,1],{
      right:[22,25,9,3],left:[22,25,9,3],back:[22,25,16,3],front:[22,25,16,3],top:[6,13,16,9],bottom:woodBottom,
    },{top:true,bottom:true,back:true,front:true});
    // Two back wooden legs at Z=0..3/16
    addBox(out,[0,0,0],[3/16,3/16,3/16],legRects,{top:true});
    addBox(out,[13/16,0,0],[1,3/16,3/16],legRects,{top:true});
    return out;
  }

  if(part==='foot'){
    // Wooden frame base (y = 3/16..6/16), open on -Z seam
    addBox(out,[0,3/16,0],[1,6/16,1],{
      right:woodSide,left:woodSide,front:woodSide,back:woodSide,top:woodBottom,bottom:woodBottom,
    },{top:true,back:true});
    // Red blanket mattress (y = 6/16..9/16)
    addBox(out,[0,6/16,0],[1,9/16,1],{
      right:[22,25,16,3],left:[22,25,16,3],front:[22,25,16,3],back:[22,25,16,3],top:[6,28,16,16],bottom:woodBottom,
    },{bottom:true,back:true},true);
    // Two front wooden legs at Z=13/16..1
    addBox(out,[0,0,13/16],[3/16,3/16,1],legRects,{top:true});
    addBox(out,[13/16,0,13/16],[1,3/16,1],legRects,{top:true});
    return out;
  }

  // Compact complete miniature bed for inventory icon, held item, and dropped entity
  addBox(out,[0,3/16,0],[1,6/16,1],{
    right:woodSide,left:woodSide,front:woodSide,back:woodSide,top:woodBottom,bottom:woodBottom,
  },{top:true});
  addBox(out,[0,6/16,0],[1,9/16,6/16],{
    right:[6,3,6,3],left:[6,3,6,3],back:[6,3,16,3],front:[6,3,16,3],top:[6,6,16,7],bottom:woodBottom,
  },{bottom:true,front:true},true);
  addBox(out,[0,6/16,6/16],[1,9/16,1],{
    right:[22,25,10,3],left:[22,25,10,3],front:[22,25,16,3],back:[22,25,16,3],top:[6,28,16,16],bottom:woodBottom,
  },{bottom:true,back:true},true);
  for(const [lx,hx] of [[0,3/16],[13/16,1]] as const)for(const [lz,hz] of [[0,3/16],[13/16,1]] as const){
    addBox(out,[lx,0,lz],[hx,3/16,hz],legRects,{top:true});
  }
  return out;
}
