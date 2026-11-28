#!/usr/bin/env node
// CPU allocation/lifetime stress using the allocator function extracted from the actual native source.
// --legacy-source PATH proves the previous one-pass ring runs out at uniform allocation 141.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), native = path.resolve(here, '../..');
const option = name => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const legacySource = option('--legacy-source');
const out = path.resolve(option('--out') || path.join(native, 'tests/out/uploadring'));
fs.mkdirSync(out, { recursive: true });
const sourcePath = legacySource ? path.resolve(legacySource) : path.join(native, 'src/game/frame.c');
const source = fs.readFileSync(sourcePath, 'utf8');
const start = source.indexOf('static VkDeviceSize upload_alloc('), end = source.indexOf('\nstatic void fill_date(', start);
assert(start >= 0 && end > start);
const allocator = source.slice(start, end);
const legacy = !!legacySource;
const prefix = String.raw`
#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#undef assert
#define assert(expr) do { if (!(expr)) { fprintf(stderr,"CHECK FAILED line %d: %s\n",__LINE__,#expr); abort(); } } while(0)
typedef uint64_t VkDeviceSize;
typedef int sg_result;
#define SG_OK 0
#define SG_ERROR -1
#define SG_LOG_ERROR 2
#define VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT 1
#define SG_MEM_UPLOAD 1
typedef struct sg_buffer { VkDeviceSize size; void* mapped; unsigned serial; } sg_buffer;
typedef struct upload_chunk { sg_buffer buffer; VkDeviceSize used; struct upload_chunk* next; } upload_chunk;
typedef struct ring_slot { sg_buffer upload; VkDeviceSize upload_used; upload_chunk* upload_chunks; upload_chunk* upload_current; sg_result upload_error; } ring_slot;
typedef struct sg_game { void* ctx; } sg_game;
static unsigned creates, destroys, errors, fail_create;
static bool unmapped;
static sg_result sg_fail(sg_result value, const char* text, ...) { (void)text; return value; }
static const char* sg_last_error(void) { return "injected allocation failure"; }
static void sg_log(void* ctx, int level, const char* text, ...) { (void)ctx; (void)level; (void)text; errors++; }
static sg_result sg_buffer_create(void* ctx, VkDeviceSize size, int usage, int kind, sg_buffer* out) {
    (void)ctx; (void)usage; (void)kind; memset(out, 0, sizeof *out);
    if (fail_create && creates + 1 == fail_create) return SG_ERROR;
    out->size = size; out->serial = ++creates; out->mapped = unmapped ? NULL : calloc(1, (size_t)size);
    assert(unmapped || out->mapped); return SG_OK;
}
static void sg_buffer_destroy(void* ctx, sg_buffer* buffer) { (void)ctx; if(buffer->serial) destroys++; free(buffer->mapped); memset(buffer,0,sizeof *buffer); }
`;
const legacyMain = String.raw`
int main(void) {
    sg_game game = {0}; ring_slot slot = {0};
    const uint64_t size = 2 * 65 * 256 + 3 * 1024 + 3 * (16384 + 256) + 1024;
    assert(sg_buffer_create(NULL,size,1,1,&slot.upload)==SG_OK);
    void* pointer;
    for(int i=0;i<3;i++) upload_alloc(&game,&slot,768,256,&pointer);
    for(int i=0;i<3;i++) upload_alloc(&game,&slot,16384,256,&pointer);
    unsigned good=0; for(unsigned i=0;i<164;i++){upload_alloc(&game,&slot,208,256,&pointer);if(pointer)good++;}
    assert(size==87296 && good==140);
    printf("LEGACY_REPRO {\"capacity\":%llu,\"validUniforms\":%u,\"lostUniforms\":%u,\"firstLost\":141}\n",(unsigned long long)size,good,164-good);
    sg_buffer_destroy(NULL,&slot.upload); return 0;
}
`;
const fixedMain = String.raw`
typedef struct saved { sg_buffer* buffer; unsigned serial; VkDeviceSize offset, bytes; unsigned char fill; } saved;
static void reset(ring_slot* slot) {
    slot->upload_used=0; slot->upload_current=NULL; slot->upload_error=SG_OK;
    for(upload_chunk* c=slot->upload_chunks;c;c=c->next)c->used=0;
}
static void release(ring_slot* slot) {
    sg_buffer_destroy(NULL,&slot->upload);
    for(upload_chunk* c=slot->upload_chunks;c;){upload_chunk* next=c->next;sg_buffer_destroy(NULL,&c->buffer);free(c);c=next;}
}
int main(void) {
    sg_game game={0}; ring_slot slots[3]={0}; saved records[10000]; unsigned verified=0;
    for(int i=0;i<3;i++)assert(sg_buffer_create(NULL,87296,1,1,&slots[i].upload)==SG_OK);
    const unsigned ticks[]={0,1,3,4,64,1,64,4,3,64,1,0,64,4,64,64,64,64};
    unsigned stableCreates=0;
    for(unsigned frame=0;frame<sizeof ticks/sizeof ticks[0];frame++){
        ring_slot* slot=&slots[frame%3]; reset(slot); unsigned n=0;
        // Input copies and uniforms must receive their own actual backing buffer and immutable offset.
        unsigned requests=6+24*ticks[frame]+68;
        for(unsigned i=0;i<requests;i++){
            VkDeviceSize bytes=i<3?768:i<6?16384:208;sg_buffer* buffer;void* pointer;
            VkDeviceSize at=upload_alloc(&game,slot,bytes,256,&buffer,&pointer);
            assert(pointer && buffer && !slot->upload_error && at%256==0 && at+bytes<=buffer->size);
            unsigned char fill=(unsigned char)(1+(i+frame*37)%251);memset(pointer,fill,(size_t)bytes);
            records[n++]=(saved){buffer,buffer->serial,at,bytes,fill};
        }
        // All prior descriptor targets stay alive, at stable addresses, after later chunk allocations.
        for(unsigned i=0;i<n;i++){
            saved* r=&records[i];assert(r->buffer->serial==r->serial);
            unsigned char* pointer=(unsigned char*)r->buffer->mapped+r->offset;
            for(VkDeviceSize j=0;j<r->bytes;j++)assert(pointer[j]==r->fill);
            verified++;
        }
        assert(destroys==0);
        if(frame==14)stableCreates=creates;
        if(frame>14)assert(creates==stableCreates); // all slots have seen the peak; later frames reuse it.
    }
    ring_slot failure={0};assert(sg_buffer_create(NULL,256,1,1,&failure.upload)==SG_OK);
    sg_buffer* buffer;void* pointer;upload_alloc(&game,&failure,208,256,&buffer,&pointer);assert(pointer);
    fail_create=creates+1;unsigned before=creates;
    upload_alloc(&game,&failure,208,256,&buffer,&pointer);assert(!pointer && !buffer && failure.upload_error==SG_ERROR && errors==1);
    upload_alloc(&game,&failure,208,256,&buffer,&pointer);assert(!pointer && creates==before && errors==1);
    fail_create=0;release(&failure);
    ring_slot mapfail={0};assert(sg_buffer_create(NULL,256,1,1,&mapfail.upload)==SG_OK);
    upload_alloc(&game,&mapfail,208,256,&buffer,&pointer);unmapped=true;
    upload_alloc(&game,&mapfail,208,256,&buffer,&pointer);assert(!pointer && !buffer && mapfail.upload_error==SG_ERROR && errors==2);unmapped=false;
    release(&mapfail);
    for(int i=0;i<3;i++)release(&slots[i]);assert(creates==destroys);
    printf("UPLOAD_ALLOCATOR_PASS {\"verifiedRecords\":%u,\"frames\":18,\"slots\":3,\"bufferCreates\":%u,\"bufferDestroys\":%u,\"injectedFailures\":2}\n",verified,creates,destroys);
    return 0;
}
`;
const stem=legacy?'legacy':'allocator', c=path.join(out,stem+'.c'), exe=path.join(out,stem+'.exe');
fs.writeFileSync(c,prefix+allocator+(legacy?legacyMain:fixedMain));
const zig=path.join(native,'.toolchain/zig/zig.exe');
fs.writeFileSync(path.join(out,stem+'.log'),'');
for(const [command,args] of [[zig,['cc','-std=c11','-O1','-g','-o',exe,c]],[exe,[]]]){
    const r=spawnSync(command,args,{windowsHide:true,encoding:'utf8',timeout:120000});
    fs.appendFileSync(path.join(out,stem+'.log'),(r.stdout||'')+(r.stderr||''));
    assert.equal(r.status,0,r.error?.message||r.stdout+r.stderr);process.stdout.write(r.stdout||'');
}
