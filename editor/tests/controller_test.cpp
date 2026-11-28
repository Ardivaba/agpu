#include "editor_controller.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <iostream>
#include <vector>
#include <cstdlib>
using V=EditorControllerVector;
struct Box{V lo,hi;};
static void require(bool pass,const char*message){if(!pass){std::cerr<<"FAIL: "<<message<<'\n';std::exit(1);}}
static EditorControllerQueries world(std::vector<Box> boxes){return [boxes](const EditorControllerCast*casts,uint32_t count,EditorControllerHit*hits){for(uint32_t i=0;i<count;i++){
    hits[i]={};auto&c=casts[i];for(size_t b=0;b<boxes.size();b++){float enter=-1e20f,leave=1e20f;V n{};bool valid=true;float p[]={c.origin.x,c.origin.y,c.origin.z},d[]={c.direction.x,c.direction.y,c.direction.z},lo[]={boxes[b].lo.x-c.radius,boxes[b].lo.y-c.radius,boxes[b].lo.z-c.radius},hi[]={boxes[b].hi.x+c.radius,boxes[b].hi.y+c.radius,boxes[b].hi.z+c.radius};
        for(int k=0;k<3;k++){if(std::abs(d[k])<1e-7f){if(p[k]<lo[k]||p[k]>hi[k])valid=false;continue;}float a=(lo[k]-p[k])/d[k],z=(hi[k]-p[k])/d[k],sign=-1;if(a>z){std::swap(a,z);sign=1;}if(a>enter){enter=a;n={};(&n.x)[k]=sign;}leave=std::min(leave,z);}
        if(valid&&enter<=leave&&leave>=0&&enter>=-1e-5f&&enter<=c.distance&&(!hits[i].hit||enter<hits[i].distance))hits[i]={true,std::max(0.f,enter),n,(uint32_t)b+1};
    }
}};}
static void frames(EditorController&c,int count,EditorControllerInput input,const EditorControllerQueries&q){for(int i=0;i<count;i++)c.tick(1.0/60,input,q);}
int main(){
    Box ground{{-100,-10,-100},{100,0,100}};auto floor=world({ground});EditorController c;c.teleportEye({0,4,0},0,0);frames(c,120,{},floor);require(c.grounded()&&std::abs(c.feet().y)<.01f,"fall and floor snap");
    int batches=0;EditorControllerQueries measured=[&](auto*casts,uint32_t count,auto*hits){batches++;floor(casts,count,hits);};frames(c,120,{},measured);require(batches==0,"stationary grounded controller performs no queries");
    EditorControllerInput budgetMove;budgetMove.forward=1;frames(c,60,budgetMove,measured);require(batches==60,"ordinary walking uses one collision batch per frame");c.teleportEye({0,1.62f,0},0,0);frames(c,2,{},floor);
    EditorControllerInput move;move.forward=1;frames(c,60,move,floor);require(c.feet().z<-4.4f,"walk speed");
    auto doorway=world({ground,{{-20,0,-2.1f},{20,3,-2.f}}});c.teleportEye({0,1.62f,0},0,0);frames(c,60,move,doorway);require(c.feet().z>-1.71f&&c.feet().z<-1.5f,"closed door collision");move.right=1;frames(c,45,move,doorway);require(c.feet().x>2&&c.feet().z>-1.71f,"slide along closed door/wall");
    c.teleportEye({0,1.62f,0},0,0);frames(c,2,{},floor);EditorControllerInput jump;jump.jump=true;float peak=0;for(int i=0;i<120;i++){c.tick(1.0/60,jump,floor);peak=std::max(peak,c.feet().y);}require(peak>.7f&&c.grounded()&&std::abs(c.feet().y)<.01f,"jump, land and no auto-repeat while held");
    auto ceiling=world({ground,{{-10,2.3f,-10},{10,3,10}}});c.teleportEye({0,1.62f,0},0,0);frames(c,2,{},ceiling);peak=0;for(int i=0;i<60;i++){c.tick(1.0/60,jump,ceiling);peak=std::max(peak,c.feet().y);}require(peak>.1f&&peak<.51f&&c.grounded(),"head collision stops jump");
    auto stairs=world({ground,{{-2,0,-1.8f},{2,.2f,-1}},{{-2,0,-2.6f},{2,.4f,-1.8f}},{{-2,0,-5},{2,.6f,-2.6f}}});move.right=0;c.teleportEye({0,1.62f,0},0,0);frames(c,45,move,stairs);require(c.feet().z<-3&&std::abs(c.feet().y-.6f)<.02f,"climb three human-sized stairs");
    auto ledge=world({ground,{{-2,0,-3},{2,.8f,-1}}});c.teleportEye({0,1.62f,0},0,0);frames(c,50,move,ledge);require(c.feet().z>-.71f&&c.feet().y<.05f,"reject step above configured height");
    int queries=0;c.setNavigation(EditorNavigation::Fly);EditorControllerInput fly;fly.forward=1;fly.vertical=1;c.tick(.25,fly,[&](auto*,auto,auto*){queries++;});require(queries==0&&c.feet().y>1,"fly mode ignores collision and ascends");
    c.setNavigation(EditorNavigation::Walk);require(!c.grounded(),"walk resumes gravity after fly");
    std::cout<<"EDITOR_CONTROLLER_TEST: PASS (grounding, walk, door/wall slide, jump, ceiling, stairs, tall-step rejection, fly)\n";
}
