/*
 * sgpu_gsx.glsl — the GSX runtime: React-style element trees built, laid out with flexbox, hit-tested and painted on
 * the GPU (docs/gsx.md, src/ui/README.md "GSX").
 *
 * A .gsx file is GPU# with JSX. The compiler lowers every element to calls of this file: sgGsxOpen makes a node,
 * the setters fill its style, sgGsxAdd links it under its parent, sgGsxMount lays the tree out and paints it into
 * the UI kit's records. It runs inside a UI context (Ui.Begin .. Ui.End), so screen UI, world panels, clipping,
 * opacity and the kit's own widgets all compose with it.
 *
 * Storage: an arena of the UI buffer per mounting context, claimed like the contexts are. An arena holds the
 * interaction state (the hovered and pressed element paths), 1024 persistent records keyed by identity (hook
 * values, eased hover amounts, widget values), this frame's nodes and their texts.
 *
 * Cost: the tree is built by one GPU thread, where a memory access costs far more than arithmetic, and the whole
 * of it is inlined into one function the driver has to compile. So an element is sparse: a mask says which style
 * words were set and nothing else is written or read; the element being built keeps its flags and masks in
 * registers and its setters are a store each, without a test; inherited text styles ride a register stack down the
 * tree instead of being copied into every element; a parent reads three words of a child (its summary, outer width
 * and margins); what reacts to the pointer asks for its state once (sgGsxInteract). And a tree that is built the
 * same as last frame (every element, style and text hashed while it is built) keeps last frame's layout: only the
 * paint runs.
 *
 * Identity: a key is hash(scope, call site[, key attribute]). An element that keeps state (a hook, a hover, a
 * widget) takes a persistent record of its key; the n-th taker of the same key in a frame gets hash(key, n), so loops
 * and repeated components have stable identities in call order, as React's indices. A record that was not used last
 * frame starts fresh: state resets on remount.
 *
 * Layout: flexbox in four walks. (1) text styles down, intrinsic widths up; (2) widths down (flex grow / shrink /
 * wrap on the row axis), heights up (wrapped text, content); (3) positions down (grow on the column axis, justify,
 * align, stretch, absolute boxes); (4) paint down (transforms, clips, opacity, hit test), layers last.
 * Units are UI units (a screen is 1080 tall by default), colours are display (sRGB) colours.
 */
#ifndef SGPU_GSX_GLSL
#define SGPU_GSX_GLSL 1
#include "sgpu_ui.glsl"

/* keep in step with ui_module.c (UI_GSX_*) */
#define SG_UI_OFF_GSX      30u
#define SG_GSX_ARENAS      16u
#define SG_GSX_HEAD        96u
#define SG_GSX_SLOTS       1024u
#define SG_GSX_SLOT_WORDS  12u
#define SG_GSX_NODES       4096u
#define SG_GSX_NODE_WORDS  80u
#define SG_GSX_TEXTS       1024u
#define SG_GSX_TEXT_WORDS  34u
#define SG_GSX_ARENA_WORDS (SG_GSX_HEAD + SG_GSX_SLOTS * SG_GSX_SLOT_WORDS + (SG_GSX_NODES + 1u) * SG_GSX_NODE_WORDS + SG_GSX_TEXTS * SG_GSX_TEXT_WORDS)
#define SG_GSX_SCRATCH     64u            /* a spare node in the UI buffer's header: what is built without an arena lands there */
#define SG_GSX_PATH        24u
#define SG_GSX_DEPTH       32
#define SG_GSX_LAYERS      8

/* arena header */
#define SG_GSX_A_OWNER    0u
#define SG_GSX_A_FRAME    1u
#define SG_GSX_A_HOTID    2u
#define SG_GSX_A_HOT      3u     /* count, then SG_GSX_PATH keys from the leaf up */
#define SG_GSX_A_ACTIVE   28u
#define SG_GSX_A_KEYCLICK 53u    /* the element Enter / Space pressed last frame */
#define SG_GSX_A_STATUS   54u
#define SG_GSX_A_USED     55u    /* elements of the last mount */
#define SG_GSX_A_BUILT    56u    /* two hashes of what the last mount was built from: the same again keeps its layout */
#define SG_GSX_A_RECORDS  58u    /* the records and runs that layout needs */
#define SG_GSX_A_RUNS     59u
/* a mount left for the engine's passes (SG_GSX_DEFERRED; shaders/engine/ui_gsx.glsl lays it out and paints it): the
   frame it was asked in, the root, the rect (4), elements built, the two hashes, what did not fit, its place among the
   frame's mounts, the kit's context record, panel, scale, size (2), pointer (2), flags (1 pointer ok, 2 down, 4
   pressed, 8 released), clip (4), the context's hot id, and where its records and runs start (the reserve pass) */
#define SG_GSX_A_REQ      70u
#define SG_UI_GSX_ORDER   31u    /* mounts asked for this frame (the header's last word, zeroed with it) */
#define SG_GSX_A_DRAG     60u    /* 0 nothing, 1 pressed on something draggable, 2 dragging it; then its key, its payload, where it was pressed (x, y) */

/* persistent record: key, frame, repeats this frame, then the payload */
#define SG_GSX_S_HOVER  3u
#define SG_GSX_S_ACTIVE 4u
#define SG_GSX_S_VALUE  5u
#define SG_GSX_S_FLAGS  6u       /* bit 0 hovered at the last edge query, 1 value changed, 2 focused */
#define SG_GSX_S_MORE   7u       /* a text field's second record: its text (word 3 the length, 4..11 the characters) */
#define SG_GSX_S_RECT   8u       /* where the element was painted (x, y, width, height), kept for the ones that ask (sgGsxTrack) */

/* node kinds */
#define SG_GSX_BOX      0u
#define SG_GSX_TEXT     1u
#define SG_GSX_IMAGE    2u
#define SG_GSX_RANGE    3u
#define SG_GSX_CHECKBOX 4u
#define SG_GSX_FRAGMENT 6u
#define SG_GSX_BUTTON   7u
#define SG_UI_GRID      5u       /* a record of ui.frag: lines every f0 units from the top left, f1 wide */

/* node header */
#define SG_GSX_N_FLAGS   0u
#define SG_GSX_N_MASK0   1u      /* which of the style words 10..41 are set */
#define SG_GSX_N_MASK1   2u      /* 42..63 */
#define SG_GSX_N_UNITS   3u      /* 2 bits per length: 0 auto, 1 units, 2 percent */
#define SG_GSX_N_KEY     4u      /* SG_GSX_TEXTKEY: a text node */
#define SG_GSX_N_SLOT    5u      /* its persistent record (0 = not asked for, 1 = none left) */
#define SG_GSX_N_UP      6u      /* parent | next sibling << 16; SG_GSX_LOOSE: a fragment nobody added yet */
#define SG_GSX_N_DOWN    7u      /* first child | last child << 16 */
#define SG_GSX_N_TEXT    8u      /* a text node's text */
#define SG_GSX_N_TEXTURE 9u
/* style words: unset ones read as their default and are never written */
#define SG_GSX_N_STYLE   10u
#define SG_GSX_N_WIDTH   10u     /* the lengths: their unit is in N_UNITS */
#define SG_GSX_N_HEIGHT  11u
#define SG_GSX_N_MINW    12u
#define SG_GSX_N_MINH    13u
#define SG_GSX_N_MAXW    14u
#define SG_GSX_N_MAXH    15u
#define SG_GSX_N_BASIS   16u
#define SG_GSX_N_LEFT    17u
#define SG_GSX_N_TOP     18u
#define SG_GSX_N_RIGHT   19u
#define SG_GSX_N_BOTTOM  20u
#define SG_GSX_N_GROW    21u
#define SG_GSX_N_SHRINK  22u
#define SG_GSX_N_ROWGAP  23u
#define SG_GSX_N_COLGAP  24u
#define SG_GSX_N_PADDING 25u     /* left, top, right, bottom */
#define SG_GSX_N_MARGIN  29u
#define SG_GSX_N_BG      33u
#define SG_GSX_N_BG2     34u
#define SG_GSX_N_BORDER  35u
#define SG_GSX_N_BORDERW 36u
#define SG_GSX_N_RADIUS  37u
#define SG_GSX_N_SHADOW  38u
#define SG_GSX_N_SHADOWBLUR 39u
#define SG_GSX_N_SHADOWX 40u
#define SG_GSX_N_SHADOWY 41u
#define SG_GSX_N_OPACITY 42u
#define SG_GSX_N_COLOR   43u     /* 43..55: inherited by the elements inside */
#define SG_GSX_N_FONTSIZE 44u
#define SG_GSX_N_WEIGHT  45u
#define SG_GSX_N_LINEH   46u
#define SG_GSX_N_TRACKING 47u
#define SG_GSX_N_FONT    48u
#define SG_GSX_N_OUTLINE 49u
#define SG_GSX_N_OUTLINEW 50u
#define SG_GSX_N_TSHADOW 51u
#define SG_GSX_N_TSHADOWBLUR 52u
#define SG_GSX_N_TSHADOWX 53u
#define SG_GSX_N_TSHADOWY 54u
#define SG_GSX_N_ACCENT  55u
#define SG_GSX_N_TRANSX  56u
#define SG_GSX_N_TRANSY  57u
#define SG_GSX_N_SCALE   58u
#define SG_GSX_N_TINT    59u
#define SG_GSX_N_VALUE   60u
#define SG_GSX_N_MIN     61u
#define SG_GSX_N_MAX     62u
#define SG_GSX_N_STEP    63u
#define SG_GSX_N_GRIDCELL 64u    /* a grid of lines over the box: the cell, the line's width and colour */
#define SG_GSX_N_GRIDW   65u
#define SG_GSX_N_GRIDCOLOR 66u
#define SG_GSX_N_UV0     67u     /* an image's part of its texture: (u0, v0) and (u1, v1) as halves */
#define SG_GSX_N_UV1     68u
/* computed by the layout */
#define SG_GSX_N_X       69u
#define SG_GSX_N_Y       70u
#define SG_GSX_N_W       71u
#define SG_GSX_N_H       72u
#define SG_GSX_N_OW      73u     /* max-content width, margins included */
#define SG_GSX_N_ON      74u     /* min-content width, margins included */
#define SG_GSX_N_PADS    75u     /* padding + border on x, on y (two halves) */
#define SG_GSX_N_MARS    76u     /* margins on x, on y (two halves) */
#define SG_GSX_N_SUM     77u     /* what a parent needs to know: SG_GSX_C_* */
#define SG_GSX_N_LINE    78u     /* flex line (row wrap), bit 15 held in the flex rounds; a text's line count << 16 */
#define SG_GSX_N_IH      79u     /* content height */

/* masks of style words (bit = word - 10 in MASK0, word - 42 in MASK1) */
#define SG_GSX_M0_EDGES   (0xFFu << 15u)       /* padding, margin */
#define SG_GSX_M0_MARGIN  (0xFu << 19u)
#define SG_GSX_M0_FILL    (7u << 23u)          /* background, gradient, border colour */
#define SG_GSX_M0_SHADOW  (1u << 28u)
#define SG_GSX_M0_BOX     (0x1FFu << 23u)      /* everything a box draws */
#define SG_GSX_M1_INK     0x3FFEu              /* the inherited text styles */
#define SG_GSX_M1_PLACED  0x1C001u             /* opacity, translate, scale */
#define SG_GSX_M1_GRID    (1u << 22u)

/* flag fields the keyword setter takes: shift | width << 8 | (flag bit that records the set + 1) << 16 */
#define SG_GSX_E_HIDDEN    (3u | (1u << 8u))
#define SG_GSX_E_ROW       (4u | (1u << 8u))
#define SG_GSX_E_WRAP      (5u | (1u << 8u))
#define SG_GSX_E_JUSTIFY   (6u | (3u << 8u))     /* 0 start, 1 center, 2 end, 3 between, 4 around, 5 evenly */
#define SG_GSX_E_ALIGN     (9u | (3u << 8u))     /* 0 stretch, 1 start, 2 center, 3 end */
#define SG_GSX_E_SELF      (12u | (3u << 8u))    /* 0 auto, 1 stretch, 2 start, 3 center, 4 end */
#define SG_GSX_E_ABSOLUTE  (15u | (1u << 8u))
#define SG_GSX_E_CLIP      (28u | (2u << 8u))     /* overflow: 0 visible, 1 hidden, 3 scroll */
#define SG_GSX_E_TEXTALIGN (17u | (2u << 8u) | (26u << 16u))   /* 0 left, 1 center, 2 right */
#define SG_GSX_E_NOWRAP    (19u | (1u << 8u) | (27u << 16u))
#define SG_GSX_E_NOPOINTER (20u | (1u << 8u))
#define SG_GSX_E_DISABLED  (21u | (1u << 8u))
#define SG_GSX_E_FOCUSABLE (22u | (1u << 8u))
#define SG_GSX_E_LAYER     (23u | (1u << 8u))

#define SG_GSX_F_HIDDEN    (1u << 3u)
#define SG_GSX_F_ROW       (1u << 4u)
#define SG_GSX_F_WRAP      (1u << 5u)
#define SG_GSX_F_ABSOLUTE  (1u << 15u)
#define SG_GSX_F_CLIP      (1u << 28u)
#define SG_GSX_F_SCROLL    (1u << 29u)   /* what is in it moves with the wheel (its record keeps how far) */
#define SG_GSX_F_TEXTALIGN (3u << 17u)
#define SG_GSX_F_NOWRAP    (1u << 19u)
#define SG_GSX_F_NOPOINTER (1u << 20u)
#define SG_GSX_F_DISABLED  (1u << 21u)
#define SG_GSX_F_FOCUSABLE (1u << 22u)
#define SG_GSX_F_LAYER     (1u << 23u)
#define SG_GSX_F_FRESH     (1u << 24u)
#define SG_GSX_F_ALIGNSET  (1u << 25u)
#define SG_GSX_F_NOWRAPSET (1u << 26u)
#define SG_GSX_F_TRACK     (1u << 27u)   /* keep where it was painted */

/* N_SUM: an element as its parent sees it */
#define SG_GSX_C_FLOWS     1u            /* laid out by the parent's flex (not hidden, not absolute) */
#define SG_GSX_C_ABSOLUTE  2u
#define SG_GSX_C_TEXT      4u
#define SG_GSX_C_GROWS     (1u << 7u)    /* flex-grow > 0 (bits 4..6: align-self) */
#define SG_GSX_C_DETAILS   (1u << 8u)    /* a basis, a percentage width, min / max widths or a shrink factor: read them */
#define SG_GSX_C_HAUTO     (1u << 9u)    /* height: auto */
#define SG_GSX_C_HDETAILS  (1u << 10u)   /* a percentage height, min / max heights */
#define SG_GSX_C_WFIXED    (1u << 11u)   /* a width in units */
#define SG_GSX_C_ANYGROW   (1u << 12u)   /* a child grows */
#define SG_GSX_C_ANYABS    (1u << 13u)   /* a child is absolute */
#define SG_GSX_C_TSHADOW   (1u << 14u)   /* a text with a shadow */
#define SG_GSX_C_NOWRAP    (1u << 15u)   /* a text that stays on one line */
#define SG_GSX_C_TEXTALIGN (3u << 16u)   /* a text's alignment: 0 left, 1 center, 2 right */

#define SG_GSX_LOOSE      0xFFFF0000u
#define SG_GSX_TEXTKEY    1u

#define SG_GSX_FULL_NODES 1u
#define SG_GSX_FULL_STATE 2u
#define SG_GSX_FULL_TEXT  4u

uint _sgGsxArena = 0u;      /* word offset of the arena, 0 = none (sgGsxBegin) */
uint _sgGsxSlotBase = 0u;
uint _sgGsxNodeBase = SG_GSX_SCRATCH;   /* of node 0, which nothing reads: what can't be built is written there */
uint _sgGsxTextBase = 0u;
uint _sgGsxNodes = 0u, _sgGsxLimit = 0u;
uint _sgGsxTexts = 0u;
uint _sgGsxFrame = 0u;
uint _sgGsxFull = 0u;
uint _sgGsxScope = 0x9E3779B9u;
bool _sgGsxHotOk = false;
uint _sgGsxHotCount = 0u, _sgGsxActiveCount = 0u, _sgGsxKeyClicked = 0u;
uint _sgGsxHotBits = 0u, _sgGsxActiveBits = 0u;   /* one bit per key of the paths: most elements are in neither */
uint _sgGsxDrag = 0u, _sgGsxDragKey = 0u, _sgGsxDragData = 0u;   /* what is being dragged (SG_GSX_A_DRAG) */
vec2 _sgGsxDragFrom = vec2(0.0);
/* everything the tree is built from, hashed twice as it is built (sgGsxMount compares it with last frame's) */
uint _sgGsxBuiltA = 0u, _sgGsxBuiltB = 0u;
#define SG_GSX_MIX(x) { _sgGsxBuiltA = (_sgGsxBuiltA ^ (x)) * 16777619u; _sgGsxBuiltB = (_sgGsxBuiltB ^ (x)) * 0x85EBCA6Bu + 0xC2B2AE35u; }
/* the element being built: its header lives in registers until the next one is opened */
uint _sgGsxCur = 0u, _sgGsxCurFlags = 0u, _sgGsxCurM0 = 0u, _sgGsxCurM1 = 0u, _sgGsxCurUnits = 0u;

#define SG_GSX_W(n, f) sg_ui[_sgGsxNodeBase + (n) * SG_GSX_NODE_WORDS + (f)]

float sgGsxF_(uint n, uint f) { return uintBitsToFloat(SG_GSX_W(n, f)); }
void  sgGsxPut_(uint n, uint f, float v) { SG_GSX_W(n, f) = floatBitsToUint(v); }
bool  sgGsxSet_(uint m0, uint m1, uint f) { uint b = f - SG_GSX_N_STYLE; return ((b < 32u ? m0 >> b : m1 >> (b - 32u)) & 1u) != 0u; }

void sgGsxFlush_()
{
    uint b = _sgGsxNodeBase + _sgGsxCur * SG_GSX_NODE_WORDS;
    sg_ui[b + SG_GSX_N_FLAGS] = _sgGsxCurFlags; sg_ui[b + SG_GSX_N_MASK0] = _sgGsxCurM0;
    sg_ui[b + SG_GSX_N_MASK1] = _sgGsxCurM1; sg_ui[b + SG_GSX_N_UNITS] = _sgGsxCurUnits;
}

uint sgGsxKey(uint a, uint b)
{
    uint h = a ^ (b + 0x9E3779B9u + (a << 6u) + (a >> 2u));
    h ^= h >> 16u; h *= 0x7FEB352Du; h ^= h >> 15u; h *= 0x846CA68Bu; h ^= h >> 16u;
    return max(h, 2u);
}
uint sgGsxKey(uint a, uint b, uint k) { return sgGsxKey(sgGsxKey(a, b), k); }
uint sgGsxKey(uint a, uint b, int k) { return sgGsxKey(sgGsxKey(a, b), uint(k)); }
uint sgGsxKey(uint a, uint b, SgText k)
{
    uint h = k.len;
    _sgTextRead = k;
    for (uint w = 0u; w < (k.len + 3u) >> 2u; w++) h = sgGsxKey(h, SG_TEXT_WORD(w));
    return sgGsxKey(sgGsxKey(a, b), h);
}
uint sgGsxScope() { return _sgGsxScope; }
void sgGsxEnter(uint scope) { _sgGsxScope = scope; }

/* SG_GSX_FULL_* bits of last frame: a tree larger than the arena drops elements instead of corrupting it */
uint sgGsxStatus() { return _sgGsxArena != 0u ? sg_ui[_sgGsxArena + SG_GSX_A_STATUS] : 0u; }

/*
 * Claims the arena of the current UI context (call it after Ui.Begin / Ui.BeginWorld, before building elements) and
 * applies this frame's pointer to last frame's paths. False when there is no UI or no arena left: build nothing.
 */
bool sgGsxBegin()
{
    _sgGsxArena = 0u; _sgGsxNodeBase = SG_GSX_SCRATCH; _sgGsxLimit = 0u; _sgGsxNodes = 0u; _sgGsxTexts = 0u; _sgGsxCur = 0u; _sgGsxFull = 0u;
    _sgGsxBuiltA = 2166136261u; _sgGsxBuiltB = 0x27D4EB2Fu;
    _sgGsxHotOk = false; _sgGsxHotCount = 0u; _sgGsxActiveCount = 0u; _sgGsxKeyClicked = 0u; _sgGsxHotBits = 0u; _sgGsxActiveBits = 0u;
    _sgGsxDrag = 0u; _sgGsxDragKey = 0u; _sgGsxDragData = 0u;
    if (!_sgUi.on || _sgUi.ctx == 0u) return false;
    uint base = sg_ui[SG_UI_OFF_GSX];
    if (base == 0u) return false;
    uint key = _sgUi.key, frame = sg_ui[SG_UI_FRAME];
    uint h = (key * 2654435761u) % SG_GSX_ARENAS, found = 0u;
    for (uint n = 0u; n < SG_GSX_ARENAS && found == 0u; n++) {
        uint at = base + ((h + n) % SG_GSX_ARENAS) * SG_GSX_ARENA_WORDS;
        uint k = sg_ui[at];
        if (k == key) found = at;
        else if (k == 0u) {
            uint prev = atomicCompSwap(sg_ui[at], 0u, key);
            if (prev == 0u || prev == key) found = at;
        }
    }
    for (uint n = 0u; n < SG_GSX_ARENAS && found == 0u; n++) {
        uint at = base + ((h + n) % SG_GSX_ARENAS) * SG_GSX_ARENA_WORDS;
        uint k = sg_ui[at];
        if (frame - sg_ui[at + SG_GSX_A_FRAME] > 600u && atomicCompSwap(sg_ui[at], k, key) == k) {
            for (uint w = 1u; w < SG_GSX_HEAD + SG_GSX_SLOTS * SG_GSX_SLOT_WORDS; w++) sg_ui[at + w] = 0u;
            found = at;
        }
    }
    if (found == 0u) return false;
    _sgGsxArena = found;
    _sgGsxSlotBase = found + SG_GSX_HEAD;
    _sgGsxNodeBase = _sgGsxSlotBase + SG_GSX_SLOTS * SG_GSX_SLOT_WORDS;
    _sgGsxTextBase = _sgGsxNodeBase + (SG_GSX_NODES + 1u) * SG_GSX_NODE_WORDS;
    _sgGsxLimit = SG_GSX_NODES;
    _sgGsxFrame = frame;
    _sgGsxHotOk = _sgUi.mouseOk && _sgUi.hot != 0u && _sgUi.hot == sg_ui[found + SG_GSX_A_HOTID];
    if (_sgGsxHotOk) {
        _sgGsxHotCount = min(sg_ui[found + SG_GSX_A_HOT], SG_GSX_PATH);
        for (uint i = 0u; i < _sgGsxHotCount; i++) _sgGsxHotBits |= 1u << (sg_ui[found + SG_GSX_A_HOT + 1u + i] & 31u);
    }
    _sgGsxKeyClicked = sg_ui[found + SG_GSX_A_KEYCLICK];
    if (sg_ui[found + SG_GSX_A_FRAME] != frame) {
        sg_ui[found + SG_GSX_A_FRAME] = frame;
        if (_sgUi.pressed) {
            sg_ui[found + SG_GSX_A_ACTIVE] = _sgGsxHotCount;
            for (uint i = 0u; i < _sgGsxHotCount; i++) sg_ui[found + SG_GSX_A_ACTIVE + 1u + i] = sg_ui[found + SG_GSX_A_HOT + 1u + i];
            if (_sgGsxHotOk) _sgUi.activeId = _sgUi.hot;
        }
    }
    if (_sgUi.down || _sgUi.released) {
        _sgGsxActiveCount = min(sg_ui[found + SG_GSX_A_ACTIVE], SG_GSX_PATH);
        for (uint i = 0u; i < _sgGsxActiveCount; i++) _sgGsxActiveBits |= 1u << (sg_ui[found + SG_GSX_A_ACTIVE + 1u + i] & 31u);
    }
    /* a drag starts once the pointer has moved away from where it went down, and ends with the button */
    _sgGsxDrag = sg_ui[found + SG_GSX_A_DRAG];
    if (_sgGsxDrag != 0u) {
        _sgGsxDragKey = sg_ui[found + SG_GSX_A_DRAG + 1u]; _sgGsxDragData = sg_ui[found + SG_GSX_A_DRAG + 2u];
        _sgGsxDragFrom = vec2(sgUiF_(found + SG_GSX_A_DRAG + 3u), sgUiF_(found + SG_GSX_A_DRAG + 4u));
        if (!_sgUi.down && !_sgUi.released) { _sgGsxDrag = 0u; sg_ui[found + SG_GSX_A_DRAG] = 0u; }
        else if (_sgGsxDrag == 1u && distance(_sgUi.mouse, _sgGsxDragFrom) > 6.0) { _sgGsxDrag = 2u; sg_ui[found + SG_GSX_A_DRAG] = 2u; }
    }
    return true;
}

/* the persistent record of a key (0 when there is none left); fresh = it was not used last frame */
uint sgGsxSlot_(uint key, out bool fresh)
{
    fresh = true;
    if (_sgGsxArena == 0u) return 0u;
    key = max(key, 2u);
    for (int attempt = 0; attempt < 2; attempt++) {
        uint h = (key * 2654435761u) >> 22u, reuse = 0u, found = 0u;
        for (uint p = 0u; p < 32u; p++) {
            uint at = _sgGsxSlotBase + ((h + p) & (SG_GSX_SLOTS - 1u)) * SG_GSX_SLOT_WORDS;
            uint k = sg_ui[at];
            if (k == key) { found = at; break; }
            if (reuse == 0u && (k == 0u || _sgGsxFrame - sg_ui[at + 1u] > 1u)) reuse = at;
            if (k == 0u) break;
        }
        if (found != 0u) {
            uint f = sg_ui[found + 1u];
            if (f == _sgGsxFrame) {
                if (attempt == 1) { fresh = false; return found; }
                uint n = sg_ui[found + 2u] + 1u;
                sg_ui[found + 2u] = n;
                key = sgGsxKey(key, n);
                continue;
            }
            fresh = _sgGsxFrame - f > 1u;
            if (fresh) for (uint w = 3u; w < SG_GSX_SLOT_WORDS; w++) sg_ui[found + w] = 0u;
            sg_ui[found + 1u] = _sgGsxFrame; sg_ui[found + 2u] = 0u;
            return found;
        }
        if (reuse == 0u) { _sgGsxFull |= SG_GSX_FULL_STATE; return 0u; }
        sg_ui[reuse] = key; sg_ui[reuse + 1u] = _sgGsxFrame;
        for (uint w = 2u; w < SG_GSX_SLOT_WORDS; w++) sg_ui[reuse + w] = 0u;
        return reuse;
    }
    return 0u;
}

/* ================================================================ hooks */

struct SgGsxState { uint at; uvec4 v; };

SgGsxState sgGsxUseState(uint key, uvec4 initial)
{
    bool fresh;
    uint at = sgGsxSlot_(key, fresh);
    if (at == 0u) return SgGsxState(0u, initial);
    if (fresh) {
        sg_ui[at + 3u] = initial.x; sg_ui[at + 4u] = initial.y; sg_ui[at + 5u] = initial.z; sg_ui[at + 6u] = initial.w;
        return SgGsxState(at, initial);
    }
    return SgGsxState(at, uvec4(sg_ui[at + 3u], sg_ui[at + 4u], sg_ui[at + 5u], sg_ui[at + 6u]));
}
SgGsxState sgGsxUseState(uint key, float v) { return sgGsxUseState(key, uvec4(floatBitsToUint(v), 0u, 0u, 0u)); }
SgGsxState sgGsxUseState(uint key, int v) { return sgGsxUseState(key, uvec4(uint(v), 0u, 0u, 0u)); }
SgGsxState sgGsxUseState(uint key, bool v) { return sgGsxUseState(key, uvec4(v ? 1u : 0u, 0u, 0u, 0u)); }
SgGsxState sgGsxUseState(uint key, vec2 v) { return sgGsxUseState(key, uvec4(floatBitsToUint(v), 0u, 0u)); }
SgGsxState sgGsxUseState(uint key, vec3 v) { return sgGsxUseState(key, uvec4(floatBitsToUint(v), 0u)); }
SgGsxState sgGsxUseState(uint key, vec4 v) { return sgGsxUseState(key, floatBitsToUint(v)); }
void sgGsxSetState(SgGsxState s, uvec4 v)
{
    if (s.at == 0u) return;
    sg_ui[s.at + 3u] = v.x; sg_ui[s.at + 4u] = v.y; sg_ui[s.at + 5u] = v.z; sg_ui[s.at + 6u] = v.w;
}
void sgGsxSetState(SgGsxState s, float v) { if (s.at != 0u) sg_ui[s.at + 3u] = floatBitsToUint(v); }
void sgGsxSetState(SgGsxState s, int v) { if (s.at != 0u) sg_ui[s.at + 3u] = uint(v); }
void sgGsxSetState(SgGsxState s, bool v) { if (s.at != 0u) sg_ui[s.at + 3u] = v ? 1u : 0u; }
void sgGsxSetState(SgGsxState s, vec2 v) { sgGsxSetState(s, uvec4(floatBitsToUint(v), 0u, 0u)); }
void sgGsxSetState(SgGsxState s, vec3 v) { sgGsxSetState(s, uvec4(floatBitsToUint(v), 0u)); }
void sgGsxSetState(SgGsxState s, vec4 v) { sgGsxSetState(s, floatBitsToUint(v)); }

float sgGsxEase_(float v, float target, float rate)
{
    if (rate <= 0.0) return target;
    v = mix(v, target, 1.0 - exp(-rate * max(iTimeDelta, 0.0)));
    return abs(v - target) < 1e-3 ? target : v;
}
/* a value that eases towards target at rate per second (it starts at target when the hook mounts) */
float sgGsxUseAnimation(uint key, float target, float rate)
{
    bool fresh;
    uint at = sgGsxSlot_(key, fresh);
    if (at == 0u) return target;
    float was = uintBitsToFloat(sg_ui[at + 3u]);
    float v = fresh ? target : sgGsxEase_(was, target, rate);
    if (fresh || v != was) sg_ui[at + 3u] = floatBitsToUint(v);
    return v;
}
/* true when the hook mounts and whenever deps differs from the last call */
bool sgGsxUseChanged(uint key, uint deps)
{
    bool fresh;
    uint at = sgGsxSlot_(key, fresh);
    if (at == 0u) return false;
    bool changed = fresh || sg_ui[at + 3u] != deps;
    if (changed) sg_ui[at + 3u] = deps;
    return changed;
}
bool sgGsxUseMount(uint key) { bool fresh; return sgGsxSlot_(key, fresh) != 0u && fresh; }
uint sgGsxDep(uint h, uint v) { return sgGsxKey(h, v); }
uint sgGsxDep(uint h, int v) { return sgGsxKey(h, uint(v)); }
uint sgGsxDep(uint h, bool v) { return sgGsxKey(h, v ? 1u : 0u); }
uint sgGsxDep(uint h, float v) { return sgGsxKey(h, floatBitsToUint(v)); }
uint sgGsxDep(uint h, vec2 v) { return sgGsxDep(sgGsxDep(h, v.x), v.y); }
uint sgGsxDep(uint h, vec3 v) { return sgGsxDep(sgGsxDep(h, v.xy), v.z); }
uint sgGsxDep(uint h, vec4 v) { return sgGsxDep(sgGsxDep(h, v.xyz), v.w); }
uint sgGsxDep(uint h, SgText t) { return sgGsxKey(h, 0u, t); }

/* ================================================================ building the tree */

/*
 * Opens an element: the style setters that follow fill it, until the next one is opened. When the arena is full
 * it is node 0, which is written but never read, so nothing here needs to test for it.
 */
uint sgGsxOpen(uint kind, uint key)
{
    sgGsxFlush_();
    bool room = _sgGsxNodes < _sgGsxLimit;
    _sgGsxNodes += room ? 1u : 0u;
    _sgGsxFull |= room ? 0u : SG_GSX_FULL_NODES;
    uint n = room ? _sgGsxNodes : 0u;
    SG_GSX_MIX(kind + (key << 3u))
    uint b = _sgGsxNodeBase + n * SG_GSX_NODE_WORDS;
    sg_ui[b + SG_GSX_N_KEY] = key; sg_ui[b + SG_GSX_N_SLOT] = 0u;
    sg_ui[b + SG_GSX_N_UP] = 0u; sg_ui[b + SG_GSX_N_DOWN] = 0u;
    _sgGsxCur = n; _sgGsxCurM0 = 0u; _sgGsxCurM1 = 0u; _sgGsxCurUnits = 0u;
    _sgGsxCurFlags = kind | (kind == SG_GSX_BUTTON || kind == SG_GSX_RANGE || kind == SG_GSX_CHECKBOX ? SG_GSX_F_FOCUSABLE : 0u);
    return n;
}
/* a list of elements without a box of its own: adding it adds what is in it */
uint sgGsxFragment()
{
    uint n = sgGsxOpen(SG_GSX_FRAGMENT, 0u);
    SG_GSX_W(n, SG_GSX_N_UP) = SG_GSX_LOOSE;
    return n;
}

/* adds an element that was just opened (it has no parent and is no fragment) */
void sgGsxAddNode(uint parent, uint child)
{
    if (child == 0u) return;
    SG_GSX_MIX(parent | (child << 16u))
    uint down = SG_GSX_W(parent, SG_GSX_N_DOWN), tail = down >> 16u;
    SG_GSX_W(child, SG_GSX_N_UP) = parent;
    SG_GSX_W(tail, SG_GSX_N_UP) = parent | (child << 16u);
    SG_GSX_W(parent, SG_GSX_N_DOWN) = (tail != 0u ? down & 0xFFFFu : child) | (child << 16u);
}
/* adds any element: nothing, one that already has a parent (ignored), a fragment (its elements) */
void sgGsxAdd(uint parent, uint child)
{
    if (parent == 0u || child == 0u || parent == child) return;
    uint up = SG_GSX_W(child, SG_GSX_N_UP);
    uint first = child, last = child;
    if (up == SG_GSX_LOOSE) {
        uint inside = SG_GSX_W(child, SG_GSX_N_DOWN);
        first = inside & 0xFFFFu; last = inside >> 16u;
        if (first == 0u) return;
        SG_GSX_W(child, SG_GSX_N_DOWN) = 0u;
        for (uint c = first; c != 0u; ) {
            uint cu = SG_GSX_W(c, SG_GSX_N_UP);
            SG_GSX_W(c, SG_GSX_N_UP) = (cu & 0xFFFF0000u) | parent;
            c = cu >> 16u;
        }
    } else {
        if (up != 0u) return;
        SG_GSX_W(child, SG_GSX_N_UP) = parent;
    }
    SG_GSX_MIX(parent | (first << 16u))
    SG_GSX_MIX(last)
    uint down = SG_GSX_W(parent, SG_GSX_N_DOWN), tail = down >> 16u;
    SG_GSX_W(tail, SG_GSX_N_UP) = parent | (first << 16u);
    SG_GSX_W(parent, SG_GSX_N_DOWN) = (tail != 0u ? down & 0xFFFFu : first) | (last << 16u);
}

void sgGsxWriteText_(uint at, SgText t)
{
    sg_ui[at] = t.len;
    SG_GSX_MIX(t.len)
    _sgTextRead = t;
    for (uint w = 0u; w < (t.len + 3u) >> 2u; w++) { uint v = SG_TEXT_WORD(w); sg_ui[at + 1u + w] = v; SG_GSX_MIX(v) }
}
/* a text node under parent (0 when the texts are full) */
uint sgGsxText(uint parent, SgText t)
{
    if (t.len == 0u || _sgGsxArena == 0u) return 0u;
    if (_sgGsxTexts >= SG_GSX_TEXTS) { _sgGsxFull |= SG_GSX_FULL_TEXT; return 0u; }
    uint index = _sgGsxTexts++;
    sgGsxWriteText_(_sgGsxTextBase + index * SG_GSX_TEXT_WORDS, t);
    uint n = sgGsxOpen(SG_GSX_TEXT, SG_GSX_TEXTKEY);
    SG_GSX_W(n, SG_GSX_N_TEXT) = index;
    sgGsxAddNode(parent, n);
    return n;
}
/* text into an element: it joins the text before it (words and values in one element flow as one text) */
void sgGsxAddText(uint parent, SgText t)
{
    if (parent == 0u || t.len == 0u) return;
    uint tail = SG_GSX_W(parent, SG_GSX_N_DOWN) >> 16u;
    if (tail != 0u && SG_GSX_W(tail, SG_GSX_N_KEY) == SG_GSX_TEXTKEY) {
        uint at = _sgGsxTextBase + SG_GSX_W(tail, SG_GSX_N_TEXT) * SG_GSX_TEXT_WORDS;
        uint have = sg_ui[at], more = t.len;
        if (have + more <= SG_TEXT_MAX) {
            /* appended in place, a word at a time: no copy of the text travels through registers */
            uint shift = (have & 3u) * 8u, w0 = at + 1u + (have >> 2u), words = (more + 3u) >> 2u;
            uint carry = shift != 0u ? sg_ui[w0] & ((1u << shift) - 1u) : 0u;
            _sgTextRead = t;
            for (uint w = 0u; w < words; w++) {
                uint v = SG_TEXT_WORD(w);
                SG_GSX_MIX(v)
                sg_ui[w0 + w] = carry | (v << shift);
                carry = shift != 0u ? v >> (32u - shift) : 0u;
            }
            if ((have >> 2u) + words < (have + more + 3u) >> 2u) sg_ui[w0 + words] = carry;
            sg_ui[at] = have + more;
            SG_GSX_MIX(more | (tail << 8u))
            return;
        }
    }
    sgGsxText(parent, t);
}
/* sibling lists joined: for code that collects children in a variable */
uint sgGsxAppend(uint list, uint item)
{
    if (item == 0u) return list;
    if (list == 0u || SG_GSX_W(list, SG_GSX_N_UP) != SG_GSX_LOOSE) {
        uint f = sgGsxFragment();
        sgGsxAdd(f, list);
        list = f;
    }
    sgGsxAdd(list, item);
    return list;
}

/* ---------------------------------------------------------------- style setters (of the element opened last) */

/* marks a style word as set; true when it already was */
bool sgGsxMark_(uint f)
{
    uint b = f - SG_GSX_N_STYLE;
    bool was;
    if (b < 32u) { was = ((_sgGsxCurM0 >> b) & 1u) != 0u; _sgGsxCurM0 |= 1u << b; }
    else { was = ((_sgGsxCurM1 >> (b - 32u)) & 1u) != 0u; _sgGsxCurM1 |= 1u << (b - 32u); }
    return was;
}
float sgGsxDefault_(uint f) { return f == SG_GSX_N_SHRINK || f == SG_GSX_N_OPACITY || f == SG_GSX_N_SCALE || f == SG_GSX_N_MAX ? 1.0 : 0.0; }

void sgGsxStore_(uint f, uint bits) { SG_GSX_W(_sgGsxCur, f & 0xFFu) = bits; SG_GSX_MIX(f) SG_GSX_MIX(bits) }
void sgGsxSetF(uint f, float v) { sgGsxMark_(f); sgGsxStore_(f, floatBitsToUint(v)); }
/* towards v by t: a state rule (:hover) with a transition */
void sgGsxSetF(uint f, float v, float t)
{
    float from = sgGsxMark_(f) ? uintBitsToFloat(SG_GSX_W(_sgGsxCur, f)) : sgGsxDefault_(f);
    sgGsxStore_(f, floatBitsToUint(mix(from, v, clamp(t, 0.0, 1.0))));
}
void sgGsxSetI(uint f, int v) { sgGsxMark_(f); sgGsxStore_(f, uint(v)); }
void sgGsxSetI(uint f, int v, float t) { if (t > 0.5) sgGsxSetI(f, v); }
void sgGsxSetC(uint f, vec4 c) { sgGsxMark_(f); sgGsxStore_(f, sgUiPack_(c)); }
void sgGsxSetC(uint f, vec4 c, float t)
{
    vec4 from = sgGsxMark_(f) ? unpackUnorm4x8(SG_GSX_W(_sgGsxCur, f)) : (f == SG_GSX_N_TINT ? vec4(1.0) : vec4(0.0));
    /* from nothing (alpha 0): fade the colour in instead of through black */
    if (from.a <= 0.0) from.rgb = c.rgb;
    sgGsxStore_(f, sgUiPack_(mix(from, c, clamp(t, 0.0, 1.0))));
}
/* a length: vec2(value, unit) with unit 0 auto, 1 units, 2 percent */
void sgGsxSetL(uint f, vec2 l)
{
    uint shift = (f - SG_GSX_N_STYLE) * 2u;
    _sgGsxCurUnits = (_sgGsxCurUnits & ~(3u << shift)) | (uint(l.y) << shift);
    sgGsxStore_(f | (uint(l.y) << 8u), floatBitsToUint(l.x));
}
void sgGsxSetL(uint f, vec2 l, float t)
{
    uint shift = (f - SG_GSX_N_STYLE) * 2u;
    if (((_sgGsxCurUnits >> shift) & 3u) != uint(l.y)) { if (t > 0.5) sgGsxSetL(f, l); return; }
    sgGsxStore_(f, floatBitsToUint(mix(uintBitsToFloat(SG_GSX_W(_sgGsxCur, f)), l.x, clamp(t, 0.0, 1.0))));
}
/* four sides: left, top, right, bottom */
void sgGsxSetEdges(uint f, vec4 e)
{
    sgGsxSetF(f, e.x); sgGsxSetF(f + 1u, e.y); sgGsxSetF(f + 2u, e.z); sgGsxSetF(f + 3u, e.w);
}
void sgGsxSetEdges(uint f, vec4 e, float t)
{
    sgGsxSetF(f, e.x, t); sgGsxSetF(f + 1u, e.y, t); sgGsxSetF(f + 2u, e.z, t); sgGsxSetF(f + 3u, e.w, t);
}
void sgGsxSetE(uint code, int v)
{
    uint shift = code & 0xFFu, mask = (1u << ((code >> 8u) & 0xFFu)) - 1u, mark = code >> 16u;
    _sgGsxCurFlags = (_sgGsxCurFlags & ~(mask << shift)) | ((uint(v) & mask) << shift);
    if (mark != 0u) _sgGsxCurFlags |= 1u << (mark - 1u);
    SG_GSX_MIX(code ^ (uint(v) << 24u))
}
void sgGsxSetE(uint code, int v, float t) { if (t > 0.5) sgGsxSetE(code, v); }
void sgGsxSetE(uint code, bool v) { sgGsxSetE(code, v ? 1 : 0); }
void sgGsxSetE(uint code, bool v, float t) { if (t > 0.5) sgGsxSetE(code, v ? 1 : 0); }
void sgGsxSetTexture(uint slot) { sgGsxStore_(SG_GSX_N_TEXTURE, slot); }

/* ================================================================ interaction (of last frame's layout) */

#define SG_GSX_I_HOVER   1u
#define SG_GSX_I_ACTIVE  2u
#define SG_GSX_I_CLICK   4u
#define SG_GSX_I_PRESS   8u
#define SG_GSX_I_FOCUS   16u
#define SG_GSX_I_FRESH   32u
#define SG_GSX_I_CHANGED 64u
#define SG_GSX_I_DRAGGED 128u    /* it is the element being dragged */
#define SG_GSX_I_OVER    256u    /* something is dragged over it */
#define SG_GSX_I_DROP    512u    /* and was let go on it */
#define SG_GSX_I_RCLICK  1024u   /* the right button went down on it */

bool sgGsxInPath_(uint list, uint count, uint bits, uint key)
{
    if (((bits >> (key & 31u)) & 1u) == 0u) return false;
    for (uint i = 0u; i < count; i++) if (sg_ui[_sgGsxArena + list + 1u + i] == key) return true;
    return false;
}
/*
 * What the pointer and the keyboard did to an element: SG_GSX_I_* bits, and its persistent record in the high half.
 * Called once per element that reacts: taking the record also tells the n-th element of a key (a loop's) from the
 * others.
 */
uint sgGsxInteract(uint n)
{
    if (n == 0u) return 0u;
    bool fresh = false;
    uint slot = SG_GSX_W(n, SG_GSX_N_SLOT);
    if (slot == 0u) slot = sgGsxSlot_(SG_GSX_W(n, SG_GSX_N_KEY), fresh);
    if (slot == 0u) return 0u;
    uint key = sg_ui[slot];
    SG_GSX_W(n, SG_GSX_N_KEY) = key; SG_GSX_W(n, SG_GSX_N_SLOT) = slot;
    bool hot = sgGsxInPath_(SG_GSX_A_HOT, _sgGsxHotCount, _sgGsxHotBits, key);
    bool engaged = sgGsxInPath_(SG_GSX_A_ACTIVE, _sgGsxActiveCount, _sgGsxActiveBits, key);
    uint flags = sg_ui[slot + SG_GSX_S_FLAGS];
    bool dragging = _sgGsxDrag == 2u, over = dragging && hot && key != _sgGsxDragKey;
    uint state = (hot ? SG_GSX_I_HOVER : 0u) | (engaged && _sgUi.down ? SG_GSX_I_ACTIVE : 0u)
               | ((_sgUi.released && engaged && hot && !dragging) || _sgGsxKeyClicked == key ? SG_GSX_I_CLICK : 0u)
               | (hot && _sgUi.pressed ? SG_GSX_I_PRESS : 0u) | ((flags & 4u) != 0u ? SG_GSX_I_FOCUS : 0u)
               | (fresh ? SG_GSX_I_FRESH : 0u) | ((flags & 2u) != 0u ? SG_GSX_I_CHANGED : 0u)
               | (dragging && key == _sgGsxDragKey ? SG_GSX_I_DRAGGED : 0u) | (over ? SG_GSX_I_OVER : 0u)
               | (over && _sgUi.released ? SG_GSX_I_DROP : 0u) | (hot && sgKeyPressed(2) > 0.5 ? SG_GSX_I_RCLICK : 0u);
    return state | (((slot - _sgGsxSlotBase) / SG_GSX_SLOT_WORDS + 1u) << 16u);
}
uint sgGsxSlotOf_(uint state) { return _sgGsxSlotBase + ((state >> 16u) - 1u) * SG_GSX_SLOT_WORDS; }
/* 1 on the frame the pointer enters, 2 when it leaves */
int sgGsxHoverEdge(uint state)
{
    if ((state >> 16u) == 0u) return 0;
    uint at = sgGsxSlotOf_(state) + SG_GSX_S_FLAGS;
    bool now = (state & SG_GSX_I_HOVER) != 0u, was = (sg_ui[at] & 1u) != 0u;
    if (now != was) sg_ui[at] ^= 1u;
    return now && !was ? 1 : (!now && was ? 2 : 0);
}
float sgGsxEaseSlot_(uint state, uint word, bool on, float seconds)
{
    float target = on ? 1.0 : 0.0;
    if (seconds <= 0.0 || (state >> 16u) == 0u) return target;
    uint at = sgGsxSlotOf_(state) + word;
    float was = uintBitsToFloat(sg_ui[at]);
    if (was == target) return target;
    float v = sgGsxEase_(was, target, 4.0 / seconds);
    sg_ui[at] = floatBitsToUint(v);
    return v;
}
/* 0..1 amounts of the hovered / pressed states, eased over `seconds` (a CSS transition; 0 = at once) */
float sgGsxHoverAmount(uint state, float seconds) { return sgGsxEaseSlot_(state, SG_GSX_S_HOVER, (state & SG_GSX_I_HOVER) != 0u, seconds); }
float sgGsxActiveAmount(uint state, float seconds) { return sgGsxEaseSlot_(state, SG_GSX_S_ACTIVE, (state & SG_GSX_I_ACTIVE) != 0u, seconds); }
float sgGsxFocusAmount(uint state) { return (state & SG_GSX_I_FOCUS) != 0u ? 1.0 : 0.0; }
float sgGsxDisabledAmount() { return (_sgGsxCurFlags & SG_GSX_F_DISABLED) != 0u ? 1.0 : 0.0; }
/* makes the element draggable: pressing on it and moving starts a drag that carries payload to where it is dropped */
void sgGsxDraggable(uint state, uint payload)
{
    if ((state & SG_GSX_I_PRESS) == 0u || (state >> 16u) == 0u || _sgGsxDrag != 0u) return;
    uint at = _sgGsxArena + SG_GSX_A_DRAG;
    _sgGsxDrag = 1u; _sgGsxDragKey = sg_ui[sgGsxSlotOf_(state)]; _sgGsxDragData = payload; _sgGsxDragFrom = _sgUi.mouse;
    sg_ui[at] = 1u; sg_ui[at + 1u] = _sgGsxDragKey; sg_ui[at + 2u] = payload;
    sg_ui[at + 3u] = floatBitsToUint(_sgUi.mouse.x); sg_ui[at + 4u] = floatBitsToUint(_sgUi.mouse.y);
}
/* the element opened last keeps where it is painted, for sgGsxRect next frame */
void sgGsxTrack() { _sgGsxCurFlags |= SG_GSX_F_TRACK; }
vec4 sgGsxRect(uint state)
{
    if ((state >> 16u) == 0u) return vec4(0.0);
    uint at = sgGsxSlotOf_(state) + SG_GSX_S_RECT;
    return vec4(sgUiF_(at), sgUiF_(at + 1u), sgUiF_(at + 2u), sgUiF_(at + 3u));
}
/* the pointer from the element's top left corner */
vec2 sgGsxLocal(uint state) { return _sgUi.mouse - sgGsxRect(state).xy; }
void sgGsxSetUv(vec4 uv) { sgGsxStore_(SG_GSX_N_UV0, packHalf2x16(uv.xy)); sgGsxMark_(SG_GSX_N_UV0); sgGsxStore_(SG_GSX_N_UV1, packHalf2x16(uv.zw)); sgGsxMark_(SG_GSX_N_UV1); }
/* an input's value after last frame's interaction */
float sgGsxValue(uint state) { return (state >> 16u) != 0u ? uintBitsToFloat(sg_ui[sgGsxSlotOf_(state) + SG_GSX_S_VALUE]) : 0.0; }

/* ---------------------------------------------------------------- a text field
 * A box whose text is typed: a click on it takes the keyboard (the context's text focus, as the kit's field), Enter,
 * Escape, Tab or a press elsewhere gives it back. Its 32 characters live in a second record of the element.
 * sgGsxEntry answers like sgGsxInteract, with SG_GSX_I_FOCUS while it is typed in and SG_GSX_I_CHANGED on the frame
 * a key changed it; sgGsxEntryShow builds what it shows (the text and a caret, or the placeholder, dimmed).
 */
uint sgGsxEntry(uint n)
{
    uint state = sgGsxInteract(n);
    if ((state >> 16u) == 0u) return state;
    uint slot = sgGsxSlotOf_(state), key = sg_ui[slot];
    bool fresh;
    uint more = sgGsxSlot_(sgGsxKey(key, 0x7E87u), fresh);
    sg_ui[slot + SG_GSX_S_MORE] = more;
    state &= ~(SG_GSX_I_FOCUS | SG_GSX_I_CHANGED);
    if (more == 0u) return state;
    bool editing = _sgUi.textFocus == key;
    if ((state & SG_GSX_I_CLICK) != 0u) { editing = true; _sgUi.textFocus = key; }
    else if (editing && _sgUi.pressed && (state & SG_GSX_I_HOVER) == 0u) { editing = false; _sgUi.textFocus = 0u; }
    bool changed = false;
    if (editing && _sgUi.kbd) {
        if (sgKeyPressed(13) > 0.5 || sgKeyPressed(27) > 0.5 || sgKeyPressed(9) > 0.5) { editing = false; _sgUi.textFocus = 0u; }
        else {
            uint len = min(sg_ui[more + 3u], 32u);
            bool shift = sgKeyDown(16);
            if (sgKeyPressed(8) > 0.5 && len > 0u) {
                len--;
                sg_ui[more + 4u + (len >> 2u)] &= ~(0xFFu << ((len & 3u) * 8u));
                changed = true;
            }
            for (uint k = 32u; k < 223u; k++) {
                if (sgKeyPressed(int(k)) < 0.5 || len >= 32u) continue;
                uint ch = 0u;
                if (k == 32u) ch = 32u;
                else if (k >= 65u && k <= 90u) ch = shift ? k : k + 32u;
                else if (k >= 48u && k <= 57u) ch = shift ? uint[10](41u, 33u, 64u, 35u, 36u, 37u, 94u, 38u, 42u, 40u)[k - 48u] : k;
                else if (k == 189u) ch = shift ? 95u : 45u;
                else if (k == 190u) ch = shift ? 62u : 46u;
                else if (k == 188u) ch = shift ? 60u : 44u;
                else if (k == 191u) ch = shift ? 63u : 47u;
                else if (k == 186u) ch = shift ? 58u : 59u;
                else if (k == 187u) ch = shift ? 43u : 61u;
                else if (k == 222u) ch = shift ? 34u : 39u;
                if (ch == 0u) continue;
                uint w = more + 4u + (len >> 2u), sh = (len & 3u) * 8u;
                sg_ui[w] = (sg_ui[w] & ~(0xFFu << sh)) | (ch << sh);
                len++;
                changed = true;
            }
            sg_ui[more + 3u] = len;
        }
    }
    if (editing) sgGsxSetC(SG_GSX_N_BORDER, _sgUi.accent);
    return state | (editing ? SG_GSX_I_FOCUS : 0u) | (changed ? SG_GSX_I_CHANGED : 0u);
}
SgText sgGsxEntryText(uint state)
{
    SgText t = sgTextEmpty();
    uint more = (state >> 16u) != 0u ? sg_ui[sgGsxSlotOf_(state) + SG_GSX_S_MORE] : 0u;
    if (more == 0u) return t;
    t.len = min(sg_ui[more + 3u], 32u);
    { uint o = more + 4u; t.c[0] = uvec4(sg_ui[o], sg_ui[o + 1u], sg_ui[o + 2u], sg_ui[o + 3u]); t.c[1] = uvec4(sg_ui[o + 4u], sg_ui[o + 5u], sg_ui[o + 6u], sg_ui[o + 7u]); }
    return t;
}
/* a controlled field shows the value it is given: what was typed stays only if the handler took it */
void sgGsxEntryValue(uint state, SgText v)
{
    uint more = (state >> 16u) != 0u ? sg_ui[sgGsxSlotOf_(state) + SG_GSX_S_MORE] : 0u;
    if (more == 0u) return;
    uint len = min(v.len, 32u);
    sg_ui[more + 3u] = len;
    _sgTextRead = v;
    for (uint w = 0u; w < 8u; w++) {
        uint keep = w * 4u + 4u <= len ? 0xFFFFFFFFu : w * 4u >= len ? 0u : (1u << ((len - w * 4u) * 8u)) - 1u;
        sg_ui[more + 4u + w] = SG_TEXT_WORD(w) & keep;
    }
}
void sgGsxEntryShow(uint n, uint state, SgText placeholder)
{
    SgText t = sgGsxEntryText(state);
    bool editing = (state & SG_GSX_I_FOCUS) != 0u, hint = t.len == 0u && !editing;
    if (hint) t = placeholder;
    if (editing && fract(iTime * 1.6) < 0.6) sgTextPut(t, 124u);
    uint line = sgGsxOpen(SG_GSX_BOX, 3u);
    sgGsxSetE(SG_GSX_E_ROW, 1); sgGsxSetE(SG_GSX_E_NOPOINTER, 1); sgGsxSetE(SG_GSX_E_NOWRAP, 1);
    if (hint) sgGsxSetF(SG_GSX_N_OPACITY, 0.45);
    sgGsxText(line, t);
    sgGsxAddNode(n, line);
}

/* a deferred component builds its tree and no more: the layout and the paint are the engine's (shaders/engine/ui_gsx.glsl) */
#if !defined(SG_GSX_DEFERRED) || defined(SG_GSX_ENGINE)
/* ================================================================ layout */

/* a walk's view of the element it is at: the header, loaded once */
struct SgGsxNode { uint n, flags, m0, m1, units; };

SgGsxNode sgGsxLoad_(uint n)
{
    uint b = _sgGsxNodeBase + n * SG_GSX_NODE_WORDS;
    return SgGsxNode(n, sg_ui[b + SG_GSX_N_FLAGS], sg_ui[b + SG_GSX_N_MASK0], sg_ui[b + SG_GSX_N_MASK1], sg_ui[b + SG_GSX_N_UNITS]);
}
/* a style word: its value, or the default without touching memory */
float sgGsxV_(SgGsxNode e, uint f, float unset) { return sgGsxSet_(e.m0, e.m1, f) ? uintBitsToFloat(SG_GSX_W(e.n, f)) : unset; }
uint  sgGsxU_(SgGsxNode e, uint f, uint unset) { return sgGsxSet_(e.m0, e.m1, f) ? SG_GSX_W(e.n, f) : unset; }
uint  sgGsxUnit_(SgGsxNode e, uint f) { return (e.units >> ((f - SG_GSX_N_STYLE) * 2u)) & 3u; }
/* a length against ref (the parent's size, < 0 when unknown), or auto_ */
float sgGsxLen_(SgGsxNode e, uint f, float ref, float auto_)
{
    uint unit = sgGsxUnit_(e, f);
    if (unit == 0u) return auto_;
    float v = uintBitsToFloat(SG_GSX_W(e.n, f));
    if (unit == 1u) return v;
    return ref >= 0.0 ? v * 0.01 * ref : auto_;
}
float sgGsxClampW_(SgGsxNode e, float w, float ref)
{
    w = min(w, sgGsxLen_(e, SG_GSX_N_MAXW, ref, 1e9));
    return max(w, sgGsxLen_(e, SG_GSX_N_MINW, ref, 0.0));
}
float sgGsxClampH_(SgGsxNode e, float h, float ref)
{
    h = min(h, sgGsxLen_(e, SG_GSX_N_MAXH, ref, 1e9));
    return max(h, sgGsxLen_(e, SG_GSX_N_MINH, ref, 0.0));
}
vec2 sgGsxHalves_(uint n, uint f) { return unpackHalf2x16(SG_GSX_W(n, f)); }
bool sgGsxContainer_(uint flags) { uint k = flags & 7u; return k == SG_GSX_BOX || k == SG_GSX_BUTTON || k == SG_GSX_FRAGMENT; }

/* the text style an element hands to the elements inside it */
struct SgGsxInk {
    uint color, font, flags, outline, shadow, accent;
    float size, weight, lineHeight, tracking, outlineWidth, shadowBlur, shadowX, shadowY;
};
SgGsxInk _sgGsxInk[SG_GSX_DEPTH];

SgGsxInk sgGsxInkOf_(SgGsxNode e, SgGsxInk up)
{
    if ((e.m1 & SG_GSX_M1_INK) != 0u) {
        up.color = sgGsxU_(e, SG_GSX_N_COLOR, up.color);
        up.size = sgGsxV_(e, SG_GSX_N_FONTSIZE, up.size);
        up.weight = sgGsxV_(e, SG_GSX_N_WEIGHT, up.weight);
        up.lineHeight = sgGsxV_(e, SG_GSX_N_LINEH, up.lineHeight);
        up.tracking = sgGsxV_(e, SG_GSX_N_TRACKING, up.tracking);
        up.font = sgGsxU_(e, SG_GSX_N_FONT, up.font);
        up.outline = sgGsxU_(e, SG_GSX_N_OUTLINE, up.outline);
        up.outlineWidth = sgGsxV_(e, SG_GSX_N_OUTLINEW, up.outlineWidth);
        up.shadow = sgGsxU_(e, SG_GSX_N_TSHADOW, up.shadow);
        up.shadowBlur = sgGsxV_(e, SG_GSX_N_TSHADOWBLUR, up.shadowBlur);
        up.shadowX = sgGsxV_(e, SG_GSX_N_TSHADOWX, up.shadowX);
        up.shadowY = sgGsxV_(e, SG_GSX_N_TSHADOWY, up.shadowY);
        up.accent = sgGsxU_(e, SG_GSX_N_ACCENT, up.accent);
    }
    if ((e.flags & SG_GSX_F_ALIGNSET) != 0u) up.flags = (up.flags & ~SG_GSX_F_TEXTALIGN) | (e.flags & SG_GSX_F_TEXTALIGN);
    if ((e.flags & SG_GSX_F_NOWRAPSET) != 0u) up.flags = (up.flags & ~SG_GSX_F_NOWRAP) | (e.flags & SG_GSX_F_NOWRAP);
    return up;
}

/* the kernel's line breaking (ui_text.comp): the widest line, the longest word and the line count at maxW */
void sgGsxTextMeasure_(uint n, float maxW, bool wrap, out float width, out float longest, out int lines)
{
    uint at = _sgGsxTextBase + SG_GSX_W(n, SG_GSX_N_TEXT) * SG_GSX_TEXT_WORDS;
    uint len = min(sg_ui[at], SG_TEXT_MAX);
    float size = sgGsxF_(n, SG_GSX_N_FONTSIZE), tracking = sgGsxF_(n, SG_GSX_N_TRACKING);
    uint gbase = sg_ui[SG_UI_OFF_GLYPH] + SG_GSX_W(n, SG_GSX_N_FONT) * 256u * 8u;
    width = 0.0; longest = 0.0; lines = 1;
    float x = 0.0, wAtSpace = 0.0, xAfterSpace = 0.0, word = 0.0;
    int lastSpace = -1, ls = 0;
    uint chars = 0u;
    for (uint i = 0u; i < len; i++) {
        if ((i & 3u) == 0u) chars = sg_ui[at + 1u + (i >> 2u)];
        uint ch = (chars >> ((i & 3u) * 8u)) & 0xFFu;
        if (ch == 10u) { width = max(width, x); lines++; ls = int(i) + 1; x = 0.0; lastSpace = -1; word = 0.0; continue; }
        float adv = uintBitsToFloat(sg_ui[gbase + ch * 8u + 6u]) * size + tracking;
        if (wrap && ch != 32u && x + adv > maxW && lastSpace >= ls && lines < 24) {
            width = max(width, wAtSpace); lines++;
            ls = lastSpace + 1;
            x -= xAfterSpace;
            lastSpace = -1;
        }
        if (ch == 32u) { lastSpace = int(i); wAtSpace = x; xAfterSpace = x + adv; word = 0.0; }
        else { word += adv; longest = max(longest, word); }
        x += adv;
    }
    width = max(width, x);
}

uint _sgGsxRecords, _sgGsxRuns;   /* the records and text runs the paint will need (reserved at once) */

/* walk 1, on the way down: the text style for the elements inside; returns the first child to visit */
uint sgGsxStyleDown_(uint n, int d)
{
    SgGsxNode e = sgGsxLoad_(n);
    if ((e.flags & 7u) == SG_GSX_TEXT) return 0u;
    _sgGsxInk[d] = sgGsxInkOf_(e, _sgGsxInk[d - 1]);
    return (e.flags & SG_GSX_F_HIDDEN) != 0u || !sgGsxContainer_(e.flags) ? 0u : SG_GSX_W(n, SG_GSX_N_DOWN) & 0xFFFFu;
}

/* walk 1, on the way up: what the parent needs: the widths the element asks for, its edges, its summary */
void sgGsxIntrinsic_(uint n, int d)
{
    SgGsxNode e = sgGsxLoad_(n);
    uint kind = e.flags & 7u;
    if (kind == SG_GSX_TEXT) {
        /* a text keeps the style it is drawn with in its own words */
        SgGsxInk ink = _sgGsxInk[d - 1];
        bool nowrap = (ink.flags & SG_GSX_F_NOWRAP) != 0u;
        SG_GSX_W(n, SG_GSX_N_COLOR) = ink.color;
        SG_GSX_W(n, SG_GSX_N_FONT) = min(ink.font, max(sg_ui[SG_UI_FONTS], 1u) - 1u);
        sgGsxPut_(n, SG_GSX_N_FONTSIZE, ink.size); sgGsxPut_(n, SG_GSX_N_WEIGHT, ink.weight);
        sgGsxPut_(n, SG_GSX_N_LINEH, ink.lineHeight); sgGsxPut_(n, SG_GSX_N_TRACKING, ink.tracking);
        uint sum = SG_GSX_C_FLOWS | SG_GSX_C_TEXT | SG_GSX_C_HAUTO | (nowrap ? SG_GSX_C_NOWRAP : 0u) | (((ink.flags >> 17u) & 3u) << 16u);
        bool outlined = ink.outlineWidth > 0.0 && (ink.outline >> 24u) != 0u, shadowed = (ink.shadow >> 24u) != 0u;
        SG_GSX_W(n, SG_GSX_N_OUTLINE) = outlined ? ink.outline : 0u;
        sgGsxPut_(n, SG_GSX_N_OUTLINEW, outlined ? ink.outlineWidth : 0.0);
        if (shadowed) {
            sum |= SG_GSX_C_TSHADOW;
            SG_GSX_W(n, SG_GSX_N_TSHADOW) = ink.shadow; sgGsxPut_(n, SG_GSX_N_TSHADOWBLUR, ink.shadowBlur);
            sgGsxPut_(n, SG_GSX_N_TSHADOWX, ink.shadowX); sgGsxPut_(n, SG_GSX_N_TSHADOWY, ink.shadowY);
        }
        float wide, narrow;
        int lines;
        sgGsxTextMeasure_(n, 1e9, false, wide, narrow, lines);
        wide = ceil(wide + 0.5);
        sgGsxPut_(n, SG_GSX_N_OW, wide);
        sgGsxPut_(n, SG_GSX_N_ON, nowrap ? wide : ceil(narrow + 0.5));
        SG_GSX_W(n, SG_GSX_N_SUM) = sum;
        _sgGsxRecords += min(sg_ui[_sgGsxTextBase + SG_GSX_W(n, SG_GSX_N_TEXT) * SG_GSX_TEXT_WORDS], SG_TEXT_MAX) * (shadowed ? 2u : 1u);
        _sgGsxRuns += shadowed ? 2u : 1u;
        return;
    }

    uint sum = 0u;
    float wide = 0.0, narrow = 0.0;
    if (kind == SG_GSX_RANGE) { wide = 240.0; narrow = 60.0; _sgGsxRecords += 3u; }
    else if (kind == SG_GSX_CHECKBOX) { wide = 51.0; narrow = 51.0; _sgGsxRecords += 2u; }
    else if (kind == SG_GSX_IMAGE) _sgGsxRecords += 1u;
    else if ((e.flags & SG_GSX_F_HIDDEN) == 0u) {
        bool row = (e.flags & SG_GSX_F_ROW) != 0u, wrap = (e.flags & SG_GSX_F_WRAP) != 0u;
        int count = 0;
        for (uint c = SG_GSX_W(n, SG_GSX_N_DOWN) & 0xFFFFu; c != 0u; c = SG_GSX_W(c, SG_GSX_N_UP) >> 16u) {
            uint cs = SG_GSX_W(c, SG_GSX_N_SUM);
            if ((cs & SG_GSX_C_ABSOLUTE) != 0u) sum |= SG_GSX_C_ANYABS;
            if ((cs & SG_GSX_C_FLOWS) == 0u) continue;
            if ((cs & SG_GSX_C_GROWS) != 0u) sum |= SG_GSX_C_ANYGROW;
            float w = sgGsxF_(c, SG_GSX_N_OW), m = sgGsxF_(c, SG_GSX_N_ON);
            if (row) { wide += w; narrow = wrap ? max(narrow, m) : narrow + m; }
            else { wide = max(wide, w); narrow = max(narrow, m); }
            count++;
        }
        if (row && count > 1) {
            float gap = sgGsxV_(e, SG_GSX_N_COLGAP, 0.0) * float(count - 1);
            wide += gap;
            if (!wrap) narrow += gap;
        }
        if ((e.flags & SG_GSX_F_CLIP) != 0u) narrow = 0.0;
    }
    if ((e.m0 & SG_GSX_M0_FILL) != 0u) _sgGsxRecords += 1u;
    if ((e.m0 & SG_GSX_M0_SHADOW) != 0u) _sgGsxRecords += 1u;
    if ((e.m1 & SG_GSX_M1_GRID) != 0u) _sgGsxRecords += 1u;
    if ((e.flags & SG_GSX_F_FOCUSABLE) != 0u) _sgGsxRecords += 1u;
    if ((e.flags & SG_GSX_F_SCROLL) != 0u) _sgGsxRecords += 1u;

    vec2 pad = vec2(2.0 * sgGsxV_(e, SG_GSX_N_BORDERW, 0.0)), mar = vec2(0.0);
    if ((e.m0 & SG_GSX_M0_EDGES) != 0u) {
        pad += vec2(sgGsxV_(e, SG_GSX_N_PADDING, 0.0) + sgGsxV_(e, SG_GSX_N_PADDING + 2u, 0.0), sgGsxV_(e, SG_GSX_N_PADDING + 1u, 0.0) + sgGsxV_(e, SG_GSX_N_PADDING + 3u, 0.0));
        mar = vec2(sgGsxV_(e, SG_GSX_N_MARGIN, 0.0) + sgGsxV_(e, SG_GSX_N_MARGIN + 2u, 0.0), sgGsxV_(e, SG_GSX_N_MARGIN + 1u, 0.0) + sgGsxV_(e, SG_GSX_N_MARGIN + 3u, 0.0));
    }
    wide += pad.x; narrow += pad.x;
    uint wunit = sgGsxUnit_(e, SG_GSX_N_WIDTH), hunit = sgGsxUnit_(e, SG_GSX_N_HEIGHT);
    if (wunit == 1u) { wide = sgGsxF_(n, SG_GSX_N_WIDTH); narrow = wide; sum |= SG_GSX_C_WFIXED; }
    bool limits = sgGsxUnit_(e, SG_GSX_N_MINW) != 0u || sgGsxUnit_(e, SG_GSX_N_MAXW) != 0u;
    if (limits) { wide = sgGsxClampW_(e, wide, -1.0); narrow = min(sgGsxClampW_(e, narrow, -1.0), wide); }
    sgGsxPut_(n, SG_GSX_N_OW, wide + mar.x);
    sgGsxPut_(n, SG_GSX_N_ON, narrow + mar.x);
    SG_GSX_W(n, SG_GSX_N_PADS) = packHalf2x16(pad);
    SG_GSX_W(n, SG_GSX_N_MARS) = packHalf2x16(mar);

    if ((e.flags & SG_GSX_F_HIDDEN) == 0u) sum |= (e.flags & SG_GSX_F_ABSOLUTE) != 0u ? SG_GSX_C_ABSOLUTE : SG_GSX_C_FLOWS;
    sum |= ((e.flags >> 12u) & 7u) << 4u;
    if (sgGsxV_(e, SG_GSX_N_GROW, 0.0) > 0.0) sum |= SG_GSX_C_GROWS;
    if (limits || wunit == 2u || sgGsxUnit_(e, SG_GSX_N_BASIS) != 0u || sgGsxSet_(e.m0, e.m1, SG_GSX_N_SHRINK)) sum |= SG_GSX_C_DETAILS;
    if (hunit == 0u) sum |= SG_GSX_C_HAUTO;
    if (hunit == 2u || sgGsxUnit_(e, SG_GSX_N_MINH) != 0u || sgGsxUnit_(e, SG_GSX_N_MAXH) != 0u) sum |= SG_GSX_C_HDETAILS;
    SG_GSX_W(n, SG_GSX_N_SUM) = sum;
    /* a widget draws with the accent it inherits */
    if ((e.flags & SG_GSX_F_FOCUSABLE) != 0u) SG_GSX_W(n, SG_GSX_N_ACCENT) = _sgGsxInk[d].accent;
}

/* 0 stretch, 1 start, 2 center, 3 end */
uint sgGsxAlignOf_(uint parentFlags, uint childSum)
{
    uint self = (childSum >> 4u) & 7u;
    return self != 0u ? self - 1u : (parentFlags >> 9u) & 7u;
}
float sgGsxMarX_(uint c, uint cs) { return (cs & SG_GSX_C_TEXT) != 0u ? 0.0 : sgGsxHalves_(c, SG_GSX_N_MARS).x; }
float sgGsxMarY_(uint c, uint cs) { return (cs & SG_GSX_C_TEXT) != 0u ? 0.0 : sgGsxHalves_(c, SG_GSX_N_MARS).y; }

/* a row's children: flex base sizes, lines, grow and shrink */
void sgGsxRowWidths_(SgGsxNode e, float cw)
{
    bool wrap = (e.flags & SG_GSX_F_WRAP) != 0u;
    float gap = sgGsxV_(e, SG_GSX_N_COLGAP, 0.0);
    uint lineFirst = SG_GSX_W(e.n, SG_GSX_N_DOWN) & 0xFFFFu;
    uint line = 0u;
    while (lineFirst != 0u) {
        /* the line: children from lineFirst while they fit */
        float used = 0.0, grow = 0.0, shrink = 0.0;
        int count = 0;
        uint next = 0u;
        for (uint c = lineFirst; c != 0u; c = SG_GSX_W(c, SG_GSX_N_UP) >> 16u) {
            uint cs = SG_GSX_W(c, SG_GSX_N_SUM);
            if ((cs & SG_GSX_C_FLOWS) == 0u) continue;
            float mar = sgGsxMarX_(c, cs);
            float base = sgGsxF_(c, SG_GSX_N_OW) - mar, factor = 1.0;
            if ((cs & SG_GSX_C_DETAILS) != 0u) {
                SgGsxNode ce = sgGsxLoad_(c);
                float basis = sgGsxLen_(ce, SG_GSX_N_BASIS, cw, -1.0);
                base = sgGsxClampW_(ce, basis >= 0.0 ? basis : sgGsxLen_(ce, SG_GSX_N_WIDTH, cw, base), cw);
                factor = sgGsxV_(ce, SG_GSX_N_SHRINK, 1.0);
            }
            if (wrap && count > 0 && used + gap + base + mar > cw + 0.01) { next = c; break; }
            used += base + mar + (count > 0 ? gap : 0.0);
            if ((cs & SG_GSX_C_GROWS) != 0u) grow += sgGsxF_(c, SG_GSX_N_GROW);
            shrink += factor * base;
            sgGsxPut_(c, SG_GSX_N_W, base);
            SG_GSX_W(c, SG_GSX_N_LINE) = line;
            count++;
        }
        float free = cw - used;
        /* two rounds: a child that hits its limit keeps it and the others share what is left */
        for (int round = 0; round < 2 && abs(free) > 0.01; round++) {
            float total = free > 0.0 ? grow : shrink;
            if (total <= 0.0) break;
            float given = 0.0;
            for (uint c = lineFirst; c != next; c = SG_GSX_W(c, SG_GSX_N_UP) >> 16u) {
                uint cs = SG_GSX_W(c, SG_GSX_N_SUM);
                if ((cs & SG_GSX_C_FLOWS) == 0u || (free > 0.0 && (cs & SG_GSX_C_GROWS) == 0u)) continue;
                uint held = SG_GSX_W(c, SG_GSX_N_LINE);
                if ((held & 0x8000u) != 0u) continue;
                float w = sgGsxF_(c, SG_GSX_N_W);
                float share = free > 0.0 ? sgGsxF_(c, SG_GSX_N_GROW) : w, lo = 0.0, hi = 1e9;
                if (free < 0.0) lo = min(sgGsxF_(c, SG_GSX_N_ON) - sgGsxMarX_(c, cs), w);
                if ((cs & SG_GSX_C_DETAILS) != 0u) {
                    SgGsxNode ce = sgGsxLoad_(c);
                    if (free < 0.0) share = sgGsxV_(ce, SG_GSX_N_SHRINK, 1.0) * w;
                    if (sgGsxUnit_(ce, SG_GSX_N_MINW) != 0u) lo = sgGsxLen_(ce, SG_GSX_N_MINW, cw, 0.0);
                    hi = sgGsxLen_(ce, SG_GSX_N_MAXW, cw, 1e9);
                }
                if (share <= 0.0) continue;
                float want = w + free * share / total;
                float got = clamp(want, min(lo, hi), hi);
                if (abs(got - want) > 0.01) {
                    SG_GSX_W(c, SG_GSX_N_LINE) = held | 0x8000u;
                    if (free > 0.0) grow -= share; else shrink -= share;
                }
                given += got - w;
                sgGsxPut_(c, SG_GSX_N_W, got);
            }
            free -= given;
        }
        lineFirst = next;
        line++;
    }
}

/* walk 2, on the way down: the widths of the children; returns the first child to visit */
uint sgGsxChildWidths_(uint n)
{
    SgGsxNode e = sgGsxLoad_(n);
    if (!sgGsxContainer_(e.flags) || (e.flags & SG_GSX_F_HIDDEN) != 0u) return 0u;
    uint first = SG_GSX_W(n, SG_GSX_N_DOWN) & 0xFFFFu;
    if (first == 0u) return 0u;
    uint sum = SG_GSX_W(n, SG_GSX_N_SUM);
    float w = sgGsxF_(n, SG_GSX_N_W);
    float cw = max(w - sgGsxHalves_(n, SG_GSX_N_PADS).x, 0.0);
    bool row = (e.flags & SG_GSX_F_ROW) != 0u;
    if (row) sgGsxRowWidths_(e, cw);
    if (row && (sum & SG_GSX_C_ANYABS) == 0u) return first;
    float pw = max(w - 2.0 * sgGsxV_(e, SG_GSX_N_BORDERW, 0.0), 0.0);
    for (uint c = first; c != 0u; c = SG_GSX_W(c, SG_GSX_N_UP) >> 16u) {
        uint cs = SG_GSX_W(c, SG_GSX_N_SUM);
        if ((cs & (SG_GSX_C_FLOWS | SG_GSX_C_ABSOLUTE)) == 0u || (row && (cs & SG_GSX_C_FLOWS) != 0u)) continue;
        float mar = sgGsxMarX_(c, cs);
        float wide = sgGsxF_(c, SG_GSX_N_OW) - mar;
        if ((cs & SG_GSX_C_ABSOLUTE) != 0u) {
            SgGsxNode ce = sgGsxLoad_(c);
            float cwid = sgGsxLen_(ce, SG_GSX_N_WIDTH, pw, -1.0);
            if (cwid < 0.0) {
                bool pinned = sgGsxUnit_(ce, SG_GSX_N_LEFT) != 0u && sgGsxUnit_(ce, SG_GSX_N_RIGHT) != 0u;
                cwid = pinned ? pw - sgGsxLen_(ce, SG_GSX_N_LEFT, pw, 0.0) - sgGsxLen_(ce, SG_GSX_N_RIGHT, pw, 0.0) - mar : min(wide, pw);
            }
            sgGsxPut_(c, SG_GSX_N_W, max(sgGsxClampW_(ce, cwid, pw), 0.0));
            continue;
        }
        float cwid = (cs & SG_GSX_C_WFIXED) != 0u ? wide : sgGsxAlignOf_(e.flags, cs) == 0u ? cw - mar : min(wide, cw - mar);
        if ((cs & SG_GSX_C_DETAILS) != 0u) {
            SgGsxNode ce = sgGsxLoad_(c);
            cwid = sgGsxClampW_(ce, sgGsxLen_(ce, SG_GSX_N_WIDTH, cw, cwid), cw);
        }
        sgGsxPut_(c, SG_GSX_N_W, max(cwid, 0.0));
        SG_GSX_W(c, SG_GSX_N_LINE) = 0u;
    }
    return first;
}

/* walk 2, on the way up: the height (wrapped text, the content, an explicit one) */
void sgGsxHeight_(uint n)
{
    uint sum = SG_GSX_W(n, SG_GSX_N_SUM);
    if ((sum & SG_GSX_C_TEXT) != 0u) {
        int lines = 1;
        float w = sgGsxF_(n, SG_GSX_N_W);
        if (w + 0.25 < sgGsxF_(n, SG_GSX_N_OW) && (sum & SG_GSX_C_NOWRAP) == 0u) { float width, longest; sgGsxTextMeasure_(n, w + 0.25, true, width, longest, lines); }
        SG_GSX_W(n, SG_GSX_N_LINE) = (SG_GSX_W(n, SG_GSX_N_LINE) & 0xFFFFu) | (uint(lines) << 16u);
        sgGsxPut_(n, SG_GSX_N_H, float(lines) * sgGsxF_(n, SG_GSX_N_LINEH) * sgGsxF_(n, SG_GSX_N_FONTSIZE));
        return;
    }
    SgGsxNode e = sgGsxLoad_(n);
    uint kind = e.flags & 7u;
    float content = 0.0;
    if (kind == SG_GSX_RANGE || kind == SG_GSX_CHECKBOX) content = 28.0;
    else if (kind != SG_GSX_IMAGE && (e.flags & SG_GSX_F_HIDDEN) == 0u) {
        bool row = (e.flags & SG_GSX_F_ROW) != 0u;
        float lineH = 0.0;
        uint line = 0u;
        int count = 0;
        for (uint c = SG_GSX_W(n, SG_GSX_N_DOWN) & 0xFFFFu; c != 0u; c = SG_GSX_W(c, SG_GSX_N_UP) >> 16u) {
            uint cs = SG_GSX_W(c, SG_GSX_N_SUM);
            if ((cs & SG_GSX_C_FLOWS) == 0u) continue;
            float h = sgGsxF_(c, SG_GSX_N_H) + sgGsxMarY_(c, cs);
            if (!row) content += h;
            else {
                uint l = SG_GSX_W(c, SG_GSX_N_LINE) & 0x7FFFu;
                if (l != line) { content += lineH; lineH = 0.0; line = l; }
                lineH = max(lineH, h);
            }
            count++;
        }
        if (row) content += lineH;
        int gaps = row ? int(line) : count - 1;
        if (gaps > 0) content += float(gaps) * sgGsxV_(e, SG_GSX_N_ROWGAP, 0.0);
    }
    sgGsxPut_(n, SG_GSX_N_IH, content);
    float h = sgGsxLen_(e, SG_GSX_N_HEIGHT, -1.0, content + sgGsxHalves_(n, SG_GSX_N_PADS).y);
    if ((sum & SG_GSX_C_HDETAILS) != 0u) h = sgGsxClampH_(e, h, -1.0);
    sgGsxPut_(n, SG_GSX_N_H, h);
}

/* main-axis placement: the offset of the first item and the extra space between items */
void sgGsxJustify_(uint mode, float free, int count, out float lead, out float between)
{
    lead = 0.0; between = 0.0;
    if (free <= 0.0 || count <= 0) { if (mode == 1u) lead = free * 0.5; else if (mode == 2u) lead = free; return; }
    if (mode == 1u) lead = free * 0.5;
    else if (mode == 2u) lead = free;
    else if (mode == 3u) between = count > 1 ? free / float(count - 1) : 0.0;
    else if (mode == 4u) { between = free / float(count); lead = between * 0.5; }
    else if (mode == 5u) { between = free / float(count + 1); lead = between; }
}

void sgGsxPlaceAbsolute_(SgGsxNode e, vec4 box, uint c)
{
    float b = sgGsxV_(e, SG_GSX_N_BORDERW, 0.0);
    vec4 pb = vec4(box.xy + b, box.zw - 2.0 * b);
    SgGsxNode ce = sgGsxLoad_(c);
    float w = sgGsxF_(c, SG_GSX_N_W);
    float h = sgGsxLen_(ce, SG_GSX_N_HEIGHT, pb.w, -1.0);
    bool hasTop = sgGsxUnit_(ce, SG_GSX_N_TOP) != 0u, hasBottom = sgGsxUnit_(ce, SG_GSX_N_BOTTOM) != 0u;
    bool hasLeft = sgGsxUnit_(ce, SG_GSX_N_LEFT) != 0u, hasRight = sgGsxUnit_(ce, SG_GSX_N_RIGHT) != 0u;
    float top = sgGsxLen_(ce, SG_GSX_N_TOP, pb.w, 0.0), bottom = sgGsxLen_(ce, SG_GSX_N_BOTTOM, pb.w, 0.0);
    float left = sgGsxLen_(ce, SG_GSX_N_LEFT, pb.z, 0.0), right = sgGsxLen_(ce, SG_GSX_N_RIGHT, pb.z, 0.0);
    vec4 m = vec4(sgGsxV_(ce, SG_GSX_N_MARGIN, 0.0), sgGsxV_(ce, SG_GSX_N_MARGIN + 1u, 0.0), sgGsxV_(ce, SG_GSX_N_MARGIN + 2u, 0.0), sgGsxV_(ce, SG_GSX_N_MARGIN + 3u, 0.0));
    if (h < 0.0) h = hasTop && hasBottom ? pb.w - top - bottom - m.y - m.w : sgGsxF_(c, SG_GSX_N_H);
    h = max(sgGsxClampH_(ce, h, pb.w), 0.0);
    float x = hasLeft ? pb.x + left + m.x : hasRight ? pb.x + pb.z - right - w - m.z : pb.x + sgGsxV_(e, SG_GSX_N_PADDING, 0.0) + m.x;
    float y = hasTop ? pb.y + top + m.y : hasBottom ? pb.y + pb.w - bottom - h - m.w : pb.y + sgGsxV_(e, SG_GSX_N_PADDING + 1u, 0.0) + m.y;
    sgGsxPut_(c, SG_GSX_N_X, x); sgGsxPut_(c, SG_GSX_N_Y, y); sgGsxPut_(c, SG_GSX_N_H, h);
}

/* the margins of a child: left, top, right, bottom */
vec4 sgGsxMargins_(uint c, uint cs)
{
    if ((cs & SG_GSX_C_TEXT) != 0u || SG_GSX_W(c, SG_GSX_N_MARS) == 0u) return vec4(0.0);
    uint m0 = SG_GSX_W(c, SG_GSX_N_MASK0);
    vec4 m = vec4(0.0);
    for (uint i = 0u; i < 4u; i++) if ((m0 & (1u << (19u + i))) != 0u) m[i] = sgGsxF_(c, SG_GSX_N_MARGIN + i);
    return m;
}
/* a child's height in a parent of content height ch: percentages and limits resolved */
float sgGsxChildHeight_(uint c, uint cs, float ch)
{
    float h = sgGsxF_(c, SG_GSX_N_H);
    if ((cs & SG_GSX_C_HDETAILS) == 0u) return h;
    SgGsxNode ce = sgGsxLoad_(c);
    float resolved = sgGsxClampH_(ce, sgGsxLen_(ce, SG_GSX_N_HEIGHT, ch, h), ch);
    if (resolved != h) sgGsxPut_(c, SG_GSX_N_H, resolved);
    return resolved;
}

/* walk 3, on the way down: where the children are; returns the first child to visit */
uint sgGsxPlaceChildren_(uint n)
{
    SgGsxNode e = sgGsxLoad_(n);
    if (!sgGsxContainer_(e.flags) || (e.flags & SG_GSX_F_HIDDEN) != 0u) return 0u;
    uint first = SG_GSX_W(n, SG_GSX_N_DOWN) & 0xFFFFu;
    if (first == 0u) return 0u;
    uint sum = SG_GSX_W(n, SG_GSX_N_SUM);
    bool row = (e.flags & SG_GSX_F_ROW) != 0u;
    uint justify = (e.flags >> 6u) & 7u;
    vec4 box = vec4(sgGsxF_(n, SG_GSX_N_X), sgGsxF_(n, SG_GSX_N_Y), sgGsxF_(n, SG_GSX_N_W), sgGsxF_(n, SG_GSX_N_H));
    vec2 pads = sgGsxHalves_(n, SG_GSX_N_PADS);
    float b = sgGsxV_(e, SG_GSX_N_BORDERW, 0.0);
    float cx = box.x + sgGsxV_(e, SG_GSX_N_PADDING, 0.0) + b, cy = box.y + sgGsxV_(e, SG_GSX_N_PADDING + 1u, 0.0) + b;
    float cw = max(box.z - pads.x, 0.0), ch = max(box.w - pads.y, 0.0);
    float rowGap = sgGsxV_(e, SG_GSX_N_ROWGAP, 0.0);

    if (!row) {
        float lead = 0.0, between = 0.0;
        if ((sum & SG_GSX_C_ANYGROW) != 0u || justify != 0u) {
            /* the free height: shared by the children that grow, or placed by justify-content */
            float used = 0.0, grow = 0.0;
            int count = 0;
            for (uint c = first; c != 0u; c = SG_GSX_W(c, SG_GSX_N_UP) >> 16u) {
                uint cs = SG_GSX_W(c, SG_GSX_N_SUM);
                if ((cs & SG_GSX_C_FLOWS) == 0u) continue;
                used += sgGsxChildHeight_(c, cs, ch) + sgGsxMarY_(c, cs) + (count > 0 ? rowGap : 0.0);
                if ((cs & SG_GSX_C_GROWS) != 0u) grow += sgGsxF_(c, SG_GSX_N_GROW);
                count++;
            }
            float free = ch - used;
            if (free > 0.0 && grow > 0.0) {
                for (uint c = first; c != 0u; c = SG_GSX_W(c, SG_GSX_N_UP) >> 16u) {
                    uint cs = SG_GSX_W(c, SG_GSX_N_SUM);
                    if ((cs & (SG_GSX_C_FLOWS | SG_GSX_C_GROWS)) != (SG_GSX_C_FLOWS | SG_GSX_C_GROWS)) continue;
                    float h = sgGsxF_(c, SG_GSX_N_H) + free * sgGsxF_(c, SG_GSX_N_GROW) / grow;
                    if ((cs & SG_GSX_C_HDETAILS) != 0u) h = sgGsxClampH_(sgGsxLoad_(c), h, ch);
                    sgGsxPut_(c, SG_GSX_N_H, h);
                }
                free = 0.0;
            }
            sgGsxJustify_(justify, free, count, lead, between);
        }
        float y = cy + lead;
        for (uint c = first; c != 0u; c = SG_GSX_W(c, SG_GSX_N_UP) >> 16u) {
            uint cs = SG_GSX_W(c, SG_GSX_N_SUM);
            if ((cs & SG_GSX_C_FLOWS) == 0u) continue;
            uint align = sgGsxAlignOf_(e.flags, cs);
            vec4 m = sgGsxMargins_(c, cs);
            float x = cx + m.x;
            if (align >= 2u) {
                float w = sgGsxF_(c, SG_GSX_N_W);
                x = align == 2u ? cx + m.x + (cw - w - m.x - m.z) * 0.5 : cx + cw - w - m.z;
            }
            sgGsxPut_(c, SG_GSX_N_X, x);
            sgGsxPut_(c, SG_GSX_N_Y, y + m.y);
            float h = (sum & SG_GSX_C_ANYGROW) != 0u ? sgGsxF_(c, SG_GSX_N_H) : sgGsxChildHeight_(c, cs, ch);
            y += h + m.y + m.w + rowGap + between;
        }
    } else {
        float colGap = sgGsxV_(e, SG_GSX_N_COLGAP, 0.0);
        uint lineStart = first;
        while (lineStart != 0u && (SG_GSX_W(lineStart, SG_GSX_N_SUM) & SG_GSX_C_FLOWS) == 0u) lineStart = SG_GSX_W(lineStart, SG_GSX_N_UP) >> 16u;
        float y = cy;
        bool firstLine = true;
        while (lineStart != 0u) {
            uint line = SG_GSX_W(lineStart, SG_GSX_N_LINE) & 0x7FFFu, next = 0u;
            float lineH = 0.0, used = 0.0;
            int count = 0;
            for (uint c = lineStart; c != 0u; c = SG_GSX_W(c, SG_GSX_N_UP) >> 16u) {
                uint cs = SG_GSX_W(c, SG_GSX_N_SUM);
                if ((cs & SG_GSX_C_FLOWS) == 0u) continue;
                if ((SG_GSX_W(c, SG_GSX_N_LINE) & 0x7FFFu) != line) { next = c; break; }
                vec2 mars = (cs & SG_GSX_C_TEXT) != 0u ? vec2(0.0) : sgGsxHalves_(c, SG_GSX_N_MARS);
                lineH = max(lineH, sgGsxChildHeight_(c, cs, ch) + mars.y);
                used += sgGsxF_(c, SG_GSX_N_W) + mars.x + (count > 0 ? colGap : 0.0);
                count++;
            }
            /* a single line is as tall as the box (its items stretch to it) */
            if (firstLine && next == 0u) lineH = max(lineH, ch);
            firstLine = false;
            float lead, between;
            sgGsxJustify_(justify, cw - used, count, lead, between);
            float x = cx + lead;
            for (uint c = lineStart; c != next; c = SG_GSX_W(c, SG_GSX_N_UP) >> 16u) {
                uint cs = SG_GSX_W(c, SG_GSX_N_SUM);
                if ((cs & SG_GSX_C_FLOWS) == 0u) continue;
                uint align = sgGsxAlignOf_(e.flags, cs);
                vec4 m = sgGsxMargins_(c, cs);
                float h = sgGsxF_(c, SG_GSX_N_H);
                if (align == 0u && (cs & (SG_GSX_C_HAUTO | SG_GSX_C_TEXT)) == SG_GSX_C_HAUTO) {
                    float tall = lineH - m.y - m.w;
                    if ((cs & SG_GSX_C_HDETAILS) != 0u) tall = sgGsxClampH_(sgGsxLoad_(c), tall, ch);
                    tall = max(tall, 0.0);
                    if (tall != h) sgGsxPut_(c, SG_GSX_N_H, tall);
                    h = tall;
                }
                float cyy = align == 2u ? y + m.y + (lineH - h - m.y - m.w) * 0.5 : align == 3u ? y + lineH - h - m.w : y + m.y;
                sgGsxPut_(c, SG_GSX_N_X, x + m.x);
                sgGsxPut_(c, SG_GSX_N_Y, cyy);
                x += sgGsxF_(c, SG_GSX_N_W) + m.x + m.z + colGap + between;
            }
            y += lineH + rowGap;
            lineStart = next;
        }
    }
    if ((sum & SG_GSX_C_ANYABS) != 0u)
        for (uint c = first; c != 0u; c = SG_GSX_W(c, SG_GSX_N_UP) >> 16u)
            if ((SG_GSX_W(c, SG_GSX_N_SUM) & SG_GSX_C_ABSOLUTE) != 0u) sgGsxPlaceAbsolute_(e, box, c);
    return first;
}

/* ================================================================ paint */

/* what an element hands down while painting: the transform p * a + b, the opacity, the clip, pointer-events */
struct SgGsxPaint { float a; vec2 b; float opacity; vec4 clip; bool nopointer; };
SgGsxPaint _sgGsxPaint[SG_GSX_DEPTH];
uint _sgGsxLayer[SG_GSX_LAYERS];
SgGsxPaint _sgGsxLayerPaint[SG_GSX_LAYERS];
int _sgGsxLayers;
uint _sgGsxHotLeaf, _sgGsxHotId, _sgGsxKeyClick;
/* the records and text runs reserved for this tree (sgGsxMount), taken in drawing order */
uint _sgGsxRec, _sgGsxRecEnd, _sgGsxRecBase, _sgGsxRun, _sgGsxRunEnd;
vec4 _sgGsxClip;
float _sgGsxOpacity;

uint sgGsxFade_(uint colour, float opacity)
{
    vec4 c = unpackUnorm4x8(colour);
    c.a *= opacity;
    return packUnorm4x8(c);
}
/* one record: edges (x0, y0, x1, y1) in UI units, packed colours */
void sgGsxRecord_(vec4 edges, uint kind, uint colour, uint colour2, float f0, float f1, uint u0, uint u1)
{
    uint i = _sgGsxRec;
    if (i >= _sgGsxRecEnd) return;
    _sgGsxRec = i + 1u;
    uint at = _sgGsxRecBase + i * 16u;
    float s = _sgUi.scale;
    vec4 rr = edges * s, cc = _sgGsxClip * s;
    sg_ui[at + 0u] = floatBitsToUint(rr.x); sg_ui[at + 1u] = floatBitsToUint(rr.y);
    sg_ui[at + 2u] = floatBitsToUint(rr.z); sg_ui[at + 3u] = floatBitsToUint(rr.w);
    sg_ui[at + 4u] = floatBitsToUint(cc.x); sg_ui[at + 5u] = floatBitsToUint(cc.y);
    sg_ui[at + 6u] = floatBitsToUint(cc.z); sg_ui[at + 7u] = floatBitsToUint(cc.w);
    sg_ui[at + 8u] = colour; sg_ui[at + 9u] = colour2;
    sg_ui[at + 10u] = kind;
    sg_ui[at + 11u] = floatBitsToUint(f0 * s); sg_ui[at + 12u] = floatBitsToUint(f1 * s);
    sg_ui[at + 13u] = u0; sg_ui[at + 14u] = u1;
    sg_ui[at + 15u] = _sgUi.panel;
}

/* a text and, under it, its shadow: runs the text kernel fills (ui_text.comp) */
void sgGsxTextRuns_(uint n, vec4 r, float a)
{
    uint src = _sgGsxTextBase + SG_GSX_W(n, SG_GSX_N_TEXT) * SG_GSX_TEXT_WORDS;
    uint len = min(sg_ui[src], SG_TEXT_MAX);
    uint sum = SG_GSX_W(n, SG_GSX_N_SUM);
    bool shadowed = (sum & SG_GSX_C_TSHADOW) != 0u;
    float sc = _sgUi.scale;
    float size = sgGsxF_(n, SG_GSX_N_FONTSIZE) * a;
    uint align = (sum >> 16u) & 3u;
    if ((SG_GSX_W(n, SG_GSX_N_LINE) >> 16u) > 1u) align |= uint(SG_UI_WRAP);
    uint font = SG_GSX_W(n, SG_GSX_N_FONT);
    float outlineW = sgGsxF_(n, SG_GSX_N_OUTLINEW) * a;
    /* outline width and shadow blur in the distance field's units (the font record's word 4: its spread in ems) */
    float perEm = outlineW > 0.0 || shadowed ? 0.5 / max(sgUiF_(sg_ui[SG_UI_OFF_GLYPH] + font * 256u * 8u + 4u), 1e-3) / max(size, 1e-3) : 0.0;
    vec4 cl = _sgGsxClip * sc;
    for (int pass = shadowed ? 0 : 1; pass < 2; pass++) {
        bool shadow = pass == 0;
        uint k = _sgGsxRun, first = _sgGsxRec;
        if (k >= _sgGsxRunEnd || first + len > _sgGsxRecEnd) return;
        _sgGsxRun = k + 1u; _sgGsxRec = first + len;
        vec4 rr = (shadow ? vec4(r.xy + vec2(sgGsxF_(n, SG_GSX_N_TSHADOWX), sgGsxF_(n, SG_GSX_N_TSHADOWY)) * a, r.zw) : r) * sc;
        uint at = sg_ui[SG_UI_OFF_RUN] + k * 64u;
        sg_ui[at + 0u] = _sgGsxRecBase + first * 16u;
        sg_ui[at + 1u] = len;
        sg_ui[at + 2u] = font;
        sg_ui[at + 3u] = align;
        sg_ui[at + 4u] = floatBitsToUint(rr.x); sg_ui[at + 5u] = floatBitsToUint(rr.y);
        sg_ui[at + 6u] = floatBitsToUint(rr.z + 0.25 * sc); sg_ui[at + 7u] = floatBitsToUint(rr.w);
        sg_ui[at + 8u] = floatBitsToUint(cl.x); sg_ui[at + 9u] = floatBitsToUint(cl.y);
        sg_ui[at + 10u] = floatBitsToUint(cl.z); sg_ui[at + 11u] = floatBitsToUint(cl.w);
        sg_ui[at + 12u] = sgGsxFade_(SG_GSX_W(n, shadow ? SG_GSX_N_TSHADOW : SG_GSX_N_COLOR), _sgGsxOpacity);
        sg_ui[at + 13u] = floatBitsToUint(size * sc);
        sg_ui[at + 14u] = SG_GSX_W(n, SG_GSX_N_WEIGHT);
        sg_ui[at + 15u] = SG_GSX_W(n, SG_GSX_N_LINEH);
        sg_ui[at + 16u] = _sgUi.panel;
        sg_ui[at + 17u] = len;
        for (uint w = 0u; w < (len + 3u) >> 2u; w++) sg_ui[at + 18u + w] = sg_ui[src + 1u + w];
        bool outlined = !shadow && outlineW > 0.0;
        sg_ui[at + 50u] = outlined ? sgGsxFade_(SG_GSX_W(n, SG_GSX_N_OUTLINE), _sgGsxOpacity) : 0u;
        sg_ui[at + 51u] = floatBitsToUint(outlined ? min(outlineW * perEm, 0.45) : 0.0);
        sg_ui[at + 52u] = floatBitsToUint(shadow ? min(sgGsxF_(n, SG_GSX_N_TSHADOWBLUR) * a * perEm, 0.45) : 0.0);
        sg_ui[at + 53u] = floatBitsToUint(sgGsxF_(n, SG_GSX_N_TRACKING) * a * sc);
    }
}

/* paints an element; returns the first child to visit (0: none, or the subtree is drawn later as a layer) */
uint sgGsxPaintNode_(uint n, int d, bool layerRoot)
{
    uint b0 = _sgGsxNodeBase + n * SG_GSX_NODE_WORDS;
    uint flags = sg_ui[b0 + SG_GSX_N_FLAGS];
    if ((flags & SG_GSX_F_HIDDEN) != 0u) return 0u;
    SgGsxPaint up = _sgGsxPaint[d - 1];
    uint kind = flags & 7u;
    vec4 box = vec4(sgGsxF_(n, SG_GSX_N_X), sgGsxF_(n, SG_GSX_N_Y), sgGsxF_(n, SG_GSX_N_W), sgGsxF_(n, SG_GSX_N_H));

    if (kind == SG_GSX_TEXT) {
        _sgGsxClip = up.clip;
        _sgGsxOpacity = up.opacity;
        sgGsxTextRuns_(n, vec4(box.xy * up.a + up.b, box.zw * up.a), up.a);
        return 0u;
    }
    if ((flags & SG_GSX_F_LAYER) != 0u && !layerRoot && _sgGsxLayers < SG_GSX_LAYERS) {
        _sgGsxLayer[_sgGsxLayers] = n; _sgGsxLayerPaint[_sgGsxLayers] = up; _sgGsxLayers++;
        return 0u;
    }

    SgGsxNode e = SgGsxNode(n, flags, sg_ui[b0 + SG_GSX_N_MASK0], sg_ui[b0 + SG_GSX_N_MASK1], 0u);
    SgGsxPaint me = up;
    if ((e.m1 & SG_GSX_M1_PLACED) != 0u) {
        float s = sgGsxV_(e, SG_GSX_N_SCALE, 1.0);
        vec2 local = (box.xy + box.zw * 0.5) * (1.0 - s) + vec2(sgGsxV_(e, SG_GSX_N_TRANSX, 0.0), sgGsxV_(e, SG_GSX_N_TRANSY, 0.0));
        me.a = s * up.a;
        me.b = local * up.a + up.b;
        me.opacity = up.opacity * clamp(sgGsxV_(e, SG_GSX_N_OPACITY, 1.0), 0.0, 1.0);
    }
    me.nopointer = up.nopointer || (flags & (SG_GSX_F_NOPOINTER | SG_GSX_F_DISABLED)) != 0u;
    vec4 r = vec4(box.xy * me.a + me.b, box.zw * me.a);
    if ((flags & SG_GSX_F_CLIP) != 0u) me.clip = vec4(max(up.clip.xy, r.xy), min(up.clip.zw, r.xy + r.zw));
    float scrolled = 0.0, scrollMost = 0.0;
    if ((flags & SG_GSX_F_SCROLL) != 0u) {
        /* a scroll box: what is in it is painted moved up by what its record holds; the wheel over it moves it */
        uint kept = sg_ui[b0 + SG_GSX_N_SLOT];
        if (kept == 0u) { bool fresh; kept = sgGsxSlot_(sg_ui[b0 + SG_GSX_N_KEY], fresh); sg_ui[b0 + SG_GSX_N_SLOT] = kept; }
        scrollMost = max(sgGsxF_(n, SG_GSX_N_IH) + sgGsxHalves_(n, SG_GSX_N_PADS).y - box.w, 0.0);
        float was = kept != 0u ? uintBitsToFloat(sg_ui[kept + SG_GSX_S_VALUE]) : 0.0;
        vec2 at = _sgUi.mouse;
        bool over = _sgUi.mouseOk && !me.nopointer && at.x >= max(r.x, up.clip.x) && at.y >= max(r.y, up.clip.y)
                 && at.x < min(r.x + r.z, up.clip.z) && at.y < min(r.y + r.w, up.clip.w);
        scrolled = clamp(was - (over ? uintBitsToFloat(sg_ui[SG_UI_WHEEL]) : 0.0) * 90.0, 0.0, scrollMost);
        if (kept != 0u && scrolled != was) sg_ui[kept + SG_GSX_S_VALUE] = floatBitsToUint(scrolled);
        me.b.y -= scrolled * me.a;
    }
    _sgGsxPaint[d] = me;
    if (me.opacity <= 0.0) return 0u;

    _sgGsxClip = up.clip;
    _sgGsxOpacity = me.opacity;
    uint key = sg_ui[b0 + SG_GSX_N_KEY];
    vec2 mouse = _sgUi.mouse;
    bool inside = _sgUi.mouseOk && !me.nopointer && mouse.x >= max(r.x, up.clip.x) && mouse.y >= max(r.y, up.clip.y)
               && mouse.x < min(r.x + r.z, up.clip.z) && mouse.y < min(r.y + r.w, up.clip.w);
    vec4 edges = vec4(r.xy, r.xy + r.zw);
    float radius = 0.0;

    if ((e.m0 & SG_GSX_M0_BOX) != 0u || kind == SG_GSX_IMAGE) {
        radius = sgGsxV_(e, SG_GSX_N_RADIUS, 0.0) * me.a;
        uint shadow = sgGsxU_(e, SG_GSX_N_SHADOW, 0u);
        uint bg = sgGsxU_(e, SG_GSX_N_BG, 0u), bg2 = sgGsxU_(e, SG_GSX_N_BG2, 0u), border = sgGsxU_(e, SG_GSX_N_BORDER, 0u);
        float bw = sgGsxV_(e, SG_GSX_N_BORDERW, 0.0) * me.a;
        bool gradient = (bg2 >> 24u) != 0u;
        bool filled = (bg >> 24u) != 0u || gradient || ((border >> 24u) != 0u && bw > 0.0);
        /* the shadow, the box, the image: one record each, written by the same code */
        for (int pass = (shadow >> 24u) != 0u ? 0 : 1; pass < 3; pass++) {
            if (pass == 0) {
                float blur = sgGsxV_(e, SG_GSX_N_SHADOWBLUR, 0.0) * me.a;
                vec2 off = vec2(sgGsxV_(e, SG_GSX_N_SHADOWX, 0.0), sgGsxV_(e, SG_GSX_N_SHADOWY, 0.0)) * me.a;
                sgGsxRecord_(edges + vec4(off, off) + vec4(-blur, -blur, blur, blur), SG_UI_SHADOW, sgGsxFade_(shadow, me.opacity), 0u, radius + blur, max(blur, 0.5), 0u, 0u);
            } else if (pass == 1) {
                if (filled) sgGsxRecord_(edges, SG_UI_BOX | (gradient ? SG_UI_GRADIENT : 0u), sgGsxFade_(bg, me.opacity), sgGsxFade_(gradient ? bg2 : border, me.opacity),
                                         radius, bw, gradient ? sgGsxFade_(border, me.opacity) : 0u, 0u);
            } else if (kind == SG_GSX_IMAGE) {
                /* a part given with its u1 negative is shown turned a quarter (the sign of that half) */
                uint uv1 = sgGsxU_(e, SG_GSX_N_UV1, packHalf2x16(vec2(1.0)));
                sgGsxRecord_(edges, SG_UI_IMAGE | ((uv1 & 0x8000u) != 0u ? SG_UI_TURNED : 0u), sgGsxFade_(sgGsxU_(e, SG_GSX_N_TINT, 0xFFFFFFFFu), me.opacity), uv1 & ~0x8000u,
                             radius, 0.0, sg_ui[b0 + SG_GSX_N_TEXTURE], sgGsxU_(e, SG_GSX_N_UV0, 0u));
            }
        }
    }
    if ((e.m1 & SG_GSX_M1_GRID) != 0u)
        sgGsxRecord_(edges, SG_UI_GRID, sgGsxFade_(sgGsxU_(e, SG_GSX_N_GRIDCOLOR, 0x30FFFFFFu), me.opacity), 0u,
                     sgGsxV_(e, SG_GSX_N_GRIDCELL, 64.0) * me.a, sgGsxV_(e, SG_GSX_N_GRIDW, 1.0) * me.a, 0u, 0u);
    if (scrollMost > 0.0) {
        /* how far it is scrolled: a thumb on the right edge */
        float shown = r.w / (r.w + scrollMost * me.a), top = r.y + (r.w - r.w * shown) * (scrolled / scrollMost);
        sgGsxRecord_(vec4(r.x + r.z - 7.0 * me.a, top + 3.0 * me.a, r.x + r.z - 3.0 * me.a, top + r.w * shown - 3.0 * me.a), SG_UI_BOX,
                     sgGsxFade_(0x50FFFFFFu, me.opacity), 0u, 2.0 * me.a, 0.0, 0u, 0u);
    }
    if ((flags & SG_GSX_F_TRACK) != 0u) {
        uint kept = sg_ui[b0 + SG_GSX_N_SLOT];
        if (kept != 0u) for (uint i = 0u; i < 4u; i++) sg_ui[kept + SG_GSX_S_RECT + i] = floatBitsToUint(r[i]);
    }

    bool focused = false;
    if ((flags & SG_GSX_F_FOCUSABLE) != 0u && !me.nopointer) {
        uint fi = _sgUi.focusSeq++;
        focused = !(_sgUi.modalLast && fi < _sgUi.modalBase) && _sgUi.nav && fi == _sgUi.focus;
        if (focused && _sgUi.accept) _sgGsxKeyClick = key;
        if (inside && _sgUi.released && _sgGsxHotOk && _sgUi.hot == key) _sgUi.focus = fi;
    }

    if (kind == SG_GSX_RANGE || kind == SG_GSX_CHECKBOX) {
        /* the inputs: a slider and a switch. They show the value they are given; what the pointer or the keys
           make of it goes to the element's record, for the onChange of the next frame */
        uint slot = sg_ui[b0 + SG_GSX_N_SLOT];
        uint own = SG_GSX_W(n, SG_GSX_N_ACCENT);
        uint accent = own != 0u ? own : sgUiPack_(_sgUi.accent);
        float before = sgGsxV_(e, SG_GSX_N_VALUE, 0.0), after = before, t = before > 0.5 ? 1.0 : 0.0;
        bool held = !me.nopointer && _sgUi.down && sgGsxInPath_(SG_GSX_A_ACTIVE, _sgGsxActiveCount, _sgGsxActiveBits, key);
        float h = min(r.w, 28.0 * me.a), cy = r.y + r.w * 0.5;
        vec4 track, knob;
        if (kind == SG_GSX_RANGE) {
            float lo = sgGsxV_(e, SG_GSX_N_MIN, 0.0), hi = sgGsxV_(e, SG_GSX_N_MAX, 1.0), step = sgGsxV_(e, SG_GSX_N_STEP, 0.0);
            float span = hi - lo, x0 = r.x + h * 0.5, len = max(r.z - h, 1.0);
            if (held && span != 0.0) after = lo + clamp((mouse.x - x0) / len, 0.0, 1.0) * span;
            if (focused && _sgUi.navX != 0) after += float(_sgUi.navX) * (step > 0.0 ? step : span * 0.05);
            if (step > 0.0) after = lo + floor((after - lo) / step + 0.5) * step;
            after = clamp(after, min(lo, hi), max(lo, hi));
            t = span != 0.0 ? clamp((after - lo) / span, 0.0, 1.0) : 0.0;
            track = vec4(x0, cy - h * 0.14, x0 + len, cy + h * 0.14);
            knob = vec4(x0 + len * t - h * 0.5, cy - h * 0.5, x0 + len * t + h * 0.5, cy + h * 0.5);
        } else {
            bool clicked = (inside && _sgUi.released && _sgGsxHotOk && _sgUi.hot == key
                            && sgGsxInPath_(SG_GSX_A_ACTIVE, _sgGsxActiveCount, _sgGsxActiveBits, key)) || (focused && _sgUi.accept);
            if (clicked) after = before > 0.5 ? 0.0 : 1.0;
            if (focused && _sgUi.navX != 0) after = _sgUi.navX > 0 ? 1.0 : 0.0;
            float w = h * 1.8;
            track = vec4(r.x, cy - h * 0.5, r.x + w, cy + h * 0.5);
            float k = h - 6.0 * me.a, kx = track.x + 3.0 * me.a + (w - h) * t;
            knob = vec4(kx, cy - k * 0.5, kx + k, cy + k * 0.5);
        }
        if (slot != 0u) {
            if (after != before) sg_ui[slot + SG_GSX_S_VALUE] = floatBitsToUint(after);
            uint sf = sg_ui[slot + SG_GSX_S_FLAGS];
            if (((sf & 2u) != 0u) != (after != before)) sg_ui[slot + SG_GSX_S_FLAGS] = sf ^ 2u;
        }
        /* the track, the filled part, the knob */
        for (int part = 0; part < 3; part++) {
            vec4 pe = part == 2 ? knob : track;
            uint colour = part == 2 ? 0xFFF5F0EBu : accent;
            if (part == 0) colour = kind == SG_GSX_RANGE || t < 0.5 ? 0x24FFFFFFu : accent;
            if (part == 1) { if (kind != SG_GSX_RANGE) continue; pe.z = track.x + (track.z - track.x) * t; }
            sgGsxRecord_(pe, SG_UI_BOX, sgGsxFade_(colour, me.opacity), 0u, (pe.w - pe.y) * 0.5, 0.0, 0u, 0u);
        }
        edges = kind == SG_GSX_RANGE ? knob : track;
        radius = (edges.w - edges.y) * 0.5;
    }
    if (focused) {
        uint own = SG_GSX_W(n, SG_GSX_N_ACCENT);
        float grow = 3.0 * me.a;
        sgGsxRecord_(edges + vec4(-grow, -grow, grow, grow), SG_UI_BOX, 0u, sgGsxFade_(own != 0u ? own : sgUiPack_(_sgUi.accent), me.opacity), radius + grow, 2.0 * me.a, 0u, 0u);
    }
    if ((flags & SG_GSX_F_FOCUSABLE) != 0u) {
        uint slot = sg_ui[b0 + SG_GSX_N_SLOT];
        if (slot != 0u) {
            uint sf = sg_ui[slot + SG_GSX_S_FLAGS];
            if (((sf & 4u) != 0u) != focused) sg_ui[slot + SG_GSX_S_FLAGS] = sf ^ 4u;
        }
    }
    if (inside && key > SG_GSX_TEXTKEY) { _sgUi.hotNext = key; _sgGsxHotLeaf = n; _sgGsxHotId = key; }
    return sgGsxContainer_(flags) ? sg_ui[b0 + SG_GSX_N_DOWN] & 0xFFFFu : 0u;
}

void sgGsxPaintTree_(uint root, bool layerRoot)
{
    uint n = root;
    int d = 1;
    bool down = true;
    for (uint guard = 0u; guard < 4u * SG_GSX_NODES; guard++) {
        if (down) {
            uint c = d < SG_GSX_DEPTH - 1 ? sgGsxPaintNode_(n, d, layerRoot && n == root) : 0u;
            if (c != 0u) { n = c; d++; continue; }
        }
        if (n == root) break;
        uint up = SG_GSX_W(n, SG_GSX_N_UP);
        if ((up >> 16u) != 0u) { n = up >> 16u; down = true; } else { n = up & 0xFFFFu; d--; down = false; }
    }
}

/* the walks of the layout: pre runs on the way down and returns the first child to visit, post on the way up */
#define SG_GSX_WALK(root, pre, post) \
    { uint n_ = root; int d_ = 1; bool down_ = true; \
      for (uint guard_ = 0u; guard_ < 4u * SG_GSX_NODES; guard_++) { \
          if (down_) { uint c_ = d_ < SG_GSX_DEPTH - 1 ? pre : 0u; if (c_ != 0u) { n_ = c_; d_++; continue; } } \
          post; \
          if (n_ == root) break; \
          uint up_ = SG_GSX_W(n_, SG_GSX_N_UP); \
          if ((up_ >> 16u) != 0u) { n_ = up_ >> 16u; down_ = true; } else { n_ = up_ & 0xFFFFu; d_--; down_ = false; } } }

/* Lays the tree out in rect (UI units) and paints it. The root fills the rect unless it has a size of its own. */
/* The layout of a tree built in the arena: unchanged if it was built from the same things as last frame. Leaves how
   many records and text runs its paint needs in _sgGsxRecords and _sgGsxRuns. */
void sgGsxLayout_(uint root, vec4 rect, uint built)
{
    uint head = _sgGsxArena;
    bool same = _sgGsxFull == 0u && sg_ui[head + SG_GSX_A_BUILT] == _sgGsxBuiltA && sg_ui[head + SG_GSX_A_BUILT + 1u] == _sgGsxBuiltB
             && sg_ui[head + SG_GSX_A_USED] == built;
    if (same) { _sgGsxRecords = sg_ui[head + SG_GSX_A_RECORDS]; _sgGsxRuns = sg_ui[head + SG_GSX_A_RUNS]; }
    else {
        _sgGsxInk[0] = SgGsxInk(0xFFFFFFFFu, 0u, 0u, 0u, 0u, 0u, 24.0, 0.0, 1.25, 0.0, 0.0, 0.0, 0.0, 0.0);
        _sgGsxRecords = 0u; _sgGsxRuns = 0u;
        SG_GSX_WALK(root, sgGsxStyleDown_(n_, d_), sgGsxIntrinsic_(n_, d_))

        SgGsxNode e = sgGsxLoad_(root);
        vec2 mars = sgGsxHalves_(root, SG_GSX_N_MARS);
        float w = sgGsxLen_(e, SG_GSX_N_WIDTH, rect.z, rect.z - mars.x);
        sgGsxPut_(root, SG_GSX_N_W, max(sgGsxClampW_(e, w, rect.z), 0.0));
        SG_GSX_WALK(root, sgGsxChildWidths_(n_), sgGsxHeight_(n_))

        float h = sgGsxLen_(e, SG_GSX_N_HEIGHT, rect.w, rect.w - mars.y);
        sgGsxPut_(root, SG_GSX_N_H, max(sgGsxClampH_(e, h, rect.w), 0.0));
        sgGsxPut_(root, SG_GSX_N_X, rect.x + sgGsxV_(e, SG_GSX_N_MARGIN, 0.0));
        sgGsxPut_(root, SG_GSX_N_Y, rect.y + sgGsxV_(e, SG_GSX_N_MARGIN + 1u, 0.0));
        SG_GSX_WALK(root, sgGsxPlaceChildren_(n_), 0)

        sg_ui[head + SG_GSX_A_BUILT] = _sgGsxBuiltA; sg_ui[head + SG_GSX_A_BUILT + 1u] = _sgGsxBuiltB;
        sg_ui[head + SG_GSX_A_RECORDS] = _sgGsxRecords; sg_ui[head + SG_GSX_A_RUNS] = _sgGsxRuns;
        sg_ui[head + SG_GSX_A_USED] = built;
    }

}

/* The paint and the hit test. reserved: its records and runs start at recAt and runAt (the engine's reserve pass gave
   them, in the order of mounting); otherwise they are taken here, after what the kit has drawn. */
void sgGsxPaintAll_(uint root, bool reserved, uint recAt, uint runAt)
{
    /* the tree's records and text runs, reserved at once after what the kit drew before it */
    sgUiFlush_();
    bool world = _sgUi.panel != 0u;
    uint cap = sg_ui[world ? SG_UI_WCAP : SG_UI_SCAP];
    _sgGsxRecBase = sg_ui[world ? SG_UI_OFF_WPRIM : SG_UI_OFF_SPRIM];
    _sgGsxRec = reserved ? recAt : atomicAdd(sg_ui[world ? SG_UI_WDRAW : SG_UI_SDRAW], 6u * _sgGsxRecords) / 6u;
    _sgGsxRecEnd = min(_sgGsxRec + _sgGsxRecords, cap);
    uint recReserved = _sgGsxRec + _sgGsxRecords;
    if (!reserved && _sgGsxRecords > 0u) sgUiBlockOf_(world, _sgUiRank, _sgGsxRec, _sgGsxRecords);
    _sgGsxRun = reserved ? runAt : atomicAdd(sg_ui[SG_UI_RUNS], _sgGsxRuns);
    uint runReserved = _sgGsxRun + _sgGsxRuns, runCap = sg_ui[SG_UI_RUNCAP];
    _sgGsxRunEnd = min(runReserved, runCap);

    _sgGsxPaint[0] = SgGsxPaint(1.0, vec2(0.0), 1.0, _sgUi.clip, false);
    _sgGsxLayers = 0;
    _sgGsxHotLeaf = 0u; _sgGsxHotId = 0u; _sgGsxKeyClick = 0u;
    sgGsxPaintTree_(root, false);
    for (int i = 0; i < _sgGsxLayers; i++) {
        _sgGsxPaint[0] = _sgGsxLayerPaint[i];
        sgGsxPaintTree_(_sgGsxLayer[i], true);
    }
    /* what was reserved and not drawn (hidden by opacity, a clipped estimate) is blank */
    for (uint i = _sgGsxRec; i < min(recReserved, cap); i++) sg_ui[_sgGsxRecBase + i * 16u + 10u] = 0u;
    for (uint k = _sgGsxRun; k < min(runReserved, runCap); k++) { uint at = sg_ui[SG_UI_OFF_RUN] + k * 64u; sg_ui[at + 1u] = 0u; sg_ui[at + 17u] = 0u; }
    if (recReserved > cap || runReserved > runCap) atomicAdd(sg_ui[SG_UI_DROPPED], 1u);

    if (_sgGsxHotLeaf != 0u) {
        uint count = 0u;
        for (uint p = _sgGsxHotLeaf; p != 0u && count < SG_GSX_PATH; p = SG_GSX_W(p, SG_GSX_N_UP) & 0xFFFFu) {
            uint key = SG_GSX_W(p, SG_GSX_N_KEY);
            if (key > SG_GSX_TEXTKEY) sg_ui[_sgGsxArena + SG_GSX_A_HOT + 1u + count++] = key;
        }
        sg_ui[_sgGsxArena + SG_GSX_A_HOT] = count;
        sg_ui[_sgGsxArena + SG_GSX_A_HOTID] = _sgGsxHotId;
    }
    if (_sgGsxKeyClick != _sgGsxKeyClicked) sg_ui[_sgGsxArena + SG_GSX_A_KEYCLICK] = _sgGsxKeyClick;
    if (_sgUi.released && _sgGsxDrag != 0u) sg_ui[_sgGsxArena + SG_GSX_A_DRAG] = 0u;
    if (sg_ui[_sgGsxArena + SG_GSX_A_STATUS] != _sgGsxFull) {
        sg_ui[_sgGsxArena + SG_GSX_A_STATUS] = _sgGsxFull;
        if (_sgGsxFull != 0u) atomicAdd(sg_ui[SG_UI_DROPPED], 1u);
    }
    _sgGsxFull = 0u;
}

#endif

void sgGsxMount(uint root, vec4 rect)
{
    sgGsxFlush_();
    _sgGsxCur = 0u;
    uint built = _sgGsxNodes;
    _sgGsxNodes = 0u; _sgGsxTexts = 0u;
    if (root == 0u || _sgGsxArena == 0u) return;
    if (SG_GSX_W(root, SG_GSX_N_UP) == SG_GSX_LOOSE) SG_GSX_W(root, SG_GSX_N_FLAGS) &= ~7u;
    SG_GSX_W(root, SG_GSX_N_UP) = 0u;

    /* built from the same elements, styles and texts in the same space as last frame: its layout stands */
    SG_GSX_MIX(root)
    SG_GSX_MIX(floatBitsToUint(rect.x)) SG_GSX_MIX(floatBitsToUint(rect.y)) SG_GSX_MIX(floatBitsToUint(rect.z)) SG_GSX_MIX(floatBitsToUint(rect.w))
#ifdef SG_GSX_DEFERRED
    /* the engine lays it out and paints it after every component has run: this program holds none of that */
    uint q = _sgGsxArena + SG_GSX_A_REQ;
    sg_ui[q + 1u] = root;
    sg_ui[q + 2u] = floatBitsToUint(rect.x); sg_ui[q + 3u] = floatBitsToUint(rect.y); sg_ui[q + 4u] = floatBitsToUint(rect.z); sg_ui[q + 5u] = floatBitsToUint(rect.w);
    sg_ui[q + 6u] = built; sg_ui[q + 7u] = _sgGsxBuiltA; sg_ui[q + 8u] = _sgGsxBuiltB; sg_ui[q + 9u] = _sgGsxFull;
    sg_ui[q + 10u] = atomicAdd(sg_ui[SG_UI_GSX_ORDER], 1u);
    sg_ui[q + 11u] = _sgUi.ctx; sg_ui[q + 12u] = _sgUi.panel; sg_ui[q + 13u] = floatBitsToUint(_sgUi.scale);
    sg_ui[q + 14u] = floatBitsToUint(_sgUi.size.x); sg_ui[q + 15u] = floatBitsToUint(_sgUi.size.y);
    sg_ui[q + 16u] = floatBitsToUint(_sgUi.mouse.x); sg_ui[q + 17u] = floatBitsToUint(_sgUi.mouse.y);
    sg_ui[q + 18u] = (_sgUi.mouseOk ? 1u : 0u) | (_sgUi.down ? 2u : 0u) | (_sgUi.pressed ? 4u : 0u) | (_sgUi.released ? 8u : 0u);
    sg_ui[q + 19u] = floatBitsToUint(_sgUi.clip.x); sg_ui[q + 20u] = floatBitsToUint(_sgUi.clip.y); sg_ui[q + 21u] = floatBitsToUint(_sgUi.clip.z); sg_ui[q + 22u] = floatBitsToUint(_sgUi.clip.w);
    sg_ui[q + 23u] = _sgUi.hot;
    sg_ui[q] = sg_ui[SG_UI_FRAME];
    sgUiFlush_();
    _sgGsxFull = 0u;
#else
    sgGsxLayout_(root, rect, built);
    sgGsxPaintAll_(root, false, 0u, 0u);
#endif
}
void sgGsxMount(uint root) { sgGsxMount(root, vec4(0.0, 0.0, _sgUi.size)); }

#endif
