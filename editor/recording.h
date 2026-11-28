#pragma once
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <cstdint>
#include <memory>
#include <string>

enum class EditorRecordingPreset { Compact, High };
struct EditorRecordingStatus {
    bool recording = false; // Includes encoder startup; frames > 0 confirms capture.
    bool finalizing = false;
    uint64_t frames = 0, bytes = 0;
    double seconds = 0;
    std::string outputFile, encoder, error, message;
};

// Captures only this HWND through Windows.Graphics.Capture. Video-only;
// application/desktop audio is never implicitly recorded. UI-thread API.
class EditorRecording {
public:
    EditorRecording();
    ~EditorRecording();
    EditorRecording(const EditorRecording&) = delete;
    EditorRecording& operator=(const EditorRecording&) = delete;
    bool start(HWND window, const std::string& repo, const std::string& outputFile,
        EditorRecordingPreset preset = EditorRecordingPreset::Compact);
    void stop(); // Requests graceful MP4 finalization; returns immediately.
    void tick(); // Poll during normal UI updates, including while finalizing.
    const EditorRecordingStatus& status() const;
private:
    struct Impl;
    std::unique_ptr<Impl> impl;
};
