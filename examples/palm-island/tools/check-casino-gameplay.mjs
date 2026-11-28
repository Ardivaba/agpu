// Exercise actual GPU state, input edges, chip accounting and seating ownership.
// PALM_GAME_PROJECT may name an isolated review project while integrating.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {ROOT} from './world.mjs';
const repo=path.resolve(ROOT,'../..'),out=path.join(ROOT,'.sgpu/review/casino-games');
fs.mkdirSync(out,{recursive:true});
const cases=[
  {name:'seat-enter',start:[24,5.25,-19.5],yaw:180,input:'30:69:1;31:69:0',frames:80,check:(g,w,c)=>g.ActiveStation!==0&&g.Kind===0&&w.Mounted===1&&c.Holding===0},
  {name:'seat-leave',start:[24,5.25,-19.5],yaw:180,input:'30:69:1;31:69:0;65:81:1;66:81:0',frames:110,check:(g,w,c)=>g.ActiveStation===0&&w.Mounted===0&&c.Holding===0&&Math.abs(w.Feet[2]+19.5)<.1},
  {name:'dining-seat-enter',start:[24.96,8.3563,-7.94],yaw:270,input:'30:69:1;31:69:0',frames:80,check:(g,w,c)=>g.ActiveStation!==0&&g.Kind===0&&w.Mounted===1&&c.Holding===0},
  {name:'dining-seat-leave',start:[24.96,8.3563,-7.94],yaw:270,input:'30:69:1;31:69:0;65:81:1;66:81:0',frames:110,check:(g,w,c)=>g.LastAction===65&&g.ActiveStation===0&&w.Mounted===0&&c.Holding===0&&Math.abs(w.Feet[1]-8.3063)<.04},
  {name:'arrival-bench-enter',start:[8.6,5.25,14.6],yaw:180,pitch:-18,input:'30:69:1;31:69:0',frames:80,check:(g,w,c)=>g.ActiveStation!==0&&g.Kind===0&&w.Mounted===1&&c.Holding===0},
  {name:'arrival-bench-leave',start:[8.6,5.25,14.6],yaw:180,pitch:-18,input:'30:69:1;31:69:0;65:81:1;66:81:0',frames:110,check:(g,w,c)=>g.LastAction===65&&g.ActiveStation===0&&w.Mounted===0&&c.Holding===0&&Math.abs(w.Feet[1]-5.2)<.04},
  {name:'slots-held-key',start:[28.5,5.25,-7.8],yaw:0,input:'30:69:1;31:69:0;65:32:1;260:32:0',frames:280,check:(g,w,c)=>g.Kind===1&&g.Phase===3&&g.Rounds===1&&g.Chips===1000-g.Stake+g.Paid&&w.Mounted===1&&c.Holding===0},
  {name:'slots-leave-during-spin',start:[28.5,5.25,-7.8],yaw:0,input:'30:69:1;31:69:0;65:32:1;66:32:0;100:81:1;101:81:0',frames:250,check:(g,w,c)=>g.ActiveStation===0&&g.Rounds===1&&g.Chips===1000-g.Stake+g.Paid&&w.Mounted===0&&c.Holding===0},
  {name:'blackjack-stand',start:[32.5,5.25,-10],yaw:180,input:'30:69:1;31:69:0;65:32:1;66:32:0;110:83:1;111:83:0',frames:360,check:(g,w,c)=>g.Kind===2&&g.Phase===3&&g.Rounds===1&&g.PlayerCount===2&&g.Chips===1000-g.Stake+g.Paid&&w.Mounted===1&&c.Holding===0},
  {name:'blackjack-hit-and-leave',start:[32.5,5.25,-10],yaw:180,input:'30:69:1;31:69:0;65:32:1;66:32:0;110:72:1;111:72:0;150:81:1;151:81:0',frames:400,check:(g,w,c)=>g.ActiveStation===0&&g.Rounds===1&&g.PlayerCount>=2&&g.Chips===1000-g.Stake+g.Paid&&w.Mounted===0&&c.Holding===0},
  {name:'blackjack-double',start:[32.5,5.25,-10],yaw:180,input:'30:69:1;31:69:0;65:32:1;66:32:0;110:68:1;111:68:0',frames:360,check:(g,w,c)=>g.Kind===2&&g.Phase===3&&g.Rounds===1&&(g.Stake===40&&g.PlayerCount===3||g.Result===4||g.DealerTotal===21&&g.DealerCount===2)&&g.Chips===1000-g.Stake+g.Paid&&c.Holding===0},
];
const filter=process.argv[2],selected=cases.filter(t=>!filter||filter.split(',').includes(t.name));
if(!selected.length)throw Error('Unknown casino gameplay case '+filter);
const results=[];
for(const test of selected){
  const file=path.join(out,test.name),stdout=fs.openSync(file+'.stdout.log','w'),stderr=fs.openSync(file+'.stderr.log','w');
  const args=[process.env.PALM_GAME_PROJECT||path.join(ROOT,'project.json'),'--tools',path.join(repo,'.toolchain'),'--cache',path.join(ROOT,'.sgpu/spirv'),
    '--headless','--frames',String(test.frames),'--dt','0.0166667','--pace','.025','--width','1600','--height','900','--validation','--screenshot',file+'.png','--dump-components',file+'.json','--input',test.input,
    '--set-component','10:FlatWalker:Start='+JSON.stringify(test.start),'--set-component','10:FlatWalker:StartYaw='+test.yaw,'--set-component','10:FlatWalker:StartPitch='+(test.pitch||0)];
  const run=spawnSync(path.join(repo,'build/sgpu-player.exe'),args,{cwd:repo,windowsHide:true,stdio:['ignore',stdout,stderr],env:{...process.env,SGPU_GSC:'C:/w/gsc-skin/gsc.exe',SGPU_KERNEL_INDIRECT:'1',SGPU_COMPILE_O_BUDGET_MS:'0'}});
  fs.closeSync(stdout);fs.closeSync(stderr);
  const log=fs.readFileSync(file+'.stdout.log','utf8'),match=/SGPU_RESULT (\{.*\})/.exec(log),engine=match?JSON.parse(match[1]):null;
  const all=fs.existsSync(file+'.json')?JSON.parse(fs.readFileSync(file+'.json')):[],g=all.find(c=>c.type==='PalmCasino'),w=all.find(c=>c.type==='FlatWalker'),c=all.find(c=>c.type==='SyntyCarry');
  const total=cards=>{let score=cards.reduce((sum,card)=>sum+Math.min(card%13+1,10),0);if(cards.some(card=>card%13===0)&&score+10<=21)score+=10;return score;};
  const cardAccounting=!g||g.Kind!==2||!g.DeckAt||(new Set(g.Deck).size===52&&g.Deck.every(x=>Number.isInteger(x)&&x>=0&&x<52)&&g.PlayerTotal===total(g.PlayerCards.slice(0,g.PlayerCount))&&g.DealerTotal===total(g.DealerCards.slice(0,g.DealerCount)));
  const reels=all.filter(c=>c.type==='PalmCasinoReel'&&c.Station===g?.ActiveStation);
  const reelAccounting=!g||g.Kind!==1||g.Phase!==3||(reels.length===5&&reels.every(r=>r.Stop===g.SlotStops[r.Index]&&r.Symbol===g.SlotSymbols[r.Index]&&Math.abs(r.Angle-(165-r.Stop*30))<.001));
  const pass=run.status===0&&engine?.ok&&engine.validation_errors===0&&g&&w&&c&&test.check(g,w,c)&&cardAccounting&&reelAccounting;
  const result={name:test.name,pass:!!pass,game:g,walker:w&&{feet:w.Feet,mounted:w.Mounted},engine};results.push(result);
  console.log(JSON.stringify({name:test.name,pass:!!pass,kind:g?.Kind,phase:g?.Phase,rounds:g?.Rounds,chips:g?.Chips,activeStation:g?.ActiveStation,mounted:w?.Mounted,validationErrors:engine?.validation_errors}));
}
fs.writeFileSync(path.join(out,filter?'results-selected.json':'results.json'),JSON.stringify(results,null,2)+'\n');
if(results.some(r=>!r.pass))process.exitCode=1;
