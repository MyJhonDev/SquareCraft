"""Pack the source texture pack into GPU texture arrays. Pixels are copied, never drawn or synthesized.

Originals under public/assets/original are read-only inputs. Frames of different sizes go into separate arrays.
Each animation follows the .mcmeta sequence and durations from the source pack (20 ticks per second).
The generated .bin files are committed, so Python is only needed when the texture set changes.
"""
import argparse, hashlib, json, pathlib
from PIL import Image
ROOT=pathlib.Path(__file__).resolve().parents[1]
ORIGINAL=ROOT/'public/assets/original'
DERIVED=ROOT/'public/assets/derived'

def audit():
 catalog=json.loads((ROOT/'scripts/assets/catalog.json').read_text())
 for e in catalog['entries']:
  p=ORIGINAL/e['path']
  if not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest()!=e['sha256']:
   raise RuntimeError('Original asset changed: '+e['path'])
 return catalog

def build():
 catalog=audit();records={e['path']:e for e in catalog['entries']}
 content=json.loads((ROOT/'src/content/content.json').read_text())
 groups={};entries={}
 for key,path in content['textures'].items():
  im=Image.open(ORIGINAL/path).convert('RGBA');record=records[path]
  anim=record.get('metadata',{}).get('animation')
  fw=anim.get('width',im.width) if anim is not None else im.width
  fh=anim.get('height',min(im.width,im.height)) if anim is not None else im.height
  if im.width%fw or im.height%fh: raise RuntimeError('Invalid frame dimensions: '+path)
  dim=(fw,fh);group=groups.setdefault(dim,[]);base=len(group)
  count=(im.width//fw)*(im.height//fh)
  for n in range(count):
   x=(n%(im.width//fw))*fw;y=(n//(im.width//fw))*fh
   # Vertical flip is a lossless rearrangement to match OpenGL UV coordinates.
   group.append(im.crop((x,y,x+fw,y+fh)).transpose(Image.Transpose.FLIP_TOP_BOTTOM).tobytes())
  seq=[]
  if anim is not None:
   frametime=anim.get('frametime',1)
   for f in anim.get('frames',list(range(count))):
    index=f['index'] if isinstance(f,dict) else f
    duration=f.get('time',frametime) if isinstance(f,dict) else frametime
    if not 0<=index<count or duration<=0: raise RuntimeError('Invalid animation: '+path)
    seq.append({'layer':base+index,'ticks':duration})
   icons=DERIVED/'icons';icons.mkdir(parents=True,exist_ok=True)
   im.crop((0,0,fw,fh)).save(icons/f'{key}.png')
  entries[key]={'source':path,'array':f'{fw}x{fh}','layer':base,'width':fw,'height':fh,'alpha':record['alpha'],'frames':seq,'interpolate':bool(anim and anim.get('interpolate',False))}
 DERIVED.mkdir(parents=True,exist_ok=True);arrays={}
 for (w,h),layers in groups.items():
  name=f'{w}x{h}';p=DERIVED/f'textures-{name}.bin';data=b''.join(layers);p.write_bytes(data)
  arrays[name]={'url':f'assets/derived/{p.name}','width':w,'height':h,'layers':len(layers),'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}
 # Color samples are copied from the provided colormaps, not invented colors.
 tints={}
 for key,name,xy in [('grass','grass.png',(70,70)),('foliage','foliage.png',(70,70)),('dryGrass','grass.png',(190,210))]:
  im=Image.open(ORIGINAL/'textures/colormap'/name).convert('RGB')
  tints[key]={'source':f'textures/colormap/{name}','pixel':xy,'rgb':list(im.getpixel(xy))}
 manifest={'version':1,'arrays':arrays,'textures':entries,'tints':tints}
 (DERIVED/'manifest.json').write_text(json.dumps(manifest,indent=2))
 (ROOT/'src/content/texture-manifest.json').write_text(json.dumps(manifest,indent=2))
 print('Built lossless arrays:',{k:v['layers'] for k,v in arrays.items()},'bytes:',sum(v['bytes'] for v in arrays.values()))

if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--audit',action='store_true');args=parser.parse_args()
 if args.audit: print('Preserved original files:',len(audit()['entries']))
 else: build()
