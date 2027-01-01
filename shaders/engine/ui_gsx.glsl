/* The GSX trees' layout and paint as the engine's own passes (src/ui/ui_module.c), for components compiled with
   SG_GSX_DEFERRED (project.json "sgpu": {"ui": {"deferred": true}}): such a component only builds its tree and leaves a
   request in its arena (sgGsxMount); none of the layout or the paint is in its program, so a screen's program stays
   small however much the runtime grows, and compiles in the time its own code takes.
     pass 0  layout: a thread an arena that asked this frame; leaves the records and runs its paint needs
     pass 1  reserve: one thread gives each its records and runs, in the order the mounts were asked for (the draw order)
     pass 2  paint and hit test: a thread an arena; the hot element goes back to the kit's context for the next frame
   Keyboard navigation and text fields are the immediate path's: a deferred tree takes the pointer only. */
#extension GL_GOOGLE_include_directive : require
layout(local_size_x = 1) in;

#define SG_GSX_ENGINE 1
#define SG_UI_BINDING 0
#include "ui_gsx_host.glsl"
#include "sgpu_gsx.glsl"

bool sgGsxAsked_(uint at) { return sg_ui[at] != 0u && sg_ui[at + SG_GSX_A_REQ] == sg_ui[SG_UI_FRAME]; }

void sgGsxTake_(uint at)
{
    uint q = at + SG_GSX_A_REQ;
    _sgGsxArena = at;
    _sgGsxSlotBase = at + SG_GSX_HEAD;
    _sgGsxNodeBase = _sgGsxSlotBase + SG_GSX_SLOTS * SG_GSX_SLOT_WORDS;
    _sgGsxTextBase = _sgGsxNodeBase + (SG_GSX_NODES + 1u) * SG_GSX_NODE_WORDS;
    _sgGsxLimit = SG_GSX_NODES;
    _sgGsxFrame = sg_ui[SG_UI_FRAME];
    _sgGsxBuiltA = sg_ui[q + 7u]; _sgGsxBuiltB = sg_ui[q + 8u]; _sgGsxFull = sg_ui[q + 9u];
    uint flags = sg_ui[q + 18u];
    _sgUi.on = true; _sgUi.ctx = sg_ui[q + 11u]; _sgUi.panel = sg_ui[q + 12u]; _sgUi.scale = sgUiF_(q + 13u);
    _sgUi.size = vec2(sgUiF_(q + 14u), sgUiF_(q + 15u));
    _sgUi.mouse = vec2(sgUiF_(q + 16u), sgUiF_(q + 17u));
    _sgUi.mouseOk = (flags & 1u) != 0u; _sgUi.down = (flags & 2u) != 0u; _sgUi.pressed = (flags & 4u) != 0u; _sgUi.released = (flags & 8u) != 0u;
    _sgUi.clip = vec4(sgUiF_(q + 19u), sgUiF_(q + 20u), sgUiF_(q + 21u), sgUiF_(q + 22u));
    _sgUi.hot = sg_ui[q + 23u]; _sgUi.hotNext = 0u; _sgUi.activeId = 0u;
    _sgUi.kbd = false; _sgUi.nav = false; _sgUi.accept = false; _sgUi.back = false; _sgUi.navX = 0; _sgUi.focus = 0u; _sgUi.focusSeq = 0u;
    _sgUi.textFocus = 0u; _sgUi.modalBase = 0u; _sgUi.modalLast = false; _sgUi.opacity = 1.0; _sgUi.accent = vec4(0.36, 0.62, 1.0, 1.0);
    /* what sgGsxBegin read for the component: the paths under the pointer and under the press, the drag */
    _sgGsxHotOk = _sgUi.mouseOk && _sgUi.hot != 0u && _sgUi.hot == sg_ui[at + SG_GSX_A_HOTID];
    _sgGsxHotCount = 0u; _sgGsxHotBits = 0u; _sgGsxActiveCount = 0u; _sgGsxActiveBits = 0u;
    if (_sgGsxHotOk) {
        _sgGsxHotCount = min(sg_ui[at + SG_GSX_A_HOT], SG_GSX_PATH);
        for (uint i = 0u; i < _sgGsxHotCount; i++) _sgGsxHotBits |= 1u << (sg_ui[at + SG_GSX_A_HOT + 1u + i] & 31u);
    }
    _sgGsxKeyClicked = sg_ui[at + SG_GSX_A_KEYCLICK];
    if (_sgUi.down || _sgUi.released) {
        _sgGsxActiveCount = min(sg_ui[at + SG_GSX_A_ACTIVE], SG_GSX_PATH);
        for (uint i = 0u; i < _sgGsxActiveCount; i++) _sgGsxActiveBits |= 1u << (sg_ui[at + SG_GSX_A_ACTIVE + 1u + i] & 31u);
    }
    _sgGsxDrag = sg_ui[at + SG_GSX_A_DRAG];
    _sgGsxDragKey = sg_ui[at + SG_GSX_A_DRAG + 1u]; _sgGsxDragData = sg_ui[at + SG_GSX_A_DRAG + 2u];
    _sgGsxDragFrom = vec2(sgUiF_(at + SG_GSX_A_DRAG + 3u), sgUiF_(at + SG_GSX_A_DRAG + 4u));
}

void main()
{
    if (sg_ui.length() < 64) return;
    uint base = sg_ui[SG_UI_OFF_GSX];
    if (base == 0u) return;
#if SG_GSX_PASS == 1
    if (gl_GlobalInvocationID.x != 0u) return;
    uint at_[SG_GSX_ARENAS];
    uint n = 0u;
    for (uint a = 0u; a < SG_GSX_ARENAS; a++) { uint at = base + a * SG_GSX_ARENA_WORDS; if (sgGsxAsked_(at)) at_[n++] = at; }
    for (uint i = 1u; i < n; i++) {
        uint at = at_[i], order = sg_ui[at + SG_GSX_A_REQ + 10u], j = i;
        for (; j > 0u && sg_ui[at_[j - 1u] + SG_GSX_A_REQ + 10u] > order; j--) at_[j] = at_[j - 1u];
        at_[j] = at;
    }
    for (uint i = 0u; i < n; i++) {
        uint at = at_[i];
        bool world = sg_ui[at + SG_GSX_A_REQ + 12u] != 0u;
        sg_ui[at + SG_GSX_A_REQ + 24u] = atomicAdd(sg_ui[world ? SG_UI_WDRAW : SG_UI_SDRAW], 6u * sg_ui[at + SG_GSX_A_RECORDS]) / 6u;
        /* (over what the kit drew, in the order of mounting) */
        if (sg_ui[at + SG_GSX_A_RECORDS] > 0u) sgUiBlockOf_(world, 0x7FFFFFFFu, sg_ui[at + SG_GSX_A_REQ + 24u], sg_ui[at + SG_GSX_A_RECORDS]);
        sg_ui[at + SG_GSX_A_REQ + 25u] = atomicAdd(sg_ui[SG_UI_RUNS], sg_ui[at + SG_GSX_A_RUNS]);
    }
#else
    uint a = gl_GlobalInvocationID.x;
    if (a >= SG_GSX_ARENAS) return;
    uint at = base + a * SG_GSX_ARENA_WORDS;
    if (!sgGsxAsked_(at)) return;
    uint q = at + SG_GSX_A_REQ, root = sg_ui[q + 1u];
    sgGsxTake_(at);
#if SG_GSX_PASS == 0
    sgGsxLayout_(root, vec4(sgUiF_(q + 2u), sgUiF_(q + 3u), sgUiF_(q + 4u), sgUiF_(q + 5u)), sg_ui[q + 6u]);
    sg_ui[at + SG_GSX_A_RECORDS] = _sgGsxRecords; sg_ui[at + SG_GSX_A_RUNS] = _sgGsxRuns;
#else
    _sgGsxRecords = sg_ui[at + SG_GSX_A_RECORDS]; _sgGsxRuns = sg_ui[at + SG_GSX_A_RUNS];
    sgGsxPaintAll_(root, true, sg_ui[q + 24u], sg_ui[q + 25u]);
    if (_sgUi.mouseOk && _sgUi.hotNext != 0u) {
        if (_sgUi.ctx != 0u) sg_ui[_sgUi.ctx + 2u] = _sgUi.hotNext;
        if (_sgUi.panel == 0u) sg_ui[SG_UI_SCREEN_HOT] = sg_ui[SG_UI_FRAME];
    }
#endif
#endif
}
