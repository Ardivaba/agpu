#include "editor_pointer.h"
#include <cmath>
#include <cstdio>
#include <cstdlib>

namespace {
int checks=0;
void check(bool ok,const char* message){++checks;if(!ok){std::fprintf(stderr,"FAIL: %s\n",message);std::exit(1);}}
void near(float value,float expected,const char* message){check(std::abs(value-expected)<.001f,message);}
void zero(EditorPointerMotion::Delta d,const char* message){check(d.x==0&&d.y==0,message);}
constexpr EditorPointerMotion::Desktop desktop{0,0,3840,2160};
}

int main(){
    EditorPointerMotion motion;
    zero(motion.relative(900,900,1,100),"unlocked relative input ignored");
    zero(motion.absolute(40000,30000,1,desktop,100),"unlocked absolute input ignored");
    motion.begin(100);
    float totalX=0,totalY=0;
    for(uint32_t n=0;n<10000;++n){auto d=motion.relative(1,-1,1,100+n);totalX+=d.x;totalY+=d.y;}
    near(totalX,10000,"single-count relative motion preserves precision");near(totalY,-10000,"relative vertical precision");
    zero(motion.legacy(10000,10000,10100),"paired legacy messages never count raw motion twice");

    motion.begin(20000);
    zero(motion.absolute(10000,20000,1,desktop,20000),"first absolute position establishes a baseline");
    totalX=totalY=0;
    for(uint32_t n=1;n<=10000;++n){
        auto d=motion.absolute(10000+n,20000-n,1,desktop,20000+n);totalX+=d.x;totalY+=d.y;
        near(d.x,3840.f/65535,"one normalized horizontal unit retains fractional pixel precision");
        near(d.y,-2160.f/65535,"one normalized vertical unit retains fractional pixel precision");
        zero(motion.legacy(int(n*15),int(n*20),20000+n),"remote legacy echo ignored");
        zero(motion.absolute(10000+n,20000-n,1,desktop,20000+n),"repeated stationary absolute packet has zero motion");
    }
    check(std::abs(totalX-10000*3840.f/65535)<.1f,"long absolute stream has correct total, no feedback acceleration");
    check(std::abs(totalY+10000*2160.f/65535)<.1f,"long absolute stream vertical total");

    // Repeated Tab unlock/capture, with queued old packets and arbitrary cursor
    // locations. The first absolute point must never move camera or object.
    for(uint32_t cycle=0;cycle<500;++cycle){
        uint32_t t=40000+cycle*20;
        motion.end();
        zero(motion.absolute(65535,0,1,desktop,t),"cursor-mode absolute input ignored");
        zero(motion.relative(5000,-5000,1,t),"cursor-mode relative input ignored");
        motion.begin(t+2);
        zero(motion.absolute(0,65535,1,desktop,t+1),"queued absolute before capture ignored");
        zero(motion.relative(5000,-5000,1,t+1),"queued relative before capture ignored");
        int position=(cycle%2)?60000:1000;
        zero(motion.absolute(position,position,1,desktop,t+3),"capture baseline survives queued samples");
        auto d=motion.absolute(position+1,position-1,1,desktop,t+4);
        near(d.x,3840.f/65535,"tiny input works immediately after every transition");
        motion.reset(t+5); // rotate/scale starts or ends while capture persists
        zero(motion.absolute(65535,0,1,desktop,t+6),"object manipulation changes get fresh absolute baseline");
        auto r=motion.relative(1,-1,1,t+7);near(r.x,1,"source switch keeps independent relative delta");
        zero(motion.absolute(30000,30000,1,desktop,t+8),"relative-to-absolute switch gets fresh baseline");
    }

    motion.begin(60000);
    zero(motion.absolute(20000,20000,1,desktop,60000),"device one baseline");
    zero(motion.absolute(60000,60000,2,desktop,60001),"new device does not inherit other device's absolute position");
    near(motion.absolute(60001,60000,2,desktop,60002).x,3840.f/65535,"new device moves precisely");
    EditorPointerMotion::Desktop virtualDesktop{-1920,0,5760,2160};
    zero(motion.absolute(30000,30000,2,virtualDesktop,60003),"monitor coordinate space change rebaselines");
    near(motion.absolute(30001,30000,2,virtualDesktop,60004).x,5760.f/65535,"virtual desktop uses entire desktop dimensions");
    zero(motion.absolute(-1,0,2,virtualDesktop,60005),"malformed absolute packet ignored");
    zero(motion.absolute(40000,40000,2,virtualDesktop,60006),"malformed packet invalidates absolute baseline");
    zero(motion.absolute(1000,1000,2,virtualDesktop,60002),"out-of-order sample ignored");
    near(motion.absolute(40001,40000,2,virtualDesktop,60007).x,5760.f/65535,"old sample did not corrupt baseline");

    motion.begin(70000);
    zero(motion.legacy(123,789,70000),"legacy-only capture uses initial position as baseline");
    auto legacy=motion.legacy(124,788,70001);near(legacy.x,1,"legacy horizontal precise");near(legacy.y,-1,"legacy vertical precise");
    near(motion.relative(1,0,1,70002).x,1,"raw source takes over legacy");
    zero(motion.legacy(5000,5000,70003),"legacy stays suppressed after raw begins");
    motion.end();motion.reset(70004);
    zero(motion.relative(100,100,1,70005),"reset never accidentally recaptures pointer");

    motion.begin(0xfffffff0u);
    near(motion.relative(1,0,1,0xfffffff1u).x,1,"sample before timestamp wrap");
    near(motion.relative(1,0,1,4u).x,1,"timestamp wrap is accepted");
    zero(motion.relative(999,999,1,0xffffffe0u),"old packet across wrap ignored");
    std::printf("PASS: %d pointer checks (500 capture cycles, 10,000 absolute and relative samples)\n",checks);
}
