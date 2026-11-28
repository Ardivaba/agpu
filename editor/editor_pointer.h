#pragma once
#include <cstdint>

// Motion decoding shared by camera and object manipulation. Absolute devices
// (including remote desktops) report positions, never relative mouse counts.
// This class has no cursor-warp mechanism: generated warps must not feed back
// through a remote absolute stream as new user motion.
class EditorPointerMotion {
public:
    struct Delta { float x=0, y=0; };
    struct Desktop {
        int x=0, y=0, width=1, height=1;
        bool operator==(const Desktop& b) const { return x==b.x&&y==b.y&&width==b.width&&height==b.height; }
    };
    void begin(uint32_t time) { active_=true; reset(time); }
    void end() { active_=false; source_=Source::None; rawSeen_=false; }
    void reset(uint32_t time) { since_=time; lastTime_=time; source_=Source::None; rawSeen_=false; }
    bool active() const { return active_; }
    bool rawSeen() const { return rawSeen_; }
    Delta relative(int x,int y,uintptr_t device,uint32_t time) {
        if(!accept(time))return {};
        rawSeen_=true;source_=Source::Relative;device_=device;
        return {float(x),float(y)};
    }
    Delta absolute(int x,int y,uintptr_t device,Desktop desktop,uint32_t time) {
        if(!accept(time))return {};
        rawSeen_=true;
        if(x<0||x>65535||y<0||y>65535||desktop.width<1||desktop.height<1){source_=Source::None;return {};}
        bool continuous=source_==Source::Absolute&&device_==device&&desktop_==desktop;
        Delta d{};
        if(continuous){d.x=float(double(x-lastX_)*double(desktop.width)/65535.0);d.y=float(double(y-lastY_)*double(desktop.height)/65535.0);}
        source_=Source::Absolute;device_=device;desktop_=desktop;lastX_=x;lastY_=y;
        return d;
    }
    // Legacy input is a fallback for environments that send no RAWINPUT. Once
    // either raw source is seen, its paired WM_MOUSEMOVE must never count twice.
    Delta legacy(int x,int y,uint32_t time) {
        if(!accept(time)||rawSeen_)return {};
        Delta d{};if(source_==Source::Legacy)d={float(x-lastX_),float(y-lastY_)};
        source_=Source::Legacy;lastX_=x;lastY_=y;return d;
    }
private:
    enum class Source { None,Relative,Absolute,Legacy };
    bool accept(uint32_t time) {
        if(!active_||int32_t(time-since_)<0||int32_t(time-lastTime_)<0)return false;
        lastTime_=time;return true;
    }
    bool active_=false,rawSeen_=false;
    Source source_=Source::None;
    uint32_t since_=0,lastTime_=0;
    uintptr_t device_=0;
    Desktop desktop_{};
    int lastX_=0,lastY_=0;
};
