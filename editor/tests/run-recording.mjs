// Captures two owned test windows only; requires the coordinated GPU test slot.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),build=path.join(repo,'build/editor');
fs.mkdirSync(build,{recursive:true});const work=fs.mkdtempSync(path.join(build,'recording-test-'));
const exe=path.join(build,'recording-test.exe'),zig=path.join(repo,'.toolchain/zig/zig.exe');
const compiler=spawnSync(zig,['c++','-target','x86_64-windows-gnu','-std=c++17','-O2','-DNOMINMAX','-Ieditor','editor/tests/recording_test.cpp','editor/recording.cpp','-luser32','-lgdi32','-o',exe],{cwd:repo,stdio:'inherit',windowsHide:true});
assert.equal(compiler.status,0,'Recording module compile failed');
if(process.argv.includes('--compile-only')){console.log('Recorder compiled; no capture launched.');process.exit(0);}
const ffmpeg=path.join(repo,'.toolchain/ffmpeg/bin/ffmpeg.exe'),ffprobe=path.join(repo,'.toolchain/ffmpeg/bin/ffprobe.exe');
for(const preset of ['compact','high']){
    const video=path.join(work,preset+'.mp4');
    const test=spawnSync(exe,[repo,video,preset],{cwd:repo,stdio:'inherit',windowsHide:true,timeout:55000});assert.equal(test.status,0,'Recorder test failed: '+work);
    const probe=spawnSync(ffprobe,['-v','error','-show_streams','-show_format','-of','json',video],{encoding:'utf8',windowsHide:true});assert.equal(probe.status,0,probe.stderr);
    const metadata=JSON.parse(probe.stdout);fs.writeFileSync(path.join(work,preset+'.json'),JSON.stringify(metadata,null,2));
    assert.equal(metadata.streams.length,1,'Recording must not capture unrelated audio');const stream=metadata.streams[0];assert.equal(stream.codec_name,'h264');assert.equal(stream.width,640);assert.equal(stream.height,360);
    assert.equal(stream.r_frame_rate,preset==='compact'?'30/1':'60/1');assert(Number(metadata.format.duration)>=2.5);assert(Number(metadata.format.size)<8*1024*1024,'Short static clip is unexpectedly large');
    // Sample a source-color corner after the red test window covers the source.
    const decode=spawnSync(ffmpeg,['-v','error','-ss','2','-i',video,'-frames:v','1','-vf','format=rgb24,crop=1:1:20:20','-f','rawvideo','pipe:1'],{windowsHide:true,maxBuffer:1024*1024});assert.equal(decode.status,0,decode.stderr?.toString());
    const [r,g,b]=decode.stdout;assert(b>120&&g>50&&r<80,'Occluding red window leaked into the window-only capture');
    const thumb=spawnSync(ffmpeg,['-v','error','-ss','2','-i',video,'-frames:v','1','-y',path.join(work,preset+'.png')],{windowsHide:true});assert.equal(thumb.status,0);
    console.log(`${preset}: ${stream.width}x${stream.height} ${stream.r_frame_rate}, ${metadata.format.size} bytes, occlusion-safe`);
}
console.log('RECORDING_TEST: PASS; artifacts '+work);
