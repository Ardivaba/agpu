/* Original-input polling must detect edits without reading/parsing their contents or launching a compiler. */
#include "components/comp_gsharp.h"

static void test_source_stamp(void)
{
    printf("component source metadata\n");
    char root[1200], project[1300], code[1400], sub[1450], a[1500], b[1500], config[1500];
    snprintf(root, sizeof root, "%s/source-stamp", g_out); CreateDirectoryA(root, NULL);
    snprintf(project, sizeof project, "%s/project", root); CreateDirectoryA(project, NULL);
    snprintf(code, sizeof code, "%s/Code", project); CreateDirectoryA(code, NULL);
    snprintf(sub, sizeof sub, "%s/Nested", code); CreateDirectoryA(sub, NULL);
    snprintf(a, sizeof a, "%s/A.gs", code); write_text(a, "not valid GPU#; polling must not parse me\n");
    snprintf(b, sizeof b, "%s/Helper.glsl", sub); write_text(b, "not valid GLSL either\n");
    uint64_t base = 0, value = 0;
    CHECK(comp_source_stamp(code, "Code/", &base) && comp_source_stamp(code, "Code/", &value) && base == value,
          "unchanged original inputs have a stable metadata stamp (invalid source is not compiled)");

    Sleep(20); write_text(a, "not valid GPU#; polling must not parse ME\n");
    CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "same-size source save changes the stamp"); base = value;
    WIN32_FILE_ATTRIBUTE_DATA attributes; GetFileAttributesExA(a, GetFileExInfoStandard, &attributes);
    write_text(a, "larger invalid source with a deliberately preserved last-write timestamp\n");
    HANDLE file = CreateFileA(a, FILE_WRITE_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, 0, NULL);
    CHECK(file != INVALID_HANDLE_VALUE && SetFileTime(file, NULL, NULL, &attributes.ftLastWriteTime), "preserve last-write time for size-only edit");
    if (file != INVALID_HANDLE_VALUE) CloseHandle(file);
    CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "file size detects an edit with preserved mtime"); base = value;

    char added[1500], renamed[1500];
    snprintf(added, sizeof added, "%s/Added.gs", sub); write_text(added, "new source");
    CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "nested source addition is detected"); base = value;
    snprintf(renamed, sizeof renamed, "%s/Renamed.gs", sub); CHECK(MoveFileA(added, renamed), "rename test source");
    CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "source rename is detected even with identical bytes and metadata"); base = value;
    CHECK(DeleteFileA(renamed), "delete test source");
    CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "source removal is detected"); base = value;
    Sleep(20); write_text(b, "changed helper include\n");
    CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "GLSL include edits are detected"); base = value;

    snprintf(added, sizeof added, "%s/notes.txt", code); write_text(added, "not a shader");
    char hidden[1450]; snprintf(hidden, sizeof hidden, "%s/.generated", code); CreateDirectoryA(hidden, NULL);
    snprintf(added, sizeof added, "%s/Cache.glsl", hidden); write_text(added, "generated output is not an original input");
    CHECK(comp_source_stamp(code, "Code/", &value) && value == base, "non-source files and hidden generated directories are ignored");

    const char* settings[] = { "project.json", "ProjectSettings/Input.config", "../ProjectSettings/Input.config" };
    char settings_dir[1450]; snprintf(settings_dir, sizeof settings_dir, "%s/ProjectSettings", project); CreateDirectoryA(settings_dir, NULL);
    snprintf(settings_dir, sizeof settings_dir, "%s/ProjectSettings", root); CreateDirectoryA(settings_dir, NULL);
    for (int i = 0; i < 3; i++) {
        snprintf(config, sizeof config, "%s/%s", project, settings[i]); write_text(config, "{}\n");
        CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "settings creation detected: %s", settings[i]); base = value;
        Sleep(20); write_text(config, "{\"changed\":true}\n");
        CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "settings edit detected: %s", settings[i]); base = value;
        CHECK(DeleteFileA(config), "remove test settings: %s", settings[i]);
        CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "settings removal detected: %s", settings[i]); base = value;
    }

    char compiler[1450], executable[1500], assembly[1500], old_gsc[2048];
    snprintf(old_gsc, sizeof old_gsc, "%s", getenv("SGPU_GSC") ? getenv("SGPU_GSC") : "");
    snprintf(compiler, sizeof compiler, "%s/fake-compiler", root); CreateDirectoryA(compiler, NULL);
    snprintf(executable, sizeof executable, "%s/gsc.exe", compiler); write_text(executable, "not executable: metadata polling must never launch it");
    _putenv_s("SGPU_GSC", executable);
    CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "resolved compiler executable identity is tracked without launching it"); base = value;
    snprintf(assembly, sizeof assembly, "%s/GSharp.Api.dll", compiler); write_text(assembly, "fake API assembly");
    CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "compiler assembly appearance is tracked"); base = value;
    Sleep(20); write_text(assembly, "new fake API assembly");
    CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "compiler assembly edits are tracked"); base = value;
    Sleep(20); write_text(executable, "new fake compiler executable");
    CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "compiler executable edits are tracked"); base = value;
    char alternate[1450], alternate_exe[1500], alternate_api[1500];
    snprintf(alternate, sizeof alternate, "%s/alternate-compiler", root); CreateDirectoryA(alternate, NULL);
    snprintf(alternate_exe, sizeof alternate_exe, "%s/gsc.exe", alternate);
    snprintf(alternate_api, sizeof alternate_api, "%s/GSharp.Api.dll", alternate);
    CHECK(CopyFileA(executable, alternate_exe, FALSE) && CopyFileA(assembly, alternate_api, FALSE), "copy compiler with identical bytes and last-write times");
    _putenv_s("SGPU_GSC", alternate_exe);
    CHECK(comp_source_stamp(code, "Code/", &value) && value != base, "switching the resolved compiler path changes its identity");
    _putenv_s("SGPU_GSC", old_gsc);
    snprintf(added, sizeof added, "%s/missing-source-directory", root);
    CHECK(!comp_source_stamp(added, "Code/", &value), "inaccessible source directory requests full-discovery fallback");
}
