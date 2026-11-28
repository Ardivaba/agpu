#!/usr/bin/env node
// Shared inventory of owned Synty source assets. No model conversion or extraction.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
const args=process.argv.slice(2),command=args.shift()||'help';
const flags=new Set(['json','paths','include-collision']);
const options={},words=[];
for(let i=0;i<args.length;i++){
  if(!args[i].startsWith('--')){words.push(args[i]);continue;}
  const key=args[i].slice(2);
  if(flags.has(key)){options[key]=true;continue;}
  if(!args[i+1]||args[i+1].startsWith('--'))throw new Error('Missing value for --'+key);
  options[key]=args[++i];
}
const root=path.resolve(options.root||process.env.SYNTY_SOURCE_DIR||path.join(os.homedir(),'Downloads'));
const destination=path.resolve(options.catalog||path.join(here,'catalog.json'));
const slash=s=>s.replaceAll('\\','/');
const relative=p=>slash(path.relative(root,p));
const slug=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const stem=s=>path.posix.basename(s).replace(/\.[^.]+$/,'');
const compare=(a,b)=>a<b?-1:a>b?1:0;
const packPattern=/^(POLYGON|SIDEKICK|SIMPLE|Synty)[_ -]/i;
const modelExt=new Set(['fbx','obj','gltf','glb','blend','ma','mb','max','3ds','dae','usd','usda','usdc','usdz']);
const textureExt=new Set(['png','tga','jpg','jpeg','tif','tiff','psd','exr','hdr','dds']);
const materialExt=new Set(['mat','mtl','shader','shadergraph','shadersubgraph','sbsar']);
const skipDirs=new Set(['.git','.cache','.mayaswatches','__macosx']);
function* walk(dir){
  for(const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>compare(a.name,b.name))){
    if(skipDirs.has(entry.name.toLowerCase())||entry.isSymbolicLink())continue;
    const p=path.join(dir,entry.name);
    if(entry.isDirectory())yield* walk(p);else if(entry.isFile())yield p;
  }
}
function kindOf(name){
  const ext=path.extname(name).slice(1).toLowerCase();
  if(modelExt.has(ext))return 'model';
  if(textureExt.has(ext))return 'texture';
  if(materialExt.has(ext))return 'material';
  if(['prefab','unity','asset'].includes(ext))return 'unity';
  if(['anim','controller','overridecontroller'].includes(ext))return 'animation';
  if(['wav','mp3','ogg','flac'].includes(ext))return 'audio';
  if(['txt','md','pdf','html','csv','json'].includes(ext))return 'document';
  return null;
}
function classify(name,kind,sourcePath){
  const text=name.replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ').toLowerCase();
  const tags=[];
  if(/collision|(?:^|[ _])ucx(?:[ _]|$)/i.test(name+' '+sourcePath))tags.push('collision');
  if(/(?:^|_)lod\d+/i.test(name))tags.push('lod');
  if(/unrealfbx/i.test(sourcePath))tags.push('unreal');
  if(/(?:^|\W)(kitchen|cook|stove|oven|fridge|refrigerator|microwave|dishwasher|toaster|kettle|coffeemachine)/.test(text))tags.push('kitchen');
  if(/bathroom|shower|toilet|bathtub|bath tub|vanity|basin/.test(text))tags.push('bathroom');
  if(/bed(?:side|room)?\b|pillow|mattress|wardrobe/.test(text))tags.push('bedroom');
  if(/desk|office|filing|computer|keyboard|monitor|printer|book/.test(text))tags.push('study');
  if(/sofa|couch|armchair|television|rug|carpet|coffee table/.test(text))tags.push('living-room');
  if(/dining|dinner|plate|cutlery/.test(text))tags.push('dining-room');
  let category=kind;
  if(kind==='model'){
    const rules=[
      ['characters',/^(?:sk|sm)?\s*(?:chr|character)\b|\bcharacter\b/],
      ['vehicles',/^(?:sk|sm)?\s*(?:veh|vehicle)\b/],
      ['weapons',/\b(?:wpn|weapon|rifle|pistol|shotgun|sword|grenade)\b/],
      ['furniture.beds',/\bbed\b|mattress|pillow/],
      ['furniture.storage',/bedside|cabinet|wardrobe|dresser|bookcase|bookshelf|shelf|shelves|cupboard|sideboard|filing/],
      ['furniture.tables',/\btable\b|\bdesk\b|counter|workbench/],
      ['furniture.seating',/chair|couch|sofa|stool|bench|lounger/],
      ['bathroom',/toilet|shower|bathtub|bath tub|vanity|basin|sink|bathroom/],
      ['kitchen',/kitchen|stove|oven|fridge|refrigerator|microwave|dishwasher|toaster|kettle|cook|cutlery|plate|dish/],
      ['lighting',/lamp|light|lantern|chandelier|sconce|candle/],
      ['decor.books',/\bbook\b|magazine|newspaper/],
      ['decor.rugs',/\brug\b|carpet|mat\b/],
      ['decor.textiles',/towel|blanket|curtain|quilt|cushion/],
      ['decor.wall',/mirror|painting|picture|poster|clock/],
      ['decor.containers',/vase|bottle|cup\b|glass\b|bowl|basket|pot\b|planter/],
      ['electronics',/computer|keyboard|monitor|printer|television|\btv\b|stereo|radio|telephone/],
      ['architecture.doors-windows',/\bdoor\b|window|shutter|\bgate\b/],
      ['architecture.stairs-railings',/stair|railing|balustrade|ladder|banister/],
      ['architecture',/^(?:sm\s*)?(?:bld|building|base)\b|wall|roof|floor|ceiling|pillar|column|fence|balcony/],
      ['nature.vegetation',/tree|palm|fern|bush|flower|grass|plant|leaf|leaves|vine|cactus|shrub|mushroom/],
      ['nature.terrain',/rock|cliff|mountain|terrain|ground|river|waterfall|coral|seabed/],
      ['animals',/shark|fish|bird|horse|dog\b|cat\b|animal/],
      ['food',/food|fruit|bread|apple|banana|meat|cheese|cake|coffee|cocktail/],
      ['signs',/sign|banner|flag/],
      ['props',/.*/],
    ];
    category=rules.find(([,pattern])=>pattern.test(text))[0];
  }
  return {category,tags};
}

// Unity packages are gzip-compressed tar archives. Read pathname and asset
// headers only; stream past payloads rather than extracting licensed files.
async function unityEntries(file){
  const records=new Map();let pending=Buffer.alloc(0),remaining=0,padding=0,current=null;
  const stream=fs.createReadStream(file).pipe(zlib.createGunzip());
  for await(const chunk of stream){
    pending=Buffer.concat([pending,chunk]);
    while(true){
      if(remaining){
        const n=Math.min(remaining,pending.length);if(!n)break;
        if(current?.capture)current.chunks.push(pending.subarray(0,n));
        pending=pending.subarray(n);remaining-=n;if(remaining)break;
        if(current?.capture)current.record.path=Buffer.concat(current.chunks).toString('utf8').replace(/\0+$/,'').trim();
      }
      if(padding){const n=Math.min(padding,pending.length);pending=pending.subarray(n);padding-=n;if(padding)break;}
      if(pending.length<512)break;
      const header=pending.subarray(0,512);pending=pending.subarray(512);
      if(header.every(v=>v===0)){current=null;continue;}
      const name=header.subarray(0,100).toString('utf8').replace(/\0.*$/s,'');
      const size=parseInt(header.subarray(124,136).toString('ascii').replace(/\0.*$/s,'').trim()||'0',8);
      if(!Number.isSafeInteger(size)||size<0)throw new Error('Invalid tar entry in '+file);
      const [guid,part]=name.split('/');
      if(!records.has(guid))records.set(guid,{});
      const record=records.get(guid);if(part==='asset')Object.assign(record,{member:name,bytes:size});
      current={record,capture:part==='pathname'&&size<65536,chunks:[]};remaining=size;padding=(512-size%512)%512;
    }
  }
  if(remaining||padding)throw new Error('Truncated Unity package: '+file);
  return [...records.values()].filter(e=>e.path&&e.member);
}

async function build(){
  if(!fs.existsSync(root))throw new Error('Source root does not exist: '+root);
  const packs=[],assets=[],unpacked=new Set();
  const top=fs.readdirSync(root,{withFileTypes:true}).sort((a,b)=>compare(a.name,b.name));
  const archives=top.filter(e=>e.isFile()&&packPattern.test(e.name)&&/\.(zip|unitypackage)$/i.test(e.name)).map(e=>e.name);
  async function addPack(name,sourcePaths,archive){
    const id=slug(name),byName=new Map();
    const pack={id,name,roots:sourcePaths.map(relative),archives:archives.filter(a=>stem(a).toLowerCase()===name.toLowerCase()),materialLists:[],textureDirectories:[],categories:{},counts:{}};
    const textureDirs=new Set();
    function add(source,resourcePath){
      const kind=kindOf(resourcePath);if(!kind)return;
      const filename=path.posix.basename(slash(resourcePath)),name=stem(filename),format=path.extname(filename).slice(1).toLowerCase();
      const key=kind+':'+name.toLowerCase(),classified=classify(name,kind,resourcePath);
      let asset=byName.get(key);
      if(!asset){asset={id:id+':'+key,pack:id,name,kind,category:classified.category,tags:[],sources:[]};byName.set(key,asset);}
      asset.tags=[...new Set([...asset.tags,...classified.tags])].sort(compare);
      asset.sources.push({...source,format});
      if(kind==='texture')textureDirs.add(path.posix.dirname(source.path));
      if(/materiallist.*\.txt$/i.test(filename))pack.materialLists.push(source.path);
    }
    for(const sourcePath of sourcePaths)for(const file of walk(sourcePath))add({path:relative(file),bytes:fs.statSync(file).size},relative(file));
    if(archive)for(const entry of await unityEntries(path.join(root,archive)))add({path:entry.path,archive,member:entry.member,bytes:entry.bytes},entry.path);
    pack.textureDirectories=[...textureDirs].sort(compare);pack.materialLists.sort(compare);
    const sorted=[...byName.values()].sort((a,b)=>compare(a.id,b.id));
    for(const a of sorted){
      a.sources.sort((a,b)=>compare((a.archive||'')+a.path,(b.archive||'')+b.path));
      if(!a.sources.every(s=>/collision|(?:^|[ _])ucx(?:[ _]|$)/i.test(a.name+' '+s.path)))a.tags=a.tags.filter(t=>t!=='collision');
      pack.counts[a.kind]=(pack.counts[a.kind]||0)+1;pack.categories[a.category]=(pack.categories[a.category]||0)+1;
    }
    pack.sourceFiles=sorted.reduce((n,a)=>n+a.sources.length,0);pack.assets=sorted.length;
    packs.push(pack);assets.push(...sorted);console.log(`${name}: ${sorted.length} assets (${pack.counts.model||0} named models, ${pack.sourceFiles} source files)`);
  }
  for(const entry of top.filter(e=>e.isDirectory()&&packPattern.test(e.name))){unpacked.add(entry.name.toLowerCase());await addPack(entry.name,[path.join(root,entry.name)]);}
  for(const archive of archives.filter(a=>/\.unitypackage$/i.test(a)))await addPack(stem(archive),[],archive);
  const unresolvedArchives=archives.filter(a=>/\.zip$/i.test(a)&&!unpacked.has(stem(a).toLowerCase()));
  // Generic extraction destinations are deliberately not guessed: several packs
  // use FBX/, Textures/ and SourceFiles/ and can overwrite one another there.
  const ambiguousRoots=top.filter(e=>e.isDirectory()&&/^(FBX|OBJ|Textures|SourceFiles|Unsupported)$/i.test(e.name)).map(e=>e.name);
  const data={schemaVersion:1,sourceRoot:'SYNTY_SOURCE_DIR or ~/Downloads',classification:'Filename heuristics; inspect the model before choosing it for a room.',packs:packs.sort((a,b)=>compare(a.id,b.id)),assets:assets.sort((a,b)=>compare(a.id,b.id)),unresolvedArchives,ambiguousRoots};
  fs.writeFileSync(destination,JSON.stringify(data,null,0)+'\n');
  const summary={schemaVersion:1,packs:data.packs.map(p=>({id:p.id,name:p.name,roots:p.roots,archives:p.archives,assets:p.assets,sourceFiles:p.sourceFiles,counts:p.counts,categories:p.categories})),totals:{packs:packs.length,assets:assets.length,sourceFiles:packs.reduce((n,p)=>n+p.sourceFiles,0),models:assets.filter(a=>a.kind==='model').length},unresolvedArchives,ambiguousRoots};
  fs.writeFileSync(path.join(path.dirname(destination),path.basename(destination).replace(/^catalog/,'summary')),JSON.stringify(summary,null,2)+'\n');
  console.log(JSON.stringify(summary.totals));
  if(unresolvedArchives.length)console.log('Unextracted ZIPs: '+unresolvedArchives.join(', '));
}
function read(){if(!fs.existsSync(destination))throw new Error('Catalog missing. Run the build command first.');return JSON.parse(fs.readFileSync(destination,'utf8'));}
function matches(asset){
  if(options.pack&&!asset.pack.includes(options.pack.toLowerCase().replaceAll('_','-')))return false;
  if(options.kind&&options.kind!=='all'&&asset.kind!==options.kind)return false;
  if(!options.kind&&asset.kind!=='model')return false;
  if(options.category&&!asset.category.startsWith(options.category))return false;
  if(!options['include-collision']&&asset.tags.includes('collision'))return false;
  const haystack=[asset.name.replace(/([a-z])([A-Z])/g,'$1 $2'),asset.name,asset.pack,asset.category,...asset.tags].join(' ').toLowerCase().replaceAll('_',' ');
  // Match token prefixes: bed finds bedside, but oven does not find governor.
  const tokens=haystack.split(/[^a-z0-9]+/).filter(Boolean);
  return words.flatMap(w=>w.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)).every(w=>tokens.some(t=>t.startsWith(w)));
}
function primary(asset){return [...asset.sources].sort((a,b)=>{
  const score=s=>(s.format==='fbx'?0:s.format==='glb'?1:s.format==='gltf'?2:s.format==='obj'?3:4)+(/unrealfbx/i.test(s.path)?10:0);
  return score(a)-score(b)||compare(a.path,b.path);
})[0];}
function sourceText(source){return source.archive?`${path.join(root,source.archive)}!/${source.path} [tar: ${source.member}]`:path.join(root,source.path);}
function verify(){
  const data=read(),ids=new Set(),packs=new Set(data.packs.map(p=>p.id)),errors=[];
  let checked=0,archived=0;
  for(const asset of data.assets){
    if(ids.has(asset.id))errors.push('Duplicate ID: '+asset.id);ids.add(asset.id);
    if(!packs.has(asset.pack))errors.push('Unknown pack: '+asset.pack);
    if(!asset.sources.length)errors.push('No sources: '+asset.id);
    for(const source of asset.sources){
      const rel=source.archive||source.path;
      if(path.isAbsolute(rel)||rel.split(/[\\/]/).includes('..')){errors.push('Nonportable path: '+rel);continue;}
      const file=path.join(root,rel);
      if(!fs.existsSync(file)){errors.push('Missing source: '+rel);continue;}
      if(source.archive){if(!source.member||!source.path)errors.push('Incomplete archive reference: '+asset.id);archived++;}
      else {if(fs.statSync(file).size!==source.bytes)errors.push('Changed source, rebuild catalog: '+rel);checked++;}
    }
  }
  console.log(JSON.stringify({packs:packs.size,assets:ids.size,checkedFiles:checked,archivedMembers:archived,errors},null,2));
  if(errors.length)process.exitCode=1;
}
function query(){
  const data=read();
  if(command==='packs'){
    const selected=data.packs.filter(p=>!words.length||words.every(w=>p.name.toLowerCase().includes(w.toLowerCase())));
    if(options.json)console.log(JSON.stringify(selected,null,2));else for(const p of selected)console.log(`${p.id}\t${p.counts.model||0} models\t${p.assets} assets\t${p.roots.join(', ')||p.archives.join(', ')}`);
    return;
  }
  if(command==='categories'){
    const counts={};for(const a of data.assets)if(!options.pack||a.pack.includes(options.pack.toLowerCase()))counts[a.category]=(counts[a.category]||0)+1;
    if(options.json)console.log(JSON.stringify(counts,null,2));else for(const k of Object.keys(counts).sort(compare))console.log(k+'\t'+counts[k]);return;
  }
  if(command==='show'){
    const asset=data.assets.find(a=>a.id===words.join(' '));if(!asset)throw new Error('Unknown asset ID. Use search --json to retrieve IDs.');
    const pack=data.packs.find(p=>p.id===asset.pack);console.log(JSON.stringify({asset,pack,preferredSource:sourceText(primary(asset))},null,2));return;
  }
  const all=data.assets.filter(matches),limit=Number(options.limit||25),offset=Number(options.offset||0);
  if(!Number.isInteger(limit)||limit<1||!Number.isInteger(offset)||offset<0)throw new Error('limit and offset must be nonnegative integers, with limit >= 1');
  const results=all.slice(offset,offset+limit);
  if(options.json)console.log(JSON.stringify({total:all.length,offset,limit,results},null,2));
  else if(options.paths)for(const a of results)console.log(sourceText(primary(a)));
  else {for(const a of results)console.log(`${a.id}\t${a.category}\t${a.sources.map(s=>s.format).filter((v,i,l)=>l.indexOf(v)===i).join(',')}`);console.log(`${results.length} of ${all.length} matches; use --json or --paths for source locations.`);}
}
try{
  if(command==='build')await build();
  else if(command==='verify')verify();
  else if(['search','packs','categories','show'].includes(command))query();
  else if(command==='help')console.log(`Synty asset catalog
  build [--root DIRECTORY]              Scan owned pack directories and Unity packages
  verify [--root DIRECTORY]             Check IDs, source paths and current file sizes
  search [WORDS...] [--pack TEXT]       Find models (all words must match)
    [--category PREFIX] [--kind KIND]   Filter classification; --kind all includes resources
    [--limit 25] [--offset 0]           Page results
    [--json | --paths]                 Structured metadata or preferred source paths
    [--include-collision]              Include collision-only named assets
  packs [WORDS...] [--json]             List packs, roots and counts
  categories [--pack TEXT] [--json]     List classifications and counts
  show ASSET_ID                        Full sources and pack material/texture context
  --root defaults to SYNTY_SOURCE_DIR or ~/Downloads.
  --catalog selects a different catalog.json for any command.`);
  else throw new Error('Unknown command: '+command);
}catch(error){console.error(error.message);process.exitCode=1;}
