#pragma once
#include "editor_document.h"
#include <string>
#include <vector>
#include <cstdint>

enum class EditorMountMode { Auto, Floor, Wall, Ceiling };
// The model's visible front, pointing away from its backing surface.
enum class EditorMountAxis { Auto, PositiveZ, NegativeZ, PositiveX, NegativeX, PositiveY, NegativeY };
struct EditorPlacementPose {
    float position[3]={0,0,0}, rotation[4]={0,0,0,1}, scale[3]={1,1,1};
    EditorMountMode mountMode=EditorMountMode::Floor;
    EditorMountAxis mountAxis=EditorMountAxis::PositiveZ;
};

struct EditorAsset {
    std::string id, name, pack, category, source, thumbnailPath, sourceAssetId;
    float min[3] = {-.5f,0,-.5f}, max[3] = {.5f,1,.5f};
    bool imported = false, favorite = false;
    std::string partsJson;
    EditorMountAxis mountAxis=EditorMountAxis::PositiveZ;
};
struct EditorAssets {
    std::vector<EditorAsset> items;
    uint64_t revision = 0;
    std::string error, status, projectDir, repoDir;
    bool load(const std::string& projectDirectory, const std::string& repositoryDirectory);
    // point is the supporting surface, model's lower bounds are subtracted;
    // burial > 0 sinks roots. physics: 0 none, 1 static, 2 dynamic.
    std::vector<uint32_t> place(EditorDocument& doc, size_t index, const float point[3],
        float yawDegrees=0, float uniformScale=1, float burial=0, int physics=1);
    // Auto chooses floor/wall/ceiling from the hit normal. Wall yaw rotates in the
    // mounting plane; zero keeps the model upright. Floor/ceiling keep world up.
    // Gap moves out of the surface; positive burial moves into it. Metres, Y up.
    bool calculateSurfacePose(size_t index, const float point[3], const float normal[3],
        EditorPlacementPose& pose, float yawDegrees=0, float uniformScale=1,
        float gap=.003f, float burial=0, EditorMountMode mode=EditorMountMode::Auto,
        EditorMountAxis frontAxis=EditorMountAxis::Auto);
    std::vector<uint32_t> placeSurface(EditorDocument& doc, size_t index,
        const float point[3], const float normal[3], float yawDegrees=0,
        float uniformScale=1, float gap=.003f, float burial=0, int physics=1,
        EditorMountMode mode=EditorMountMode::Auto, EditorMountAxis frontAxis=EditorMountAxis::Auto);
    // Commit an exact preview pose, including arbitrary quaternion and scale.
    std::vector<uint32_t> placePose(EditorDocument& doc, size_t index,
        const EditorPlacementPose& pose, int physics=1);
    bool replace(EditorDocument& doc, uint32_t entity, size_t index);
    void favorite(size_t index, bool value);
    void requestThumbnail(size_t index);
    void requestImport(size_t index);
    bool importPending(const std::string& sourceAssetId) const;
    void tick();
    void shutdown();
private:
    void* worker = nullptr;
    std::vector<std::string> thumbnails;
    void saveFavorites();
};
