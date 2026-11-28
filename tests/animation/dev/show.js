const d=JSON.parse(require("fs").readFileSync(process.argv[2],"utf8")).filter(c=>c.type=="PoseProbe");
const f=v=>Array.isArray(v)?v.map(x=>x.toFixed(2)).join(","):(typeof v=="number"?v.toFixed(3):v);
for(const i of d.sort((a,b)=>a.Mode-b.Mode)) console.log(i.Mode, "T",f(i.T),"J",i.Joints,"len",f(i.Length),"sum",f(i.Sum),"head",f(i.Head),"foot",f(i.Foot),"tail",f(i.Tail),"root",f(i.Root), i.sgAnimDbg?("dbg "+i.sgAnimDbg.slice(0,1)):"");
