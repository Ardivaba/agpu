#pragma once
#include "editor_document.h"
#include <array>

// Authoring existing SyntyLamp/PalmPropPart components requires no shader changes.
namespace EditorLights {
struct Settings {
    bool spot = false, active = true, nightOnly = false, shadows = true;
    uint32_t root = 0; // Zero: standalone. Otherwise an existing authored entity.
    std::array<float,3> position{0,2,0};
    // Parent-local units, before the parent's scale. Serialized PalmPropPart.Offset
    // is scaled because that runtime component applies rotation and translation only.
    std::array<float,3> offset{0,1,0};
    // Parent-local for attached spots; world direction for standalone spots.
    std::array<float,3> direction{0,-1,0};
    std::array<float,3> tint{1,.85f,.6f};
    float intensity = 6, range = 10, halfAngle = 35, sourceRadius = .16f, flicker = 0;
};
bool available(const EditorDocument&, std::string& reason);
bool isLight(const EditorDocument&, uint32_t id);
uint32_t selectedLight(const EditorDocument&, const std::vector<uint32_t>& selection);
bool read(const EditorDocument&, uint32_t id, Settings&, std::string& error);
uint32_t create(EditorDocument&, const Settings&, std::string& error);
bool update(EditorDocument&, uint32_t id, const Settings&, std::string& error);
// Call after authored transforms and before viewport.syncDocument(), under the
// originating operation's undo checkpoint. Idempotent; never creates checkpoints.
// Synchronizes only editor-managed attachments, leaving existing game lamps alone.
bool synchronizeAttachments(EditorDocument&, std::string& error);
}
