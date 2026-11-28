// citizen_clips.glsl — the citizen's locomotion clips by name (an include, not a component).
// The runtime defines SG_CLIP_<mesh>_<clip> for every clip of the meshes in the project's scene (in the editor: the
// citizen model exported on Play); these short names map the controller's needs onto them.
#ifndef CITIZEN_CLIPS_GLSL
#define CITIZEN_CLIPS_GLSL

#ifdef SG_CLIP_citizen_idle
#  define CLIP_IDLE            SG_CLIP_citizen_idle
#  define CLIP_CROUCH_IDLE     SG_CLIP_citizen_crouch_idle
#  define CLIP_JUMP_START      SG_CLIP_citizen_jump_start
#  define CLIP_JUMP_LOOP       SG_CLIP_citizen_jump_loop
#  define CLIP_JUMP_LAND       SG_CLIP_citizen_jump_land
#  define CLIP_FALL            SG_CLIP_citizen_fall
#  define CLIP_WALK_N          SG_CLIP_citizen_walk_n
#  define CLIP_WALK_NE         SG_CLIP_citizen_walk_ne
#  define CLIP_WALK_E          SG_CLIP_citizen_walk_e
#  define CLIP_WALK_SE         SG_CLIP_citizen_walk_se
#  define CLIP_WALK_S          SG_CLIP_citizen_walk_s
#  define CLIP_WALK_SW         SG_CLIP_citizen_walk_sw
#  define CLIP_WALK_W          SG_CLIP_citizen_walk_w
#  define CLIP_WALK_NW         SG_CLIP_citizen_walk_nw
#  define CLIP_RUN_N           SG_CLIP_citizen_run_n
#  define CLIP_RUN_NE          SG_CLIP_citizen_run_ne
#  define CLIP_RUN_E           SG_CLIP_citizen_run_e
#  define CLIP_RUN_SE          SG_CLIP_citizen_run_se
#  define CLIP_RUN_S           SG_CLIP_citizen_run_s
#  define CLIP_RUN_SW          SG_CLIP_citizen_run_sw
#  define CLIP_RUN_W           SG_CLIP_citizen_run_w
#  define CLIP_RUN_NW          SG_CLIP_citizen_run_nw
#  define CLIP_CROUCH_WALK_N   SG_CLIP_citizen_crouch_walk_n
#  define CLIP_CROUCH_WALK_NE  SG_CLIP_citizen_crouch_walk_ne
#  define CLIP_CROUCH_WALK_E   SG_CLIP_citizen_crouch_walk_e
#  define CLIP_CROUCH_WALK_SE  SG_CLIP_citizen_crouch_walk_se
#  define CLIP_CROUCH_WALK_S   SG_CLIP_citizen_crouch_walk_s
#  define CLIP_CROUCH_WALK_SW  SG_CLIP_citizen_crouch_walk_sw
#  define CLIP_CROUCH_WALK_W   SG_CLIP_citizen_crouch_walk_w
#  define CLIP_CROUCH_WALK_NW  SG_CLIP_citizen_crouch_walk_nw
#else
#  error "No citizen clips: the scene needs the citizen model with its animations (SG_CLIP_citizen_* come from the scene's meshes)"
#endif

#endif
