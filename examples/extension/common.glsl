// sg_state layout (32-bit words), shared by every pass
#define S_POS      0   // vec2: the dot, in pixels
#define S_TICKS    2   // ticks the gameplay pass has run
#define S_INIT     3   // 1 once initialised
#define S_SHOTS    4   // Space presses seen
#define SPEED      2.0 // pixels per tick
