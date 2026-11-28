#pragma once
#include <cstdint>
#include <string>
#include <vector>
#include "cJSON.h"

struct EditorDocument {
    cJSON* scene = nullptr;
    std::string projectPath, projectDir, layerPath, error;
    std::vector<std::string> conflicts;
    bool dirty = false;
    uint64_t revision = 0;
    EditorDocument();
    ~EditorDocument();
    bool load(const std::string& project);
    bool save();
    bool saveAs(const std::string& layer); // Export only; does not switch the project's layer or mark it saved.
    bool resolveConflictsUseGenerated(); // Archives the original layer; accepts skipped generated values.
    void checkpoint(const std::string& label);
    bool undo();
    bool redo();
    std::string undoLabel() const;
    std::string redoLabel() const;
    cJSON* find(uint32_t id) const;
    std::string serialize() const;
    void changed();
    uint32_t add(cJSON* entity); // takes ownership, assigns fresh persistent identity
    bool remove(uint32_t id);
    std::vector<uint32_t> duplicate(const std::vector<uint32_t>& ids);
    std::vector<uint32_t> assembly(uint32_t id) const;
    std::vector<uint32_t> externalReferencers(const std::vector<uint32_t>& ids) const;
    void setTransform(uint32_t id, const float* position, const float* rotation, const float* scale);
    struct Transform {
        uint32_t id;
        std::vector<float> position, rotation, scale; // Empty fields retain their authored value.
    };
    bool setTransforms(const std::vector<Transform>& transforms); // Atomic across the complete selection.
    bool applyRuntimeTransforms(const char* runtimeJson, const std::vector<uint32_t>& ids);
private:
    struct Impl;
    Impl* impl;
    std::string serializeLayer() const;
};

inline const char* edString(const cJSON* o, const char* key, const char* fallback = "") {
    auto* v = cJSON_GetObjectItemCaseSensitive(o, key);
    return cJSON_IsString(v) ? v->valuestring : fallback;
}
inline double edNumber(const cJSON* o, const char* key, double fallback = 0) {
    auto* v = cJSON_GetObjectItemCaseSensitive(o, key);
    return cJSON_IsNumber(v) ? v->valuedouble : fallback;
}
