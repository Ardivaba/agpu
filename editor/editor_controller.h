#pragma once
#include <cstdint>
#include <functional>

enum class EditorNavigation { Walk, Fly };
struct EditorControllerInput {
    float forward=0, right=0, vertical=0;
    float lookYawDegrees=0, lookPitchDegrees=0;
    bool jump=false, run=false;
};
struct EditorControllerVector { float x=0,y=0,z=0; };
struct EditorControllerCast {
    EditorControllerVector origin, direction;
    float distance=0, radius=0;
};
struct EditorControllerHit {
    bool hit=false;
    float distance=0;
    EditorControllerVector normal;
    uint32_t entity=0;
};
using EditorControllerQueries=std::function<void(const EditorControllerCast*,uint32_t,EditorControllerHit*)>;

// Editor-owned navigation state: no windowing, renderer, gameplay input or scene
// serialization dependency. The host supplies collision queries against its world.
class EditorController {
public:
    struct Settings {
        float height=1.8f, radius=.3f, eyeHeight=1.62f;
        float walkSpeed=4.5f, runSpeed=8.f, flySpeed=12.f;
        float jumpSpeed=5.6f, gravity=18.f;
        float stepHeight=.32f, snapDistance=.18f, skin=.025f;
        float slopeDegrees=50.f;
    } settings;
    void teleportEye(EditorControllerVector eye,float yawDegrees,float pitchDegrees);
    void setNavigation(EditorNavigation mode);
    void invalidateSupport(); // the authored collision world changed
    void tick(double elapsed,const EditorControllerInput& input,const EditorControllerQueries& queries);
    EditorControllerVector eye() const;
    EditorControllerVector feet() const { return at; }
    float yaw() const { return yawDegrees; }
    float pitch() const { return pitchDegrees; }
    bool grounded() const { return onFloor; }
    EditorNavigation navigation() const { return navigationMode; }
private:
    EditorControllerVector at{};
    float yawDegrees=0,pitchDegrees=0,verticalSpeed=0;
    bool onFloor=false,jumpWasDown=false;
    EditorNavigation navigationMode=EditorNavigation::Walk;
    EditorControllerVector lastContactNormal{};
    EditorControllerHit sweep(EditorControllerVector position,EditorControllerVector movement,const EditorControllerQueries& queries) const;
    bool floor(EditorControllerVector position,float distance,const EditorControllerQueries& queries,EditorControllerVector& groundedAt) const;
    void walk(float dt,const EditorControllerInput& input,bool jump,const EditorControllerQueries& queries);
};
