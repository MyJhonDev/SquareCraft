#!/usr/bin/env python3
"""Import only game-used OGGs from the user-supplied official sounds.zip.
The archive is inspected in full; files are copied byte-for-byte and never synthesized.
"""
from __future__ import annotations
import json, re, sys
from collections import Counter
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

ROOT=Path(__file__).resolve().parents[1]
ARCHIVE=Path(sys.argv[1]) if len(sys.argv)>1 else ROOT.parent/'upload'/'sounds.zip'
OUT=ROOT/'public'/'assets'/'sounds'
MANIFEST=ROOT/'src'/'content'/'audio.json'

with ZipFile(ARCHIVE) as z:
    infos={i.filename:i for i in z.infolist() if not i.is_dir()}
    all_ogg=sorted(n for n in infos if n.lower().endswith('.ogg'))
    if len(all_ogg)<100: raise SystemExit('sounds.zip não contém o catálogo esperado.')
    selected:set[str]=set()
    def prefix(value:str)->list[str]:
        found=[n for n in all_ogg if n.startswith(value)]
        selected.update(found);return found
    def exact(*values:str)->list[str]:
        found=[]
        for value in values:
            if value not in infos: raise SystemExit(f'Áudio obrigatório ausente: {value}')
            selected.add(value);found.append(value)
        return found
    def files(prefixes:list[str]=[], exacts:list[str]=[])->list[str]:
        found=[]
        for p in prefixes:found+=prefix(p)
        found+=exact(*exacts)
        return sorted(set(found),key=lambda n:(len(n),n))
    def url(name:str)->str:return 'assets/sounds/'+name.removeprefix('sounds/')
    def event(names:list[str],category:str,gain:float=.7,spatial:bool=True,ref:float=3,maxd:float=42,loop:bool=False):
        if not names:raise SystemExit(f'Pool vazio em {category}')
        return {'files':[url(n) for n in names],'category':category,'gain':gain,'spatial':spatial,'referenceDistance':ref,'maxDistance':maxd,'loop':loop}

    materials={}
    aliases={'dirt':'grass'}
    for material in ['stone','wood','grass','dirt','sand','gravel','snow','cloth']:
        source=aliases.get(material,material)
        steps=files([f'sounds/step/{source}'])
        digs=files([f'sounds/dig/{source}'])
        materials[material]={
            'steps':f'material.{material}.step','land':f'material.{material}.land','hit':f'material.{material}.hit',
            'break':f'material.{material}.break','place':f'material.{material}.place'
        }
    events={}
    for material,mapping in materials.items():
        source=aliases.get(material,material);steps=files([f'sounds/step/{source}']);digs=files([f'sounds/dig/{source}'])
        events[mapping['steps']]=event(steps,'player',.32,True,2,25)
        events[mapping['land']]=event(steps,'player',.52,True,2,30)
        events[mapping['hit']]=event(digs,'blocks',.3,True,2,32)
        events[mapping['break']]=event(digs,'blocks',.72,True,2,38)
        events[mapping['place']]=event(steps,'blocks',.5,True,2,32)
    events.update({
      'water.loop':event(files(exacts=['sounds/liquid/water.ogg']),'ambient',.42,True,5,52,True),
      'lava.loop':event(files(exacts=['sounds/liquid/lava.ogg']),'ambient',.55,True,5,58,True),
      'lava.pop':event(files(exacts=['sounds/liquid/lavapop.ogg']),'ambient',.5,True,4,42),
      'water.enter':event(files(['sounds/ambient/underwater/enter'],['sounds/liquid/heavy_splash.ogg','sounds/liquid/splash.ogg','sounds/liquid/splash2.ogg']),'player',.7,True,3,34),
      'water.exit':event(files(['sounds/ambient/underwater/exit'],['sounds/liquid/splash.ogg','sounds/liquid/splash2.ogg']),'player',.55,True,3,32),
      'water.swim':event(files(['sounds/liquid/swim']),'player',.46,True,3,30),
      'underwater.loop':event(files(exacts=['sounds/ambient/underwater/underwater_ambience.ogg']),'ambient',.34,False,1,1,True),
      'rain.loop':event(files(['sounds/ambient/weather/rain']),'weather',.58,False,1,1,True),
      'weather.thunder':event(files(['sounds/ambient/weather/thunder']),'weather',.9,True,14,150),
      'cave.accent':event(files(['sounds/ambient/cave/']),'ambient',.36,True,8,70),
      'nether.loop':event(files(exacts=['sounds/ambient/nether/nether_wastes/ambience.ogg']),'ambient',.45,False,1,1,True),
      'nether.accent':event(files(['sounds/ambient/nether/nether_wastes/addition','sounds/ambient/nether/nether_wastes/mood']),'ambient',.4,True,8,75),
      'portal.loop':event(files(exacts=['sounds/portal/portal.ogg']),'ambient',.55,True,4,52,True),
      'portal.activate':event(files(exacts=['sounds/portal/trigger.ogg']),'blocks',.9,True,5,70),
      'portal.travel':event(files(exacts=['sounds/portal/travel.ogg']),'player',.9,False,1,1),
      'fire.loop':event(files(exacts=['sounds/fire/fire.ogg']),'ambient',.48,True,4,42,True),
      'fire.ignite':event(files(exacts=['sounds/fire/ignite.ogg']),'blocks',.75,True,3,36),
      'chest.open':event(files(['sounds/block/chest/open']),'blocks',.68,True,3,38),
      'chest.close':event(files(['sounds/block/chest/close']),'blocks',.62,True,3,38),
      'furnace.loop':event(files(['sounds/block/furnace/fire_crackle']),'ambient',.44,True,4,38,True),
      'ui.click':event(files(exacts=['sounds/random/click.ogg','sounds/random/click_stereo.ogg']),'ui',.38,False,1,1),
      'ui.open':event(files(exacts=['sounds/ui/toast/in.ogg']),'ui',.34,False,1,1),
      'ui.close':event(files(exacts=['sounds/ui/toast/out.ogg']),'ui',.3,False,1,1),
    })
    music={
      'overworld':files(exacts=['sounds/music/game/calm1.ogg','sounds/music/game/calm2.ogg']),
      'creative':files(exacts=['sounds/music/game/creative/creative1.ogg']),
      'nether':files(exacts=['sounds/music/game/nether/nether1.ogg','sounds/music/game/nether/nether2.ogg']),
    }
    for group,names in music.items():events[f'music.{group}']=event(names,'music',.38,False,1,1)
    selected=sorted(selected)
    for old in OUT.rglob('*.ogg') if OUT.exists() else []:old.unlink()
    for name in selected:
        rel=PurePosixPath(name).relative_to('sounds');target=OUT.joinpath(*rel.parts);target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(z.read(name))
    top=Counter(PurePosixPath(n).parts[1] for n in all_ogg)
    manifest={'events':events,'materials':materials,'audit':{
      'audioFilesInSuppliedPackage':len(all_ogg),'inspectedBytes':sum(infos[n].file_size for n in all_ogg),
      'integratedFiles':len(selected),'integratedBytes':sum(infos[n].file_size for n in selected),
      'archiveCategories':dict(sorted(top.items())),'externalFiles':False,'generatedAudio':False,'lazyLoading':True}}
    MANIFEST.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    print(f'Inspecionados {len(all_ogg)} OGG; integrados {len(selected)} ({manifest["audit"]["integratedBytes"]/1048576:.1f} MiB).')
