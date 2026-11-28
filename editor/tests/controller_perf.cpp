#include "editor_viewport.h"
#include <mmsystem.h>
#include <chrono>
#include <fstream>
#include <iostream>
#include <cmath>
int main(int argc,char**argv){
    if(argc<4)return 2;timeBeginPeriod(1);EditorDocument doc;if(!doc.load(argv[1]))return 2;EditorViewport viewport;if(!viewport.initHeadless(doc,argv[2],3024,1759)){std::cerr<<viewport.error();return 2;}
    auto*c=cJSON_GetObjectItemCaseSensitive(doc.scene,"camera");float eye[3],target[3];for(int k=0;k<3;k++){eye[k]=(float)cJSON_GetArrayItem(cJSON_GetObjectItemCaseSensitive(c,"position"),k)->valuedouble;target[k]=(float)cJSON_GetArrayItem(cJSON_GetObjectItemCaseSensitive(c,"target"),k)->valuedouble;}
    float dx=target[0]-eye[0],dy=target[1]-eye[1],dz=target[2]-eye[2],length=std::sqrt(dx*dx+dy*dy+dz*dz);viewport.setCamera(eye,std::atan2(dx,-dz)*57.2957795f,std::asin(dy/length)*57.2957795f);viewport.setMode(EditorMode::Build);
    using Clock=std::chrono::steady_clock;auto previous=Clock::now(),next=previous;const auto period=std::chrono::nanoseconds(16666667);
    auto pump=[&]{while(Clock::now()<next)Sleep(1);auto now=Clock::now();auto wanted=viewport.renderedFrames()+1;viewport.tick(std::chrono::duration<double>(now-previous).count());previous=now;next=std::max(next+period,now);while(viewport.renderedFrames()<wanted&&viewport.error().empty())Sleep(1);};
    auto loading=Clock::now();while(!viewport.controllerGrounded()&&std::chrono::duration<double>(Clock::now()-loading).count()<15&&viewport.error().empty())pump();for(int i=0;i<120&&viewport.error().empty();i++)pump();
    auto batches=viewport.controllerQueryBatches();double queries=viewport.controllerQuerySeconds();auto began=Clock::now();for(int i=0;i<180&&viewport.error().empty();i++)pump();double wall=std::chrono::duration<double>(Clock::now()-began).count();
    bool okay=viewport.controllerGrounded()&&viewport.controllerQueryBatches()==batches&&viewport.validationErrors()==0&&viewport.error().empty();
    std::ofstream report(argv[3]);report<<"{\"passed\":"<<(okay?"true":"false")<<",\"frames\":180,\"wallSeconds\":"<<wall<<",\"fps\":"<<180/wall<<",\"meanFrameMs\":"<<viewport.frameMilliseconds()<<",\"maxFrameMs\":"<<viewport.maxFrameMilliseconds()<<",\"gpuMs\":"<<viewport.gpuMilliseconds()<<",\"controllerMs\":"<<viewport.controllerMilliseconds()<<",\"queryBatches\":"<<viewport.controllerQueryBatches()-batches<<",\"querySeconds\":"<<viewport.controllerQuerySeconds()-queries<<",\"validationErrors\":"<<viewport.validationErrors()<<"}";report.close();
    std::cout<<"BUILD_IDLE_PERF passed="<<okay<<" fps="<<180/wall<<" mean_ms="<<viewport.frameMilliseconds()<<" max_ms="<<viewport.maxFrameMilliseconds()<<" gpu_ms="<<viewport.gpuMilliseconds()<<" query_batches="<<viewport.controllerQueryBatches()-batches<<" error="<<viewport.error()<<std::endl;viewport.shutdown();timeEndPeriod(1);return okay?0:1;
}
