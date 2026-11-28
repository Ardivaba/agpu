import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';
const p=JSON.parse(fs.readFileSync(path.join(ROOT,'layout.json'))).casino.upper;
const X=x=>45+x*22,Y=z=>90+(z+35)*22,esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;');
const colors={service:'#dce5e6',marble:'#f7eed9',gaming:'#dcd2eb',office:'#edd8bf'};
const out=['<svg xmlns="http://www.w3.org/2000/svg" width="1430" height="870" viewBox="0 0 1430 870">',
  '<rect width="1430" height="870" fill="#f8f9fb"/><g font-family="Segoe UI, Arial, sans-serif" fill="#24313c">',
  '<text x="45" y="39" font-size="25" font-weight="700">PALM ROYALE · SECOND FLOOR</text>',
  '<text x="45" y="65" font-size="14">40 × 30 m · Synty architecture · furnished rooms and galleries · north is up</text>'];
for(const [i,r]of p.rooms.entries()){
  const [a,b,c,d]=r.bounds,cx=X((a+c)/2),cy=Y((b+d)/2);
  out.push(`<rect x="${X(a)}" y="${Y(b)}" width="${(c-a)*22}" height="${(d-b)*22}" fill="${colors[r.finish]}" stroke="#59636a" stroke-width="3"/>`);
  out.push(`<text x="${cx}" y="${cy+5}" text-anchor="middle" font-size="17" font-weight="700">${i+1}</text>`);
  out.push(`<rect x="1080" y="${100+i*31}" width="15" height="15" fill="${colors[r.finish]}"/><text x="1105" y="${113+i*31}" font-size="14">${i+1}. ${esc(r.name)}</text>`);
}
for(const o of p.openings){
  const x=X(o.center[0]),y=Y(o.center[2]),vertical=Math.abs(o.yaw)>1,span=o.asset.includes('double')?40:22;
  out.push(`<path d="M ${x-(vertical?0:span/2)} ${y-(vertical?span/2:0)} l ${vertical?0:span} ${vertical?span:0}" stroke="${o.window?'#2d87b2':'#f8f9fb'}" stroke-width="7"/>`);
}
const [a,b,c,d]=p.stairOpening;
out.push(`<rect x="${X(a)}" y="${Y(b)}" width="${(c-a)*22}" height="${(d-b)*22}" fill="#bbc5ce" stroke="#475663" stroke-width="2"/>`);
out.push(`<text x="${X(38.25)}" y="${Y(-6.25)+5}" text-anchor="middle" font-size="17" font-weight="700">19</text>`);
out.push(`<rect x="${X(37.5)}" y="${Y(-15)}" width="55" height="55" fill="#c3c9d8" stroke="#475663"/><text x="${X(38.75)}" y="${Y(-13.75)+4}" text-anchor="middle" font-size="11">LIFT</text>`);
out.push(`<rect x="${X(.3)}" y="${Y(-35)}" width="${4.7*22}" height="${7.5*22}" fill="#e0e6eb" stroke="#475663" stroke-width="2"/>`);
for(const s of p.stairs){
  const x=X(s.start[0]),z0=Y(s.start[2]),z1=Y(s.end[2]);
  out.push(`<rect x="${x-s.width*11}" y="${Math.min(z0,z1)}" width="${s.width*22}" height="${Math.abs(z1-z0)}" fill="#eff2f4" stroke="#647786"/>`);
  for(let i=1;i<8;i++)out.push(`<path d="M ${x-s.width*11} ${z0+(z1-z0)*i/8} h ${s.width*22}" stroke="#85949f"/>`);
  out.push(`<path d="M ${x} ${z0} V ${z1}" fill="none" stroke="#0e7986" stroke-width="3"/>`);
}
const route=[[43,-6.25],[36.25,-6.25],[36.25,-23.75],[18.75,-23.75],[18.75,-28.75],[3.75,-28.75]];
out.push(`<polyline points="${route.map(([x,z])=>X(x)+','+Y(z)).join(' ')}" fill="none" stroke="#0e7986" stroke-width="3" stroke-dasharray="7 5"/>`);
out.push('<text x="45" y="793" font-size="15">Dashed line: route between the two stairs. Blue wall marks: windows. Gaps: framed doorways.</text>',
  '<text x="45" y="821" font-size="14">Public stair: 2.2 m flights · west stair: 2.0 m flights · galleries: 2.5 m · lift reserved, not operational.</text>',
  '<text x="45" y="846" font-size="14">Both floors furnished. Physical doors and roof installed; lift remains a closed future reservation.</text></g></svg>');
const file=path.join(ROOT,'.sgpu/review/casino-upper-plan.svg');fs.writeFileSync(file,out.join('\n'));console.log(file);
