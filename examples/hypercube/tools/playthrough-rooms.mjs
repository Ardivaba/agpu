// The playthrough's per-room scripts (tools/playthrough.mjs). Times are seconds from the room's arrival pose: about
// 120 in in from the hatch he came through, facing into the room (room 1: the -X wall, facing +X, the balls ahead right).
// look( from, to, right°, down° ) turns the view by a human stroke done by `to` (playthrough.mjs "The hand");
// glance( t, right°, down°, dwell ) looks over there and back; lookAround( t, secs ) looks round a new room and ends
// where it started; tap / hold press keys (W A S D Shift Space R N K LMB RMB); later( s, dt, fn ) runs part of a script
// dt s later (rooms whose clock waits for his first step out get a look round first).
// `length` is how long the room's script runs before N walks him on.
// Room 8's phrases, struck from the arrival spot: aim at each place (eased over 0.35 s) and strike, 0.8 s apart
const PLACE8 = { 3: [-36.3, 5.6], 5: [11.2, 5.7], 7: [57.6, 8.0], 8: [95.2, 9.4] };   // (yaw left°, pitch up°)
function instrumentPlay(s, t0) {
  let yaw = 0, pitch = 0;
  const aim = (t, y, p) => { s.look(t - 0.45, t - 0.1, -(y - yaw), -(p - pitch)); yaw = y; pitch = p; };
  const phrase = (t, ks) => ks.forEach((k, i) => { aim(t + i * 0.8, ...PLACE8[k]); s.tap(t + i * 0.8, 'LMB'); });
  s.lookAround(t0 + 0.6, 1.8);              // a look round before she hums
  phrase(t0 + 6.2, [5, 7, 8]);              // round 1 (she hums it 3.0-4.7 s in)
  s.glance(t0 + 8.6, -30, -8, 1.0);         // the coral, the walls, waiting for her
  phrase(t0 + 16.0, [8, 7, 5, 3]);          // round 2 (she starts 4 s after round 1: about 11.8 s)
  s.glance(t0 + 19.2, 25, -12, 0.9);
  phrase(t0 + 27.6, [3, 5, 7, 8, 7]);       // round 3, by ear (she starts about 22.4 s): solved, the encore
  aim(t0 + 36, 0, 0);                        // face the way on (+X, the exit)
  return s;
}
// Room 9: from the arrival spot (facing +X, pitch 0): look up at the hole, a step in; for each window punch, strafe left
// behind the slab at 150°, wait out the surge, strafe back. `stay`: after the first punch, stand in the open
// The gap's turn runs on the game clock (Time.Now mod 12), not the room's: a window given in room time (as measured
// from F9, script start 0.5 s) moves to the next time the gap is round again on this take's clock
const gap9 = (s, t) => { const abs = s.t0 + t, phase = (0.5 + t) % 12; let at = abs - ((abs % 12) - phase); if (at < abs - 0.01) at += 12; return at - s.t0; };
function singularityPlay(s, t0, windows, stay) {
  windows = windows.map((t) => gap9(s, t));
  s.look(t0 - 4, t0 - 2, 0, -14.5);          // up at the hole
  // he punches from where he stands (x -122: the edge of the door's mouth, 124 in from the hole's middle)
  for (const t of windows) {
    s.tap(t, 'LMB');
    if (stay) break;
    s.hold(t + 0.2, t + 0.75, 'A');          // behind the slab at 150° (its shadow's middle)
    s.hold(t + 4.2, t + 4.75, 'D');          // back into reach
  }
  return s;
}
// Room 1: the five shots from the arrival spot, 4 s apart from t0, at the balls the room drops on its lane; after each
// shot he follows the ball with his eyes to the mouth it rolls into (the lane is halfway from the door to that mouth)
const cellAt = (x, y, h = 54) => [Math.atan2(-y, x + 122) * 180 / Math.PI, Math.atan2(h, Math.hypot(x + 122, y)) * 180 / Math.PI];
const CELL_LANE = [[-61, -57.5], [-26, 50], [-1, -5], [-11, 83.5], [22.5, 55]];
const cellMouth = (i) => [2 * CELL_LANE[i][0] + 122, 2 * CELL_LANE[i][1]];
function cellFeed(s, t0) {
  let yaw = 0, pitch = 0;
  CELL_LANE.forEach(([x, y], i) => {
    const t = t0 + i * 4, [ay, ap] = cellAt(x, y);
    s.look(t - 1.2, t - 0.3, ay - yaw, ap - pitch); yaw = ay; pitch = ap;
    s.tap(t, 'LMB');
    if (i < 4) {                                  // watch it go in, then back to where the next one will drop
      const [my, mp] = cellAt(...cellMouth(i), 64);
      s.look(t + 0.3, t + 1.0, (my - yaw) * 0.85, (mp - pitch) * 0.85);
      s.look(t + 1.7, t + 2.5, -(my - yaw) * 0.85, -(mp - pitch) * 0.85);
    }
  });
  return s.look(t0 + 21, t0 + 23, -yaw, -pitch);   // facing the way on again
}
// the room's opening glance at its mouth (the demo flick at 12 s: the ball it feeds itself), back by 14.5 s
function cellDemo(s) {
  const [my, mp] = cellAt(...cellMouth(0), 64);
  s.look(11.0, 11.8, my * 0.9, mp * 0.9);
  s.look(13.4, 14.4, -my * 0.9, -mp * 0.9);
}
// run part of a script `dt` s later (a room whose clock only starts when he steps out can wait for a look round first)
function later(s, dt, fn) { s.t0 += dt; try { fn(s); } finally { s.t0 -= dt; } return s; }
export default () => ({
  // 1 The Cell, "Feed it" (PUZZLES.md 1): the room has a mouth, a ring of light on the floor (then low on the walls). At
  // 12 s the room flicks a ball from its pile into its own mouth (free); every eaten ball comes back in from the ceiling
  // halfway along the line from the door to the next mouth (Room: the lane). So from the arrival spot ((-122, 0), eye
  // 64 in up) each shot is: aim at the ball waiting on the lane, punch it (it shoots off along the look and rolls on into
  // the mouth), wait for the next. The lane balls (Room.MouthSpot / MouthFloor, halfway): (-61, -57.5), (-26, 50), (-1, -5),
  // (-11, 83.5), (22.5, 55); aimed at their centres (about 10 in up).
  1: {
    length: 44,
    play: (s) => { s.lookAround(1.0, 2.4); cellDemo(s); return cellFeed(s, 16); },
  },
  // 1, dying first: bang on the walls until it bites (4 bangs: Danger 1), then feed it the same way after the respawn
  '1.die': {
    length: 46,
    play: (s) => {
      s.hold(0.5, 1.0, 'W');                      // out of the doorway
      for (let k = 0; k < 4; k++) { s.look(1.3 + k * 0.6, 1.5 + k * 0.6, s.rand(-6, 6), s.rand(-4, 4)); s.tap(1.5 + k * 0.6, 'RMB'); }
      s.lookAround(8.3, 2.2);                     // revived at the door (about 7.5 s): where is it, then
      cellDemo(s);                                // the demo at 12 s
      return cellFeed(s, 16);
    },
  },
  // 2 The Flood, "Air" (PUZZLES.md 2, PACING.md 4; arrive at x -122 facing +X, the exit and its RELEASE valve ahead on the
  // +X wall, 250 in up; the air pocket in the top corner at +X +Y): step out (the pour starts 2 s later; it stops at
  // chest height for 4 s, then comes back harder), wade to the pocket's side of the exit wall, float up with the water
  // pressed against the exit wall (the flow drags him back along it otherwise), slide along the wall towards the valve
  // as the water reaches it, and punch it from beside the torrent's foot: the drain roars and the exit opens
  2: {
    length: 66.2,
    play: (s) => {
      s.lookAround(0.4, 2.0);                     // a look round first: the room waits for his first step out
      return later(s, 2.2, (s) => {
        s.look(0.5, 1.0, -30, 0);                 // towards the pocket corner
        s.hold(1.1, 2.9, 'W');                    // to about (110, 130)
        s.glance(4.0, 25, -40, 1.2);              // up at the air pocket
        s.glance(8.5, 60, -15, 1.0);              // the pour, the valve
        s.glance(13.0, -35, 25, 0.9);             // down at the water coming up round him
        for (let t = 18; t < 50; t += 2) s.hold(t, t + 0.4, 'Space');   // afloat: keep the head up
        s.look(20, 21, 30, 0);                    // face the exit wall (+X)
        s.hold(21.2, 30.5, 'W');                  // against the wall, rising with the water
        s.hold(27.5, 29.3, 'D');                  // slide along it towards the valve (y 130 -> about 35)
        s.look(30.6, 31.2, 55, 0);                // turn towards the wheel, level
        for (let t = 31.5; t < 47; t += 0.7) s.tap(t, 'LMB');
        for (let t = 32; t < 46; t += 1.5) s.hold(t, t + 0.15, 'W');   // nudges along the wall to the wheel
        s.look(49, 51, -85, 20);                  // face the exit as the water drains
      });
    },
  },
  // 2, dying first: wade to the far corner (-150, -150), away from the air pocket, and never punch: the water closes
  // the last of the air and he drowns (the room tops up to 382 in, the eye pinned under the ceiling is 7 in under).
  // After the respawn the room refills straight through (no false stop, 1.5x), so go straight back to the pocket side
  // of the exit wall and do the solve, the punches spread over a wide window
  '2.die': {
    length: 152,
    play: (s) => {
      s.look(0.5, 1.0, 100, 0);
      s.hold(1.1, 80, 'W');                       // into the corner and held there: the flow can't float him off to the pocket
      for (let t = 18; t < 84; t += 2) s.hold(t, t + 0.4, 'Space');
      const r = 92.6;                             // revived at the arrival spot (drowned at 89.0 s, measured twice; the 3.5 s death beat)
      s.look(r, r + 0.5, -130, 0);                // facing the pocket side
      s.hold(r + 0.6, r + 2.4, 'W');
      for (let t = r + 5; t < r + 45; t += 2) s.hold(t, t + 0.4, 'Space');
      s.look(r + 5, r + 6, 30, 0);                // face the exit wall
      s.hold(r + 6.2, r + 15, 'W');               // against it, rising with the water
      s.hold(r + 12, r + 13.1, 'D');              // slide towards the valve (short of the torrent's foot)
      s.look(r + 15.1, r + 15.7, 55, 0);
      for (let t = r + 16; t < r + 44; t += 0.7) s.tap(t, 'LMB');
      for (let t = r + 16.5; t < r + 42; t += 1.5) s.hold(t, t + 0.15, 'W');
      return s;
    },
  },


  // 3 The Swarm, "Don't move while they watch" (PUZZLES.md 3, PACING.md 4.3; arrive at x -122 facing +X in the safe
  // spot; the locked exit to the left at +Y, its stand spot at (0, 112), 43° left and 166 in away): watch the harmless
  // demo from the safe spot (it stirs about 8 s in, watches 4 s), then walk to the plate in the dark (the first live
  // Stirring comes 2.5 s after his first step out, by when he's there), face it and stand still through the Watching:
  // they ring him, their light fills the plate, it breaks (the solve, then S-STILL and S-NAME)
  3: {
    length: 36,
    play: (s) => {
      s.look(1, 2.5, -10, -12);                   // up at them while June talks; the demo watches him at about 9.5-13.5 s
      s.glance(4.2, 30, -8, 1.0);                 // following the swarm round
      s.glance(7.4, -24, 5, 0.9);
      s.look(14.2, 14.8, -33, 12);                // towards the stand spot (0, 112), level again
      s.hold(15.0, 16.15, 'W');                   // across in the dark (166 in): engaged at about 15.1, the stirring at 17.6
      s.look(16.6, 17.4, -47, 0);                 // face the plate (looking round is free)
      s.glance(19.4, 12, -26, 1.2);               // up at them, ringing him (the feet stay put)
      s.look(25, 28, 25, -8);                     // after the solve (about 23 s): up at the rings
      return s.look(31, 33, -25, 8);              // and back at the open door
    },
  },
  // 3, dying first: walk out at once and keep walking in circles, ignoring the moods, until the first Watching sees him
  // (Stirring about 4 s, Watching 5.5-9.5 s) and they smother him (about 9.3 s). He revives in the safe spot at about
  // 11 s (the cycle holds Asleep until he steps out again; no demo this time), crosses at about 21 s, and stands still at
  // the plate through the Watching that follows (25.5-29.5 s): they ring him, it fills, it breaks (about 29 s)
  '3.die': {
    length: 44,
    play: (s) => s
      .hold(1.0, 10.3, 'W')                       // out (engaged at about 1.1), on and round (let go before the revive)
      .look(1.5, 10.3, -560, 0, { raw: true })    // a left-hand circle about 70 in across, clear of the walls
      .look(14.3, 15.3, -10, -10)                     // revived (facing +X): he looks up at them a while
      .look(21.3, 21.9, -33, 10)                  // the dark again: towards the stand spot (0, 112), level
      .hold(22.1, 23.25, 'W')                     // across (166 in)
      .look(23.7, 24.5, -47, 0)                   // face the plate; still through the Watching
      .look(34.3, 37.3, 25, -8)
      .look(39.3, 41.3, -25, 8),
  },
  // 4 The Rewind (PUZZLES.md 4, PUZZLE_RESEARCH.md 7.3.4, PACING.md 4.4; arrive at y -122 facing +Y in the safe spot, the
  // exit to the left at -X): to (-125, 0) in front of the exit (inside 120 in the crate slams it shut), hold R until the
  // room has run back to before the slam, let go (the vent hisses: a 1.5 s window) and walk through. The arm only starts
  // after June's question (15 s), so this run never meets it
  4: {
    length: 12,
    play: (s) => {
      s.lookAround(0.3, 1.9);                     // a look round first (the crate and the arm wait for him)
      return later(s, 2.0, (s) => s
        .look(0.5, 1.2, -46, 0)                   // towards (-125, 0)
        .hold(1.3, 2.45, 'W')                     // 175 in at 150 in/s: the crate slams the exit on the way
        .look(2.6, 3.2, -44, 0)                   // face the exit (-X)
        .hold(3.6, 5.6, 'R')                      // run the room back past the slam
        .hold(5.7, 6.2, 'W'));                    // into the doorway inside the hiss (solved 8 in from the wall): he stops
                                                  // short of room 5 (N walks him on)
    },
  },
  // 4.die: a step out onto the sweep (75 in), then wait: after June's question the arm starts and sweeps him (Peril and
  // the whine for over a second first). Revived in the safe spot (the arm waits for him to step out again), he holds R
  // and walks to the exit's mouth under the rewind (the arm can't kill while the room runs back; the mouth is safe), lets
  // go there (the vent hisses: the window) and walks through
  '4.die': {
    length: 33,
    play: (s) => s
      .hold(1, 1.5, 'W')
      .look(25.3, 26, -46, 0)
      .hold(26.1, 28.6, 'R')
      .hold(26.2, 27.4, 'W')                      // to (-130, 0): the exit's mouth
      .look(27.5, 28.1, -44, 0)
      .hold(28.8, 29.3, 'W'),                     // into the doorway, inside the hiss: solved
  },
  // 5 The Shatter (PUZZLES.md 5; arrive at x 122 facing -X; the exit ahead at -X is bricked over, its seams glow amber):
  // to the middle, aim low at the exit wall, five shockwaves across the doorway 4 s apart, wait for the dust, walk out
  5: {
    length: 36,
    play: (s) => {
      s.lookAround(0.3, 1.8);                     // a look round: brick on every wall, one door glowing amber
      return later(s, 2.0, (s) => {
        s.hold(0.5, 1.3, 'W');                    // to the middle (x about 2): 180 in from the exit wall
        s.look(1.5, 2.5, -8, 12);                 // the doorway's left side, low
        for (let k = 0; k < 5; k++) {
          if (k > 0) s.look(3 + k * 4 - 1, 3 + k * 4 - 0.4, 4, 0);
          s.tap(3 + k * 4, 'LMB');
        }
        s.look(25, 26, -8, -12);                  // level, at the doorway
        s.glance(27.0, 2, -24, 0.8);              // up at what's left hanging over it
        s.hold(30, 30.55, 'W').hold(30.9, 31.5, 'W');   // into the doorway over the rubble, a beat on the way (N walks him on)
      });
    },
  },
  // 5.die: right up to the exit wall (about 25 in from the bricks) and a shockwave into it: point blank, it throws him.
  // Revived at the arrival spot (the bricks back in their walls), solve it as above
  '5.die': {
    length: 52,
    play: (s) => {
      s.hold(0.5, 2.3, 'W');                      // to x -150: 30 in from the lining
      s.tap(2.6, 'LMB');                          // point blank
      const t = 8.3;                                // revived (2.9 s + the fade) at the arrival spot, facing -X
      s.hold(t + 0.5, t + 1.3, 'W');
      s.look(t + 1.5, t + 2.5, -8, 12);
      for (let k = 0; k < 5; k++) {
        if (k > 0) s.look(t + 3 + k * 4 - 1, t + 3 + k * 4 - 0.4, 4, 0);
        s.tap(t + 3 + k * 4, 'LMB');
      }
      s.look(t + 25, t + 26, -8, -12);
      s.hold(t + 30, t + 32.2, 'W');
      return s;
    },
  },
  // 6 The Infinite (arrive at x 122 facing -X; the window is the -X wall; the corridor along the -Y wall, its doorway
  // at x -72..-28; the floor door on the plane y 20, x -60..-4; the exit at +Y): look away and back at the window in a
  // gap (I-SELF), into the corridor and look down it, out, through the floor door (a portal trip), on to the exit
  // "Read the door" (PUZZLES.md 6): step through the floor door while its view shows the far ledge, drop out of the
  // drifting twin onto it. 6.die steps through over the chasm: caught once, then dies, revives, solves.
  6: {
    length: 16,
    play: (s) => {
      s.lookAround(0.3, 1.8);                     // the twin's drift waits for his first step out
      return later(s, 2.0, (s) => {
        s.hold(0.33, 1.37, 'W').look(1.5, 2.2, 90, 8);   // to the floor door, facing through it
        s.glance(3.6, -48, -6, 0.8);              // the window: himself from behind
        s.glance(6.6, 4, -32, 0.7);               // up at the twin, drifting along the ceiling
        s.hold(10.0, 10.33, 'W').look(10.7, 11.2, 0, -8);   // through as the door shows the far ledge
      });
    },
  },
  '6.die': { length: 28, play: (s) => s.hold(0.33, 1.37, 'W').look(1.5, 2.2, 90, 8).hold(7.0, 7.33, 'W')   // over the chasm: caught, then dies at ~8.8 s, revives ~11.7 s
      .hold(12.8, 13.83, 'W').look(14, 14.7, 90, 8).hold(22.7, 23.03, 'W').look(23.4, 23.9, 0, -8) },
  // 7 The Fractal, "Read the fold" (PUZZLES.md 7; arrive on the entry pier at (0, -122) facing +Y): the fold holds 4 s and
  // turns 2 s from the moment he steps off the pier; in hold p bridge p stands. Wait on the pier for June's question and
  // answer it (a jump), then cross: A (-72, -62) in hold 0, B under the core in hold 1, C (72, 62) in hold 2, the exit
  // pier in hold 3 (the solve)
  7: {
    length: 38,
    play: (s) => {
      s.look(1.0, 1.6, -50, 0);                   // face island A
      s.glance(3.0, 18, -34, 1.0);                // up at the core breathing overhead
      s.glance(6.4, -8, 34, 0.8);                 // down into the pit
      s.hold(11.5, 11.8, 'Space');                // FR-ASK (about 10 s in): yes, on the pier
      s.hold(14.0, 14.63, 'W');                   // to A (he engages: hold 0)
      s.glance(15.3, 28, 26, 0.6);                // the bridges, turning
      s.look(19.4, 20.2, 99, 0).hold(20.6, 21.23, 'W');   // hold 1: to B, under the core
      s.glance(22.0, -4, -48, 0.9);               // straight up at it
      s.hold(26.6, 27.23, 'W');                   // hold 2: to C
      s.glance(28.0, -34, 10, 0.6);               // back the way he came
      s.look(31.4, 32.2, 101, 0).hold(32.6, 33.35, 'W');  // hold 3: onto the exit pier (solved)
      return s.look(34.5, 35.3, -60, 0);          // face +X, the exit
    },
  },
  // 7, dying first: straight off the pier into the sunk sponge (dies about 3.3 s, back on the pier about 5 s), then as 7
  '7.die': {
    length: 40,
    play: (s) => s
      .look(0.5, 1.0, 40, 0).hold(1.2, 1.8, 'W')
      .look(7.3, 7.9, -50, 0)
      .hold(12.8, 13.1, 'Space')
      .hold(15.3, 15.93, 'W')
      .look(20.7, 21.5, 99, 0).hold(21.9, 22.53, 'W')
      .hold(27.9, 28.53, 'W')
      .look(32.7, 33.5, 101, 0).hold(33.9, 34.65, 'W')
      .look(35.8, 36.6, -60, 0),
  },
  // 8 The Instrument, "Play it back" (PUZZLES.md 8, PACING.md 4.8; arrive at x -122 facing +X): she hums three phrases
  // on the room's keyboard, each note lighting its place on the wall (round 2 half lit, round 3 unlit: by ear); strike the
  // places in order. A place is step k of the pitch map, 36° round the room each, at a quarter height; from the arrival
  // eye (yaw left°, pitch up°): k3 (-36.3, 5.6), k5 (11.2, 5.7), k7 (57.6, 8.0), k8 (95.2, 9.4). Phrases 5 7 8 | 8 7 5 3 |
  // 3 5 7 8 7: her first starts 3 s in (0.85 s a note), each next one 4 s after the last is played back
  8: {
    length: 44,
    play: (s) => instrumentPlay(s, 0),
  },
  // 8.die: three wrong notes into the floor (the coral heats from the third), walk onto it and stand: Peril, the sizzle,
  // burned 1.2 s later. Revived at the arrival spot (the round starts over, the skin wiped): solve it as above
  '8.die': {
    length: 64,
    play: (s) => {
      s.look(1, 2, 0, 35);                                   // down at the floor ahead
      s.tap(5.5, 'LMB').tap(6.3, 'LMB').tap(7.1, 'LMB');     // wrong, wrong, wrong: burning coral 55 in ahead
      s.hold(8.2, 8.6, 'W');                                 // onto it, and stand
      return instrumentPlay(s, 17.3);                          // revived about 13.3 s in, facing +X: she replays 2.5 s later
    },
  },
  // 9 The Singularity, "Hit it, then hide" (PUZZLES.md 9, PACING.md 4.9; arrive at x -122 facing +X, the hole 122 in
  // ahead, 28 in above the eye): her reveal from the door (she asks about 37 s in), then a step in to (-108, 0), in
  // punching reach. Whenever the disk's gap faces him (Time.Now mod 12 in 7.0-8.75 s: punch at 12 k + 7.8), punch, strafe
  // left behind the cover slab at 150° for the surge, strafe back. Hit 2's surge is the dark (behind the slab). Three
  // hits unfold it
  9: {
    length: 112,
    play: (s) => {
      s.lookAround(1.0, 2.6);                 // the hole, the debris going round it
      s.glance(8.0, -55, 5, 1.2);             // the slabs: somewhere to hide
      s.glance(15.0, 40, -10, 1.0);
      s.glance(21.0, -20, -20, 1.0);
      return singularityPlay(s, 30, [43.8, 55.8, 67.8, 79.8]);
    },
  },
  // 9.die: after hit 1 he stays in the open: the surge drags him in (CauseSurge). Revived at the door (the hit is kept),
  // he steps in again and takes the next windows
  '9.die': {
    length: 102,
    play: (s) => {
      singularityPlay(s, 30, [43.8], true);                  // hit 1, and no shelter
      return singularityPlay(s, 54, [55.8, 67.8, 79.8]);     // revived (about 49.2 s) facing +X: look up again, then the windows
    },
  },
});
