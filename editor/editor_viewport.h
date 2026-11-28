#pragma once
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <array>
#include <cstdint>
#include <functional>
#include <string>
#include <vector>
#include "editor_document.h"
#include "editor_controller.h"

enum class EditorMode { Edit, Walk, Play, Build };
enum class EditorTool { Move, Rotate, Scale };

struct EditorMarkerCandidate {
    uint32_t id = 0;
    std::array<float,3> position{};
    uint32_t attachedTo = 0;
};

// CPU authoring controls around the actual native Vulkan game renderer.
// init is asynchronous; call tick every UI frame, even while the child is hidden.
struct EditorViewport {
    EditorViewport();
    ~EditorViewport();
    bool init(HWND parent, EditorDocument& document, const std::string& repo, bool validation = false);
    bool initHeadless(EditorDocument& document, const std::string& repo, int width = 1280, int height = 720);
    void shutdown();
    void setRect(int x, int y, int width, int height, bool visible = true);
    void tick(double dt);
    bool ready() const;
    bool loading() const;
    std::string status() const;
    std::string error() const;
    void focus(const std::vector<uint32_t>& ids);
    void focusSelection();
    void syncDocument(); // incremental transforms/properties; structural changes replace scene data
    void setMode(EditorMode mode);
    void setNight(bool night);
    void setPlayerControl(bool captured);
    // Receives decoded relative/absolute pointer motion before the camera.
    // Return true when an active object manipulation consumes the delta.
    void setPointerDeltaHandler(std::function<bool(float,float)> handler);
    void resetPointerMotion(); // discard old samples/baselines across tool changes
    bool playerControl() const;
    void setControllerInput(const EditorControllerInput& input);
    void clearControllerInput();
    void setNavigation(EditorNavigation mode);
    EditorNavigation navigation() const;
    bool controllerGrounded() const;
    uint64_t controllerQueryBatches() const;
    double controllerQuerySeconds() const;
    double controllerMilliseconds() const;
    uint32_t pickEntity(int pixelX, int pixelY);
    // At most 64 candidates and 10 batched queries/second. Unverified, moved or
    // stale markers stay hidden. Caller projects and limits nearby candidates.
    std::vector<uint32_t> visibleMarkerIdsAsync(const std::vector<EditorMarkerCandidate>& candidates);
    void previewTransforms(const std::vector<EditorDocument::Transform>& transforms);
    void clearTransformPreview(); // restore current authored poses; colliders change only on document commit
    bool gizmoDragging() const;
    bool cancelGizmoDrag();
    bool entityBounds(uint32_t id, float minimum[3], float maximum[3]) const;
    bool selectionSurfaceRay(const float origin[3], const float direction[3], float distance, float point[3], float normal[3]);
    bool selectionSurfaceAt(int pixelX, int pixelY, float point[3], float normal[3], bool synchronous = false);
    void setPaused(bool paused);
    void step();
    void releaseMouse();
    bool screenshot(const std::string& path);
    std::string runtimeScene();
    bool applySelectedRuntimeTransforms();
    bool dropSelection(float burial = 0);
    bool surfaceAt(int pixelX, int pixelY, float position[3], float normal[3], uint32_t* hitEntity = nullptr);
    bool surfaceAtAsync(int pixelX, int pixelY, float position[3], float normal[3]); // latest completed preview; never waits for a GPU frame
    bool centerSurface(float position[3], float normal[3]);
    void placeSelectionAtCursor(int pixelX, int pixelY, float burial = 0, bool alignNormal = false);
    void previewBounds(const float position[3], const float minimum[3], const float maximum[3], float yawDegrees, float scale = 1.f, bool valid = true);
    void previewBounds(const float position[3], const float minimum[3], const float maximum[3], const float quaternion[4], float scale = 1.f, bool valid = true);
    void clearPreview();
    void previewLightMarker(const float position[3], const float direction[3], float range, float halfAngleDegrees, bool spot);
    void clearLightMarker();
    void previewAsset(const std::string& key, const std::string& partsJson, const float position[3], const float quaternion[4], const float scale[3], bool valid = true);
    void setCamera(const float position[3], float yawDegrees, float pitchDegrees);
    void camera(float position[3], float& yawDegrees, float& pitchDegrees) const;
    bool worldToScreen(const float position[3], float& pixelX, float& pixelY) const;
    HWND hwnd() const;
    uint32_t validationErrors() const;
    double gpuMilliseconds() const;
    uint64_t frames() const;
    uint64_t renderedFrames() const; // completed renders, including paused frames
    double renderSeconds() const; // measured time spent in worker render calls
    double frameMilliseconds() const; // mean of last 120 completion intervals
    double maxFrameMilliseconds() const;

    std::vector<uint32_t> selection;
    std::vector<uint32_t> hoverSelection; // candidate selection, independent yellow outline
    EditorMode mode = EditorMode::Edit;
    EditorTool tool = EditorTool::Move;
    bool localAxes = false, snapping = true, night = false, paused = false;
    float moveSnap = .25f, angleSnap = 15.f, scaleSnap = .1f, flySpeed = 12.f;
    bool selectAssembly = false;
    bool placing = false;
    bool builderEnabled = true;
    // Build host owns selection/shortcuts; released-cursor clicks operate handles only.
    bool buildGizmos = false;
private:
    struct Impl;
    Impl* impl;
};
