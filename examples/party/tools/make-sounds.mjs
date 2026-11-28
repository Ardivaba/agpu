// ELEVEN_KEY_FILE=<file holding the key> node examples/party/tools/make-sounds.mjs [--redo Name,Name] [--music-dir D:/Music]  ['Dash', 'one', 0.5, 0.6, 'foley recording of a person suddenly sprinting off, two quick sneaker scuffs on concrete and a rustle of a jacket, natural, dry, no synthetic sound, no whoosh effect']  ['Shove', 'one', 0.4, 0.5, 'foley recording of one person shoving another hard with both hands, palms slapping a padded jacket and a short cloth rustle, natural, dry, no synthetic sound']  ['Hit', 'one', 0.5, 0.6, 'foley recording of two people running into each other, a dull heavy body thump of jackets and shoulders like a rugby tackle, natural, dry, no synthetic sound, no voice'],
// The game's sounds, written as sounds/<name>.wav with Code/Sounds.gs naming each for the code:
//   effects  asked of ElevenLabs' sound generation from the descriptions below (a sound already on disk is not asked
//            for again; the key is only needed for a new one or with --redo), trimmed to their attack and length;
//            loops have their end laid under their start so they go round without a seam
//   films    the sound of each storey's tutorial film, sounds/films/film<storey>.flac, cut by tools/tutorial-clips.mjs
//            from the take it films (a short silence stands in until a storey is filmed)
//   music    a track per storey from the music packs on disk (their "Main" mix), as sounds/music/<name>.flac;
//            --music does only these (with --redo Name for one that is already there): no key, no effects, and
//            Code/Sounds.gs is left as it is
// Six effects belong to each storey, the rest to every storey. New sounds go at the END of SOUNDS: the code holds the
// numbers. These stand in until they are replaced: the jam marks down generated audio.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), REPO = path.resolve(ROOT, '../..');
const FFMPEG = process.env.FFMPEG || path.join(REPO, '.toolchain/ffmpeg/bin/ffmpeg.exe');
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
export const RATE = 44100;

// name, kind (one | loop), longest (seconds kept), seconds asked for, what it is
export const SOUNDS = [
  // every storey
  ['Dash', 'one', 0.5, 0.6, 'a person lunging forward hard, a sneaker scuffing off the floor followed by a fast heavy cloth whoosh of the body rushing past, close, punchy, no voice'],
  ['Shove', 'one', 0.35, 0.5, 'a quick cartoon whoosh of an arm shoving, short, dry'],
  ['Hit', 'one', 0.6, 0.6, 'a punchy fighting game hit, a meaty body impact with a deep bass thump and a sharp smack on top, close and dry, no voice'],
  ['Land', 'one', 0.45, 0.5, 'a person landing on their feet on a hard floor, one heavy thump, short'],
  ['TauntLaugh', 'one', 1.1, 1.2, 'one person giving a short mocking laugh, "ha ha!", cheeky and warm, a real voice, close and dry, nothing else'],
  ['TauntRaspberry', 'one', 0.9, 1, 'a person blowing a short raspberry with their tongue, "pbbbt", playful, a real mouth sound, close and dry'],
  ['TauntDab', 'one', 0.6, 0.7, 'foley of two quick arm movements in a nylon jacket, a double cloth swish, soft and dry, no whoosh effect'],
  ['TauntFlex', 'one', 0.9, 1, 'a confident short grunt of effort from a person flexing their muscles, "hngh!", a real voice, close and dry, slightly comic'],
  ['PlacedOut', 'one', 1.6, 1.8, 'someone dropping away down a deep lift shaft, a fast airy whoosh that falls in pitch and fades into the distance with a short echo, no voice, no whistle'],
  ['FloorCrack', 'one', 1.6, 2, 'a concrete floor cracking and giving way, deep crack then rubble starting to fall'],
  ['Wind', 'loop', 4, 5, 'wind rushing past while falling down a tall shaft, steady, no voices'],
  ['Thud', 'one', 0.45, 0.5, 'a body dropping onto a floor, dull heavy thud, short'],
  ['CrowdOoh', 'one', 1.6, 2, 'a small crowd going "ooooh" in surprise, rising then falling'],
  ['LiftDing', 'one', 1.2, 1.5, 'an elevator arrival bell, a single clear ding with a short ring'],
  ['Tick', 'one', 0.12, 0.5, 'a single crisp clock tick, very short'],
  ['ScoreBlip', 'one', 0.2, 0.5, 'a short bright arcade point blip, rising'],
  ['FloorSlam', 'one', 0.7, 1, 'a heavy poster slam, a deep punchy impact with a short boom, like a title card landing'],
  ['UiHover', 'one', 0.08, 0.5, 'a tiny soft interface tick, very short'],
  ['UiClick', 'one', 0.15, 0.5, 'an elevator button press, a short plastic click with a faint beep'],
  ['UiBack', 'one', 0.2, 0.5, 'a short soft interface blip going down in pitch'],
  ['Countdown', 'one', 0.35, 0.5, 'a single countdown beep, clear and bright, short'],
  ['Win', 'one', 3, 3, 'a short triumphant brass fanfare with a cymbal, a party game win'],
  // the rooftop
  ['CrowdMurmur', 'loop', 5, 6, 'a lively rooftop party crowd chattering and laughing in the background, no music, steady'],
  ['GlassClink', 'one', 0.4, 0.5, 'two drinking glasses clinking in a toast, short'],
  ['Join', 'one', 0.6, 0.6, 'a party popper going off, a pop and a small burst of streamers, short'],
  ['ColourPick', 'one', 0.2, 0.5, 'a short bubbly pop, like a cork, very short'],
  ['RoofCountdown', 'one', 0.25, 0.5, 'a single wooden block tick, short and dry'],
  ['HatchDrop', 'one', 1.3, 1.5, 'a heavy metal hatch unlatching with a clunk and swinging open'],
  // the freezer
  ['SkateScrape', 'loop', 2.5, 3, 'shoes sliding and scraping across smooth ice, continuous, steady'],
  ['IceCreak', 'one', 1.1, 1.5, 'thick ice creaking and groaning under weight, about to crack'],
  ['IceShatter', 'one', 1, 1, 'a slab of ice shattering into pieces, sharp and glassy'],
  ['TileSplash', 'one', 1.1, 1.5, 'a heavy block of ice falling into water far below, a distant echoing splash'],
  ['BodySlap', 'one', 0.35, 0.5, 'a person slapping flat onto hard ice, a comic smack, short'],
  ['FreezerHum', 'loop', 4, 5, 'a large walk-in freezer humming, a low electrical drone with a faint fan, steady'],
  // the flood
  ['Motor', 'loop', 2, 3, 'a small toy outboard boat motor puttering steadily, light and comic'],
  ['HullBump', 'one', 0.4, 0.5, 'two rubber inflatable boats bumping together, a squeaky rubber thump, short'],
  ['Capsize', 'one', 1.3, 1.5, 'a small boat flipping over and a person falling into water with a big splash'],
  ['Gurgle', 'loop', 4, 5, 'water draining down a large plughole, a deep continuous gurgle and swirl'],
  ['PaddleSlap', 'one', 0.7, 0.8, 'foley of a hand slapping the surface of pool water once, a quick wet smack and a small splash, natural, close, no voice'],
  ['CratePop', 'one', 0.4, 0.5, 'a bright pickup pop with a sparkle, a game power-up collected, short'],
  // the office
  ['BombPlace', 'one', 0.5, 0.6, 'foley of a heavy round iron ball being set down on an office carpet, a dull weighty thunk, close and dry'],
  ['FuseHiss', 'loop', 2, 3, 'a burning fuse hissing and sputtering steadily, close, no explosion'],
  ['OfficeBlast', 'one', 1.6, 2, 'a big punchy explosion in an office, a sharp crack and a deep boom with glass and furniture rattling in the tail'],
  ['DeskDebris', 'one', 1.2, 1.5, 'a wooden office desk and a partition wall smashing apart, splintering wood, clattering panels and papers scattering'],
  ['SprinklerHiss', 'loop', 4, 5, 'office ceiling fire sprinklers spraying water, a steady hissing spray and patter on carpet'],
  ['OfficePhone', 'one', 2.4, 3, 'an office desk telephone ringing twice in the next room, slightly muffled'],
  ['BombKick', 'one', 0.5, 0.6, 'foley of a shoe kicking a heavy iron ball that rolls away across carpet, a solid thud and a short low rumble'],
  ['CeilingSlam', 'one', 1.2, 1.5, 'a heavy slab of ceiling crashing down onto an office floor, a huge dusty slam with debris settling'],
  ['FireAlarm', 'loop', 3, 4, 'an office building fire alarm bell ringing continuously, a little distant'],
  // lights out
  ['TagZap', 'one', 0.6, 0.7, 'a sharp electric zap, a snappy static shock with a short crackle, close and dry'],
  ['ItAlarm', 'loop', 2, 3, 'a small handheld warning beacon beeping steadily, a thin electronic pulse tone, quiet and insistent'],
  ['RaisedStep', 'one', 0.3, 0.5, 'foley of one running footstep on a hollow raised metal data-centre floor panel, a short hollow clank'],
  ['ServerHum', 'loop', 4, 5, 'a dark server room, the low drone of many cooling fans winding down and humming, steady'],
  ['LampBuzz', 'loop', 2, 3, 'a failing electric lamp buzzing and flickering, a faint unstable electrical hum'],
  ['RackBump', 'one', 0.6, 0.7, 'foley of a person running into a metal server rack in the dark, a rattling sheet-metal clang with loose parts'],
  ['Heartbeat', 'loop', 2, 2, 'a slow heavy human heartbeat, two thumps then a pause, close and deep, nothing else'],
  ['PowerSurge', 'one', 2, 2.5, 'emergency power kicking in, a rising electrical whine then a heavy relay clunk and a flickering fluorescent hum'],
  ['DarkDrone', 'loop', 6, 7, 'a low ominous synth drone, dark and slowly shifting, very sparse, no melody, no rhythm'],
  // the arcade
  ['BumperPop', 'one', 0.6, 0.7, 'a pinball machine pop bumper firing, a sharp solenoid thwack with a bright bell ding'],
  ['FlipperClack', 'one', 0.4, 0.5, 'a pinball flipper snapping up, a loud dry solenoid clack'],
  ['BallRoll', 'loop', 3, 4, 'a heavy steel ball rolling across a wooden pinball playfield, a steady low rumble'],
  ['BallClank', 'one', 0.6, 0.7, 'two heavy steel balls colliding, a hard ringing metallic clank'],
  ['ScoreChime', 'one', 0.9, 1, 'a pinball machine score chime run, three quick rising bell notes from an old electromechanical table'],
  ['TiltBuzzer', 'one', 1.6, 2, 'a pinball machine tilt alarm, a harsh loud buzzer and the machine powering down'],
  ['PlungerLaunch', 'one', 0.9, 1, 'a pinball plunger spring released, a twang and a steel ball shooting up a metal lane'],
  ['TargetDrop', 'one', 0.4, 0.5, 'a pinball drop target knocked down, a short plastic thunk and click'],
  ['Jackpot', 'one', 2.2, 2.5, 'a pinball machine jackpot, a burst of ringing bells and a triumphant electronic fanfare'],
  ['BallDrain', 'one', 1.4, 1.5, 'a pinball draining, a steel ball dropping into the trough with a descending electronic sad tone'],
  ['Squash', 'one', 0.6, 0.7, 'a cartoon character being flattened by a heavy steel ball, a comic splat with a metallic bonk'],
  // the war room
  ['PlaneEngine', 'loop', 4, 5, 'a military fighter jet engine in flight heard from close by, a powerful continuous turbine roar with a high whine, real recording, steady'],
  ['TankEngine', 'loop', 4, 5, 'a main battle tank driving, a deep throbbing diesel engine with heavy steel tracks squealing and clanking over ground, real recording, steady'],
  ['BombFall', 'one', 1.2, 1.4, 'an aerial bomb falling in a world war two film, a loud descending whistle scream getting closer, no explosion'],
  ['BombBlast', 'one', 3, 3.5, 'a large aerial bomb detonating close by, a massive deep explosion with a sharp crack, a heavy low rumble and earth and debris raining down afterwards, real war recording'],
  ['TankShot', 'one', 2.2, 2.5, 'a tank main gun firing close by, a huge sharp concussive cannon blast with a deep boom and a long echo across a field, real war recording'],
  ['ShellLand', 'one', 2.6, 3, 'an incoming artillery shell, a brief rising whistle then a violent ground explosion with dirt thrown up and a rumbling tail, real war recording'],
  ['LockTone', 'loop', 1.2, 2, 'a military aircraft missile lock warning in a cockpit, an urgent rapid high-pitched beeping alarm tone, steady'],
  ['MissileLaunch', 'one', 2.2, 2.5, 'a shoulder-launched anti-aircraft missile firing, a loud bang of the launch charge then a tearing rocket motor roar streaking away into the sky, real recording'],
  ['RocketHit', 'one', 2.4, 2.8, 'an anti-tank rocket striking an armoured vehicle, a violent metallic impact and explosion with shrapnel ringing and a short burning tail, real war recording'],
  ['Morph', 'one', 0.9, 1, 'heavy military machinery transforming quickly, hydraulic servos whirring and thick steel plates slamming and locking into place, powerful and mechanical'],
  ['AirRaid', 'loop', 6, 7, 'a world war two air raid siren wailing loudly over a city, rising and falling, real recording, steady'],
  ['PlaneDown', 'one', 3, 3.5, 'a fighter jet shot down, the engine flaming out into a screaming dive that ends in a heavy crash explosion on the ground, real war recording'],
  // the skyline
  ['HeliRotor', 'loop', 4, 5, 'a helicopter hovering close by, steady thumping rotor blades and turbine whine, real recording'],
  ['HookClunk', 'one', 0.9, 1, 'a heavy steel cargo hook latching onto a load, a solid clunk and a taut cable creak'],
  ['DeliverChime', 'one', 1.4, 1.5, 'a bright cheerful arrival chime, three rising bell notes like a delivery completed in an arcade game'],
  ['HeliCrash', 'one', 3.5, 4, 'two helicopters colliding in mid air, rotor blades smashing and metal tearing, then both exploding in a huge fiery blast with debris raining down, real recording'],
  ['HeliAlarm', 'loop', 1.2, 2, 'a helicopter cockpit collision warning, an urgent repeating two-tone alarm horn'],
  ['HeliBurst', 'one', 1.2, 1.5, 'a helicopter turbine surging to full power, a rising whine and a blast of rotor wash'],
  ['CargoThud', 'one', 1.2, 1.5, 'a heavy crate dropped from a height onto a street, a big wooden crash and things spilling'],
  ['CargoCall', 'one', 1, 1.2, 'a short two-way radio squelch and a bright ping, a new job coming in over the radio'],
  // the street
  ['PodiumLand', 'one', 1.2, 1.5, 'a superhero landing on a wooden stage, a huge deep impact boom with a wooden crack and a short rumbling tail'],
  ['PileThud', 'one', 0.7, 0.8, 'a body falling flat onto a pile of cardboard boxes and rubbish bags on a pavement, a soft heavy crumpling thud'],
  ['ConfettiCannon', 'one', 1.6, 2, 'a confetti cannon firing, a sharp air blast pop followed by paper confetti fluttering down'],
  ['CrowdCheer', 'one', 5, 5, 'a street crowd erupting into loud cheering, whistling and applause for a winner, joyful, no music'],
  ['CarAlarm', 'loop', 3, 4, 'a parked car alarm going off in a city street, a repeating honking siren pattern, slightly distant'],
  ['LiftDoors', 'one', 2, 2.5, 'an elevator arriving with a bright ding and its metal doors sliding open'],
  ['StreetCrowd', 'loop', 5, 6, 'an excited crowd gathered on a city street at night, murmuring, clapping and whooping in anticipation, no music, steady'],
  ['Firework', 'one', 2.2, 2.5, 'a single firework rocket whistling up and bursting with a deep boom and a crackling sparkle'],
  // the kart hall
  ['KartEngine', 'loop', 3, 4, 'a small go-kart two-stroke engine revving steadily at mid speed, close up, buzzy and lively, real recording, constant pitch'],
  ['KartSkid', 'loop', 2, 3, 'go-kart tyres squealing in a long drift on smooth indoor concrete, continuous rubber screech, real recording'],
  ['KartBoost', 'one', 1.2, 1.5, 'a go-kart engine surging with a sudden burst of power, a rising whoosh and exhaust crackle'],
  ['KartBump', 'one', 0.6, 0.8, 'two go-karts bumping into each other, a dull plastic bumper thud and a rattle'],
  ['KartWall', 'one', 0.7, 0.9, 'a go-kart hitting a stack of rubber tyres, a soft heavy thump and tyres shifting'],
  ['KartLand', 'one', 0.7, 0.9, 'a go-kart landing hard after a jump, suspension thump and tyres chirping on concrete'],
  ['KartSpin', 'one', 1.4, 1.6, 'a go-kart spinning out of control, tyres screeching round and round then stopping'],
  ['ItemBox', 'one', 0.9, 1.1, 'a wooden crate smashed open at speed, a bright crack and a short sparkling chime'],
  ['ItemRoll', 'one', 1.6, 1.8, 'a fast ticking prize wheel slowing down and stopping with a bright ding'],
  ['FizzAway', 'one', 1.4, 1.6, 'a small firework rocket launched along the ground, a sharp fizzing whoosh racing away'],
  ['FizzHit', 'one', 1.2, 1.5, 'a small firework rocket bursting against metal, a punchy pop and a crackle of sparks'],
  ['OilDrop', 'one', 0.7, 0.9, 'a thick liquid splat onto concrete, a wet slap and a glug'],
  ['RaceBeep', 'one', 0.5, 0.6, 'a single short low electronic start light beep at a race track'],
  ['RaceGo', 'one', 1, 1.2, 'a long high electronic start signal horn at a race track, the race begins'],
  ['LapBell', 'one', 1, 1.2, 'a bright trackside bell rung twice quickly, a lap completed'],
  ['FinalLap', 'one', 1.6, 2, 'an urgent fast ringing trackside bell and a short rising synth sting, the final lap'],
  ['RaceFinish', 'one', 2, 2.5, 'a chequered flag finish, a triumphant short brass fanfare sting with a crowd cheer'],
  ['KartRescue', 'one', 1.2, 1.4, 'a small crane winch whirring and a cable setting something down with a soft clunk'],
  // the beat
  ['TileLight', 'one', 0.5, 0.6, 'a soft warm synthesizer pluck, one clean note, like a dance floor tile lighting up'],
  ['TileWarn', 'one', 0.25, 0.5, 'a short sharp electronic warning blip, one high note, dry'],
  ['TileDrop', 'one', 0.9, 1.1, 'a heavy trapdoor snapping open and dropping away, a mechanical clack and a whoosh of air'],
  ['TileLand', 'one', 0.4, 0.5, 'two feet landing on a hollow glass dance floor panel, a short hollow thump'],
  ['BeatPerfect', 'one', 0.8, 1, 'a bright sparkling chime, a quick rising glissando of bells, a perfect move in a rhythm game'],
  ['BeatFall', 'one', 1.4, 1.6, 'a comic descending slide whistle of someone falling down a hole'],
  // the skatepark
  ['SkateRoll', 'loop', 3, 4, 'skateboard wheels rolling steadily over smooth concrete, close up, a constant hollow rumble, real recording'],
  ['SkateGrind', 'loop', 2, 3, 'a skateboard grinding along a metal rail, continuous harsh metallic scraping, real recording'],
  ['SkatePop', 'one', 0.5, 0.6, 'a skateboard ollie, the tail snapping sharply against concrete, one crisp pop, real recording'],
  ['SkateLand', 'one', 0.6, 0.7, 'a skateboard landing on concrete after a jump, four wheels slapping down and rolling away, real recording'],
  ['SkateFlip', 'one', 0.5, 0.6, 'a skateboard flipping in the air and being caught under the feet, a quick wooden flutter and a grip tape scuff'],
  ['SkatePush', 'one', 0.5, 0.6, 'one foot pushing off concrete on a skateboard, a short sneaker scuff and the wheels speeding up'],
  ['SkateBail', 'one', 1.4, 1.6, 'a skateboarder falling hard on concrete, the body tumbling and the board clattering away, real recording'],
  ['SkateBump', 'one', 0.6, 0.7, 'two skateboarders colliding, a dull body thud and two boards knocking together'],
  ['SkateBank', 'one', 0.9, 1.1, 'a bright punchy arcade score chime, two quick rising notes, points banked'],
  ['SkateSpot', 'one', 1.2, 1.4, 'a big spotlight switching on with a heavy clunk and an electric hum swelling'],
  ['SkateCheer', 'one', 1.6, 1.8, 'a small crowd of skaters cheering and banging their boards on the ground after a great trick'],
  // the dirt track
  ['MotoEngine', 'loop', 3, 4, 'a two-stroke motocross dirt bike engine held at a steady mid rev, close up, raspy and buzzing, real recording, constant pitch'],
  ['MotoLand', 'one', 0.7, 0.9, 'a motocross bike landing hard on packed dirt after a jump, suspension bottoming with a thud and a spray of earth, real recording'],
  ['MotoCrash', 'one', 1.6, 1.8, 'a motocross rider crashing, the bike slamming down and cartwheeling across dirt, plastic and metal clattering, real recording'],
  ['MotoKick', 'one', 0.5, 0.6, 'a heavy boot kicking the plastic side panel of a motorbike, a hollow thump'],
  ['MotoWall', 'one', 0.9, 1.1, 'a motorbike smashing sideways into a wooden trackside fence, boards cracking and a metal clang'],
  ['MotoMud', 'loop', 2, 3, 'a motorbike tyre churning through thick wet mud, continuous squelching and spraying, real recording'],
  ['MotoStall', 'one', 1.4, 1.6, 'an overheated motorbike engine spluttering, coughing and dying with a hiss of steam'],
  ['MotoCool', 'one', 0.9, 1.1, 'a quick blast of cooling water spray and a hiss of steam, refreshing'],
  ['MotoBoost', 'one', 1, 1.2, 'a two-stroke dirt bike engine screaming up through the revs in a sudden burst of acceleration'],
  ['MotoSkid', 'one', 0.9, 1.1, 'a motorbike tyre sliding sideways on loose dirt and oil, a gritty skid'],
  ['MotoMount', 'one', 0.9, 1.1, 'a rider picking a dirt bike up off the ground and kick-starting it, a clatter then the engine catching'],
  ['MotoGate', 'one', 1.2, 1.4, 'a motocross start gate dropping with a loud metal clang and a pack of dirt bikes roaring away'],
  // the floor is lava
  ['BlockWhistle', 'one', 1.2, 1.4, 'a huge heavy stone block falling through the air, a deep descending whistle of rushing wind'],
  ['BlockLand', 'one', 1.2, 1.4, 'a massive stone block slamming down onto a stone floor, a deep booming thud with grit and dust'],
  ['LavaBubble', 'loop', 4, 5, 'thick molten lava bubbling and glooping in a cavern, low rumbling and slow heavy pops, continuous'],
  ['LavaJump', 'one', 0.4, 0.5, 'a person jumping off a stone ledge, a quick shoe scuff and a short grunt of effort'],
  ['LavaGrab', 'one', 0.8, 0.9, 'hands slapping onto a stone ledge and a person hauling themselves up with a strained grunt and scraping shoes'],
  ['LavaStomp', 'one', 0.8, 0.9, 'a heavy two-footed landing on stone that sends out a shockwave, a deep thump and a short rumble'],
  ['LavaBurn', 'one', 1.6, 1.8, 'something plunging into molten lava, a violent searing hiss, a burst of flame and a comic yelp'],
  ['LavaSquash', 'one', 0.9, 1.1, 'a cartoon squash, a heavy block flattening something with a wet splat and a squeak'],
  ['LavaAlarm', 'one', 1.6, 1.8, 'a foundry klaxon blaring twice, harsh and urgent, with a deep rumble starting underneath'],
  ['LavaHop', 'one', 0.35, 0.5, 'a cartoon jump, one short springy upward whoosh with a soft pop at the start, bright, clean and dry, no voice'],
  ['LavaHop2', 'one', 0.35, 0.5, 'a quick light jump swish, a short rising cloth whoosh with a tiny rubbery boing, clean and dry, no voice'],
  ['LavaAir', 'one', 0.9, 1, 'a soft airy whoosh of a body falling fast through the air, wind rushing past and rising in pitch, smooth, no impact, no voice'],
  ['LavaTap', 'one', 0.25, 0.5, 'foley of two sneakers landing lightly on a stone block, a short soft double tap, close and dry'],
  ['LavaBonk', 'one', 0.5, 0.6, 'a bright punchy arcade hit confirm, a fat smack with a short sparkling ring on top, rewarding, a fighting game counter hit'],
  ['LavaOof', 'one', 0.5, 0.6, 'a person getting the wind knocked out of them, a short comic "oof!", a real voice, close and dry, nothing else'],
  ['LavaClimb', 'one', 0.5, 0.6, 'foley of a person hauling themselves up over a stone ledge, cloth and shoes scraping on rock and a short effort grunt, close and dry'],
  ['LavaStep', 'one', 0.14, 0.5, 'foley of a single sneaker footstep on a stone slab, one short dry tap, close'],
  ['LavaSplash', 'one', 1.4, 1.6, 'a heavy body plunging into thick molten lava, a huge gloopy splash with a deep boom and a loud searing sizzle of steam'],
  ['LavaScream', 'one', 1.1, 1.2, 'a cartoon character yelping in pain as they burn their backside, a short comic high "yeeow!", a real voice, close and dry, nothing else'],
  ['LavaKill', 'one', 0.9, 1, 'a short triumphant arcade knockout sting, two quick rising brass stabs with a bright bell, punchy'],
  ['LavaSurge', 'one', 3, 3.2, 'a volcano about to erupt, a deep rumbling roar swelling louder and louder with hissing steam, rising tension, no explosion'],
  ['LavaLast', 'one', 1.8, 2, 'a short triumphant victory sting, a rising brass flourish landing on one big bright major chord with a cymbal crash, a party game round won'],
  // the diner
  ['DinerFall', 'one', 1, 1.2, 'a big soft heavy thing dropping through the air, a short cartoon falling whistle sliding down in pitch with a soft rush of air, light and playful, no impact'],
  ['DinerBun', 'one', 0.6, 0.7, 'a giant soft bread bun dropping onto a tiled floor, one deep padded cushiony thump with a little puff of air, heavy but soft, close and dry'],
  ['DinerPatty', 'one', 0.6, 0.7, 'a huge raw burger patty slapping down flat onto a hard floor, one fat wet meaty smack, heavy, close and dry'],
  ['DinerCheese', 'one', 0.5, 0.6, 'a big floppy rubbery slice of cheese flapping down flat onto a table, one light wobbly slap, comic, close and dry'],
  ['DinerLettuce', 'one', 0.6, 0.7, 'a big heap of crisp lettuce leaves dropping onto a table, a leafy crunchy rustle and a soft pat, close and dry'],
  ['DinerGrab', 'one', 0.45, 0.5, 'two hands grabbing hold of something big and soft and heaving it up, a quick padded double pat and a short cloth rustle, close and dry, no voice'],
  ['DinerDrag', 'loop', 2.5, 3, 'something big, heavy and soft being dragged steadily across a tiled diner floor, a continuous low rubbing scrape with a faint squeak, close, steady'],
  ['DinerPlace', 'one', 0.6, 0.7, 'a layer squashed down onto a stacked burger, a soft juicy squish followed at once by a bright clean marimba note, satisfying, a puzzle piece placed in a game'],
  ['DinerStrain', 'loop', 3, 4, 'something stuck being pulled at hard, taut rubber stretching and wood creaking under strain, continuous tense creaking and squeaking, steady, no voice'],
  ['DinerAlarm', 'loop', 1.5, 2, 'a small kitchen timer alarm going off, an urgent fast repeating bright electronic beeping, steady, close and dry'],
  ['DinerSnap', 'one', 0.6, 0.7, 'something stuck suddenly tearing free, a loud rubbery snap and a wet suction pop, comic, punchy, close and dry'],
  ['DinerBell', 'one', 1.6, 1.8, 'a diner order-up counter bell struck twice quickly, two bright clear dings ringing out, close and dry'],
  ['DinerCheer', 'one', 2.4, 2.6, 'a handful of people in a diner cheering and clapping happily for a moment, a short warm burst of whoops and applause, no music'],
  ['DinerKitchen', 'loop', 5, 6, 'a busy diner kitchen heard from the dining room, a griddle sizzling steadily, a faint extractor fan and the odd clink of plates, no voices, no music, steady'],
  // the pitch
  ['SoccerKick', 'one', 0.5, 0.6, 'a football kicked as hard as possible, one sharp leathery crack of a boot smacking a big inflated ball, punchy, close and dry, no voice'],
  ['SoccerTap', 'one', 0.35, 0.5, 'a foot nudging a big soft inflated ball, one dull rubbery thump, gentle, close and dry'],
  ['SoccerBounce', 'one', 0.5, 0.6, 'a large inflated football bouncing once on grass turf, one deep hollow springy thud, close and dry'],
  ['SoccerBoards', 'one', 0.6, 0.7, 'a football slamming into the wooden perimeter boards of an indoor pitch, one loud hollow wooden bang with a short rattle, close and dry'],
  ['SoccerPost', 'one', 1, 1.2, 'a football hitting a hollow metal goalpost, a loud metallic clang that rings for a moment, close and dry'],
  ['SoccerNet', 'one', 0.8, 0.9, 'a football driving hard into a goal net, a fast swish and rustle of taut nylon netting billowing, close and dry, no crowd'],
  ['SoccerWhistle', 'one', 0.8, 0.9, 'a football referee blowing one sharp loud blast on a pea whistle, close and dry, nothing else'],
  ['SoccerFinal', 'one', 1.8, 2, 'a football referee blowing the full-time whistle, two short blasts and one long blast on a pea whistle, close and dry, nothing else'],
  ['SoccerRoar', 'one', 3, 3.2, 'a football stadium crowd erupting as a goal is scored, a sudden huge roar of cheering that swells and holds, no music, no commentator'],
  ['SoccerGroan', 'one', 2, 2.2, 'a football stadium crowd groaning in disappointment as their team concedes a goal, a long falling "ohhh", no music, no commentator'],
  ['SoccerCrowd', 'loop', 6, 7, 'a full football stadium crowd during play heard from the pitch, a steady murmur of thousands with distant chanting and clapping, no cheering peaks, no music, no commentator, steady'],
];
// the storey's track: pack, piece (its folder is "<piece> (RT ...)"), the mix; and for a track that goes round on the
// bar, the seconds its bars last: what rings on after them is laid under its start, and one gain brings it to LEVEL
export const LEVEL = -19.3;   // LUFS: where the other tracks stand once they are mono
export const MUSIC = [
  ['MusicRoof', 'Funk Music Pack', 'Move Your Feet', 'Main'],
  ['MusicFreezer', 'Electronic Music Pack Vol. 6', 'Electric', 'Main'],
  ['MusicFlood', 'Funk Music Pack', 'Sunny Days', 'Main'],
  ['MusicDesks', 'Jazz Music Pack', 'Swingin Stardust', 'Main'],
  ['MusicArcade', 'Electronic Music Pack Vol. 6', 'Lazer Invaders', 'Main'],
  ['MusicWar', 'Electronic Music Pack Vol. 6', 'Outta Time', 'Main'],
  ['MusicSky', 'Funk Music Pack', 'Dream Machine', 'Main'],
  ['MusicRace', 'Electronic Music Pack Vol. 6', 'Stanced', 'Main'],
  ['MusicBeat', 'Electronic Music Pack Vol. 6', 'Bulletin', 'Cut 60'],
  ['MusicSkate', 'Funk Music Pack', 'Wake Up', 'Main'],
  ['MusicMoto', 'Funk Music Pack', 'Snare Machine', 'Main'],
  ['MusicLava', 'Electronic Music Pack Vol. 6', 'Pure', 'Main', 90],
  ['MusicDiner', 'Jazz Music Pack', 'Cat Alley', 'Main'],
  ['MusicSoccer', 'Electronic Music Pack Vol. 6', 'High Grade', 'Main'],
  ['MusicSeesaw', 'Electronic Music Pack Vol. 6', 'Preamp', 'Main'],
  ['MusicTictac', 'Corporate Music Pack Vol. 1', 'Space Intruder', 'Main'],
  ['MusicLift', 'Jazz Music Pack', 'Velvet Lounge', 'Main'],
  ['MusicBell', 'Funk Music Pack', 'Nobody Knows', 'Main'],
  ['MusicCarousel', 'Electronic Music Pack Vol. 6', 'Color Swing', 'Main'],
  ['MusicCourt', 'Electronic Music Pack Vol. 6', 'Vanilla', 'Main'],
  ['MusicCue', 'Jazz Music Pack', 'Street Corners', 'Main'],
  ['MusicAlley', 'Funk Music Pack', 'The Right One', 'Main'],
  ['MusicConga', 'Funk Music Pack', 'Please Stay', 'Main'],
  ['MusicHands', 'Corporate Music Pack Vol. 1', 'Latest Kicks', 'Main'],
  ['MusicStreet', 'Funk Music Pack', 'Big Shot', 'Main'],
];
export const FILMS = ['Freezer', 'Pool', 'Office', 'Dark', 'Arcade', 'War', 'Sky', 'Race', 'Beat', 'Skate', 'Moto', 'Lava', 'Diner', 'Soccer', 'Seesaw', 'Tictac', 'Lift', 'Bell', 'Carousel', 'Court', 'Cue', 'Alley', 'Conga'].map(name => 'Film' + name);
export const files = () => [...SOUNDS.map(([name]) => `sounds/${name.toLowerCase()}.wav`), ...MUSIC.map(([name]) => `sounds/music/${name.toLowerCase()}.flac`), ...FILMS.map(name => `sounds/films/${name.toLowerCase()}.flac`)];

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
function trimmed(pcm, longest) {
  const n = pcm.length >> 1;
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i * 2)));
  let a = 0;
  while (a < n && Math.abs(pcm.readInt16LE(a * 2)) < peak * 0.06) a++;
  a = Math.max(0, a - 80);
  let b = Math.min(n - 1, a + (longest * RATE | 0));
  while (b > a && Math.abs(pcm.readInt16LE(b * 2)) < peak * 0.006) b--;
  b = Math.min(b + (RATE * 0.04 | 0), n - 1, a + (longest * RATE | 0));
  const samples = new Float32Array(Math.max(b - a + 1, 1)), fade = Math.min(Math.max(RATE * 0.08, samples.length * 0.22) | 0, samples.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE((a + i) * 2) / (peak || 1) * 0.9 * Math.min(1, i / 40, (samples.length - 1 - i) / fade);
  return samples;
}
function looped(pcm, longest) {
  const n = Math.min(pcm.length >> 1, longest * RATE | 0), cross = Math.min(RATE * 1.2 | 0, n >> 2), length = n - cross, samples = new Float32Array(length);
  let energy = 0, peak = 0;
  for (let i = 0; i < length; i++) {
    const k = i < cross ? i / cross : 1;
    samples[i] = pcm.readInt16LE(i * 2) / 32768 * Math.sqrt(k) + (i < cross ? pcm.readInt16LE((length + i) * 2) / 32768 * Math.sqrt(1 - k) : 0);
    energy += samples[i] * samples[i]; peak = Math.max(peak, Math.abs(samples[i]));
  }
  const gain = Math.min(0.12 / Math.sqrt(energy / length || 1), 0.9 / (peak || 1));
  for (let i = 0; i < length; i++) samples[i] *= gain;
  return samples;
}
async function generate(text, seconds) {
  const keyFile = process.env.ELEVEN_KEY_FILE;
  if (!keyFile || !fs.existsSync(keyFile)) throw new Error('a sound is new: set ELEVEN_KEY_FILE to the file holding the ElevenLabs API key');
  for (let attempt = 0; ; attempt++) {
    const r = await fetch('https://api.elevenlabs.io/v1/sound-generation', { method: 'POST', headers: { 'xi-api-key': fs.readFileSync(keyFile, 'utf8').trim(), 'content-type': 'application/json' },
      body: JSON.stringify({ text, duration_seconds: seconds, prompt_influence: 0.6 }) });
    if ((r.status === 429 || r.status >= 500) && attempt < 5) { await new Promise(done => setTimeout(done, 4000 * (attempt + 1))); continue; }
    if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return execFileSync(FFMPEG, ['-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ac', '1', '-ar', String(RATE), 'pipe:1'], { input: Buffer.from(await r.arrayBuffer()), maxBuffer: 64 << 20 });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(path.join(ROOT, 'sounds', 'music'), { recursive: true });
  const redo = (option('--redo', '') || '').split(',').filter(Boolean);
  const musicOnly = process.argv.includes('--music');
  const wanted = musicOnly ? [] : SOUNDS.filter(([name]) => !fs.existsSync(path.join(ROOT, 'sounds', `${name.toLowerCase()}.wav`)) || redo.includes(name));
  const aside = fs.mkdtempSync(path.join(os.tmpdir(), 'sounds-'));
  let next = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < wanted.length) {
      const [name, kind, longest, seconds, text] = wanted[next++];
      const pcm = await generate(text, seconds), samples = kind === 'loop' ? looped(pcm, longest) : trimmed(pcm, longest);
      fs.writeFileSync(path.join(aside, `${name.toLowerCase()}.wav`), wav(samples));
      console.log(`${name.padEnd(14)} ${(samples.length / RATE).toFixed(2)} s`);
    }
  }));
  for (const [name] of wanted) fs.copyFileSync(path.join(aside, `${name.toLowerCase()}.wav`), path.join(ROOT, 'sounds', `${name.toLowerCase()}.wav`));
  fs.rmSync(aside, { recursive: true, force: true });

  const packs = option('--music-dir', process.env.MUSIC_DIR || 'D:/Music');
  for (const [name, pack, piece, mix, round] of MUSIC) {
    const out = path.join(ROOT, 'sounds', 'music', `${name.toLowerCase()}.flac`);
    if (fs.existsSync(out) && !redo.includes(name)) continue;
    const dir = fs.existsSync(path.join(packs, pack)) ? fs.readdirSync(path.join(packs, pack)).find(d => d.startsWith(piece + ' (')) : null;
    const file = dir ? fs.readdirSync(path.join(packs, pack, dir)).find(f => f.endsWith(` ${mix}.wav`)) : null;
    if (!file) { console.log(`${name}: no "${piece}" ${mix} under ${packs}/${pack}: left as it is`); continue; }
    if (round) {
      const at = Math.round(round * RATE), graph = `[0:a]aresample=${RATE},aformat=sample_fmts=dbl:channel_layouts=mono,asplit[a][b];[a]atrim=end_sample=${at}[bars];[b]atrim=start_sample=${at},asetpts=PTS-STARTPTS[ring];[bars][ring]amix=inputs=2:duration=first:normalize=0`;
      const heard = String(spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', path.join(packs, pack, dir, file), '-filter_complex', `${graph},ebur128=peak=true[out]`, '-map', '[out]', '-f', 'null', '-'], { maxBuffer: 64 << 20 }).stderr);
      const summary = heard.slice(heard.lastIndexOf('Summary:')), lufs = +(summary.match(/I:\s+(-?[\d.]+) LUFS/) || [])[1], peak = +(summary.match(/Peak:\s+(-?[\d.]+) dBFS/) || [])[1];
      if (!Number.isFinite(lufs) || !Number.isFinite(peak)) throw new Error(`${name}: its loudness could not be measured`);
      const gain = Math.min(LEVEL - lufs, -1.5 - peak);
      execFileSync(FFMPEG, ['-loglevel', 'error', '-y', '-i', path.join(packs, pack, dir, file), '-filter_complex', `${graph},volume=${gain.toFixed(2)}dB[out]`, '-map', '[out]', '-c:a', 'flac', '-sample_fmt', 's32', '-bits_per_raw_sample', '24', out]);
    }
    else execFileSync(FFMPEG, ['-loglevel', 'error', '-y', '-i', path.join(packs, pack, dir, file), '-ac', '1', '-ar', String(RATE), '-af', 'loudnorm=I=-16:TP=-1.5', '-c:a', 'flac', out]);
    console.log(`${name.padEnd(14)} ${piece} (${pack})  ${(fs.statSync(out).size / 1048576).toFixed(1)} MB`);
  }

  if (musicOnly) { console.log(`make-sounds: ${MUSIC.length} tracks`); process.exit(0); }
  fs.mkdirSync(path.join(ROOT, 'sounds', 'films'), { recursive: true });
  for (const name of FILMS) {
    const out = path.join(ROOT, 'sounds', 'films', `${name.toLowerCase()}.flac`);
    if (!fs.existsSync(out)) execFileSync(FFMPEG, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `anullsrc=r=${RATE}:cl=mono`, '-t', '0.1', '-c:a', 'flac', out]);
  }
  const all = [...SOUNDS.map(([name]) => name), ...MUSIC.map(([name]) => name), ...FILMS];
  const said = all.map(name => JSON.stringify(name.replace(/([a-z])([A-Z])/g, '$1 $2').toUpperCase()));
  const lasts = all.map(name => { const file = path.join(ROOT, 'sounds', `${name.toLowerCase()}.wav`); return `${(fs.existsSync(file) ? (fs.statSync(file).size - 44) / 2 / RATE : 0).toFixed(2)}f`; });
  fs.writeFileSync(path.join(ROOT, 'Code', 'Sounds.gs'), `// Generated by tools/make-sounds.mjs. Do not edit.\n\npublic static class Sounds\n{\n${all.map((name, k) => `\tpublic const int ${name} = ${k};`).join('\n')}\n\tpublic const int Count = ${all.length};\n\tpublic static readonly string[] Names = { ${said.join(', ')} };\n\tpublic static readonly float[] Seconds = { ${lasts.join(', ')} };\n}\n`);
  console.log(`make-sounds: ${SOUNDS.length} effects (${wanted.length} new), ${MUSIC.length} tracks`);
}
