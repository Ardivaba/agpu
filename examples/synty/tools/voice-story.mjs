// The people by the walker's start (tools/make-voices.mjs speaks these; Code/SyntyVoices.gs plays them): six people who
// know each other, what they talk about while nothing happens, and what each says when something does.
//
// The cast, in the order the ragdolls are made (RagdollPlay's people by the start; a body each, tools/synty-character.mjs):
// When the shooting starts each does what is in them (nerve): runs from it, joins the one they are close to, or stands
// where they are. Whoever still stands goes to the other when the other is hurt, and stays down by them.
// Each stands their own way (stance) and some lines come with a gesture (ACT below).
//   Maya   warm, practical, the one who keeps things together        with Danny
//   Ruby   dry, protective, the older sister                         Kit's sister
//   Kit    a drummer, the youngest, jokes when she is scared         Ruby's sister
//   Danny  an optimist, sure of himself past his skill               with Maya
//   Lena   earnest, a worrier, looks after her father                Gus's daughter
//   Gus    an old sailor, gruff, dry, afraid of nothing              Lena's father
// [tags] steer the delivery (ElevenLabs v3) and are not shown.
export const CAST = [
  { name: 'Maya', voice: 'laura', partner: 3, stance: 'stand', nerve: 'joins' },
  { name: 'Ruby', voice: 'sarah', partner: 2, stance: 'arms_folded', nerve: 'joins' },
  { name: 'Kit', voice: 'jessica', partner: 1, stance: 'stand', nerve: 'runs' },
  { name: 'Danny', voice: 'chris', partner: 0, stance: 'hands_on_hips', nerve: 'joins' },
  { name: 'Lena', voice: 'matilda', partner: 5, stance: 'shy', nerve: 'joins' },
  { name: 'Gus', voice: 'bill', partner: 4, stance: 'arms_folded', nerve: 'stands' },
];
const [MAYA, RUBY, KIT, DANNY, LENA, GUS] = [0, 1, 2, 3, 4, 5];

// The talk, a turn after a turn: [who, what]; null ends a subject (a longer pause before the next).
export const CALM = [
  [DANNY, "Okay, so is nobody going to talk about the casino? Somebody walked out of the vault with four million."],
  [GUS, "[chuckles] Four million. In my day you got a sandwich and a black eye."],
  [RUBY, "They're saying it was an inside job. It has to be."],
  [KIT, "Ruby thinks everything is an inside job. She thinks the vending machine is an inside job."],
  [RUBY, "That machine has eaten nine of my dollars, Kit. Nine."],
  [MAYA, "[laughs] She's got a point. It took my last quarter yesterday."],
  [LENA, "Dad, tell them what you saw. Down by the docks."],
  [GUS, "Ah, it's nothing. A van, no plates, two in the morning. Probably fishermen."],
  [DANNY, "Fishermen. With a van full of duffel bags."],
  [GUS, "I didn't say they were good fishermen."],
  null,
  [MAYA, "Anyway. Danny and I finally put the deposit down on the boat."],
  [LENA, "No way. The little blue one? With the terrible name?"],
  [DANNY, "The name is staying. Knot Today is a great name."],
  [MAYA, "[sighs] We are changing the name."],
  [KIT, "Can you even sail, Danny?"],
  [DANNY, "I've watched a lot of videos."],
  [GUS, "[laughs] Kid, the sea doesn't watch videos. Come by on Sunday, I'll show you the ropes. Literally."],
  [MAYA, "Please do. I would like to survive our first trip."],
  null,
  [KIT, "Oh! Before I forget. We're playing the Crab Shack tonight. Nine o'clock. You're all coming."],
  [RUBY, "Last time you played, the power went out."],
  [KIT, "That was atmosphere."],
  [RUBY, "That was the amp catching fire, Kit."],
  [LENA, "I'll come. Dad, you're coming too."],
  [GUS, "Is it loud?"],
  [KIT, "It is extremely loud."],
  [GUS, "[sighs] I'll bring my good ear."],
  [DANNY, "We'll be there. Maya's been humming your song all week."],
  [MAYA, "I have not. ... Okay, a little."],
  [RUBY, "[warmly] Fine. I'll be there too. Somebody has to hold the fire extinguisher."],
  null,
  [LENA, "It's nice, isn't it? Just this. Nothing going on."],
  [MAYA, "Don't jinx it."],
  [GUS, "Quiet nights are the good ones. You'll learn that."],
  null,
];

// What each says of their own accord: panic (the shooting starts; 3), aimed (a gun on them; 2), after (it has gone
// quiet; 2), hurt (shot: in a leg, in the body, in an arm or a hand; 3), plead (down and looked at; 2).
export const OWN = [
  { panic: ["[screaming] Danny! Danny, get down!", "[panicked] He's shooting! Oh my god, he's shooting!", "[shouting] Everybody run! Go, go!"],
    aimed: ["[scared] Hey... hey, okay. We don't want any trouble.", "[shaky] Please. Just put it down. Please."],
    after: ["[shaky] Is he gone? Somebody tell me he's gone.", "[crying] Why? We were just standing here..."],
    hurt: ["[screams] My leg! Danny, my leg!", "[gasping] I'm hit... oh god, I'm hit...", "[cries out] Ah! My arm!"],
    plead: ["[weak, crying] Please... we never did anything to you...", "[sobbing] Just let us go. Please."] },
  { panic: ["[screaming] Kit! Kit, get behind me!", "[shouting] Gun! He's got a gun!", "[shouting] Get away from us!"],
    aimed: ["[tense] Don't. Whatever you're thinking, don't.", "[scared] Okay, okay! Take whatever you want!"],
    after: ["[breathing hard] Is everyone... who's hurt? Who's hurt?!", "[shaky] I can't stop shaking. I can't stop."],
    hurt: ["[screams] Agh! My leg!", "[groaning] Ugh... that's... that's bad...", "[hissing in pain] Sss... you'll pay for that!"],
    plead: ["[weak] Not her. Do what you want to me. Not her.", "[bitter, weak] What do you even want?"] },
  { panic: ["[screaming] Ruby!", "[panicked] No no no no no!", "[crying out] What is happening?!"],
    aimed: ["[scared] Whoa, whoa, whoa. I'm nobody. I'm just a drummer!", "[shaky] Please don't. I've got a gig tonight..."],
    after: ["[crying] I want to go home. I just want to go home.", "[whispering] Is it over...?"],
    hurt: ["[shrieks] Ow ow ow! My leg!", "[whimpering] Oh no... oh no, that's a lot of blood...", "[yelps] My hand! I need that hand!"],
    plead: ["[crying] Please... I'm only twenty-two...", "[weak] I'll be quiet. I'll be so quiet. Please."] },
  { panic: ["[shouting] Maya, run! Run!", "[panicked] What the hell, man?!", "[shouting] Everybody down! Get down!"],
    aimed: ["[tense] Easy. Easy, buddy. Nobody has to get hurt.", "[scared] Look, take my wallet. Just let her go."],
    after: ["[breathing hard] Okay. Okay. Who's still with me?", "[shaky] I think... I think he stopped."],
    hurt: ["[screams] Aah! My knee!", "[gasping] Ugh... okay... okay, that's bad...", "[cries out] Agh! He got my arm!"],
    plead: ["[weak] Please, man... just walk away...", "[pleading] Whatever this is about, it's not us."] },
  { panic: ["[screaming] Dad! Dad, get down!", "[panicked] Oh god, oh god, oh god!", "[shouting] Somebody call the police!"],
    aimed: ["[scared] Please... he's an old man. Leave him alone.", "[shaky] I'm not going to move. See? Not moving."],
    after: ["[crying] Dad? Dad, where are you?", "[shaky] We need an ambulance. Somebody call an ambulance!"],
    hurt: ["[screams] Aah! Dad! My leg!", "[gasping] I can't... I can't breathe...", "[cries out] Ow! My arm!"],
    plead: ["[sobbing] Please stop. Please, please stop.", "[weak] He's all I've got. Please."] },
  { panic: ["[shouting] Lena! Get behind the dumpster!", "[angry] You coward! They're just kids!", "[shouting] Run, all of you! Go!"],
    aimed: ["[steady] Son, I've stared down worse than you.", "[gruff] Point that at me. Not at them."],
    after: ["[tired] Seventy years... and I've never seen anything like it.", "[gruff] Everybody stay low. He might come back."],
    hurt: ["[grunts in pain] Gah! The good leg, too!", "[groaning] Hnngh... that one... that one counted...", "[growls] Argh! Is that all you've got?!"],
    plead: ["[weak] You've had your fun... leave the young ones be.", "[gruff, weak] Go on, then. Finish it. I'm not begging."] },
];

// What each says about the one they are close to, by what has become of the two of them:
//   0, 1  the other is hurt and I stand       2, 3  the other is dead        4  the other is dead, a while on
//   5     I am hurt, to the other who stands  6     my answer to the other's 5
//   7     we are both hurt                    8     my answer to the other's 7
//   9     I am hurt and the other is dead: calling for them
export const PAIR = [
  ["[screaming] Danny! No! He's hit, he's hit!", "[crying] Danny, look at me. Look at me! You're okay, you're okay...",
   "[wailing] Danny! No, no, no! Danny!", "[sobbing] He's not breathing. He's not breathing!",
   "[numb] We just bought a boat. We just bought a stupid boat.",
   "[weak] Danny... it hurts. It really hurts.", "[shaky] You're okay. You're okay. Help is coming, I promise.",
   "[weak] Danny...? You too?", "[weak laugh] Some first mate I turned out to be.",
   "[weak] Danny...? Danny, answer me..."],
  ["[screaming] Kit! No! Not her!", "[crying] Kit, hey, hey. Eyes on me, little sister. Eyes on me.",
   "[wailing] Kit! Kit! Oh god, no!", "[sobbing] She's just a kid. She was just a kid!",
   "[numb] She had a gig tonight. Nine o'clock. I was going to hold the fire extinguisher.",
   "[weak] Kit... don't look. Don't look at it, okay?", "[shaky] You're not missing anything. I'll carry you there myself.",
   "[weak] Kit... you still with me?", "[weak] Yeah. I'm not going anywhere without you.",
   "[weak] Kit...? Kit, where are you?"],
  ["[screaming] Ruby! Ruby's hurt!", "[crying] Get up. Ruby, please get up. You always get up.",
   "[wailing] Ruby! No! Ruby!", "[sobbing] Don't leave me. You promised. You promised!",
   "[numb] Who's going to tell me my band is terrible now?",
   "[weak] Ruby... am I going to miss the gig?", "[crying] I'm looking at you. Only you. You're fine. You're fine.",
   "[weak] Ruby...? Say something.", "[weak laugh] Worst gig ever.",
   "[weak] Ruby...? I'm scared. Ruby?"],
  ["[screaming] Maya! Oh god, Maya!", "[panicked] Stay still, baby. Don't move. I've got you.",
   "[wailing] Maya! Maya!", "[sobbing] No. No, come on. Come back. Please come back.",
   "[numb] She wanted to change the name. I should have let her change the name.",
   "[weak] Maya... I can't... I can't feel my legs.", "[shaky] I know, baby. I know. Just keep talking to me.",
   "[weak] Maya... they got me too.", "[weak] Hey. Still here. Still right here.",
   "[weak] Maya...? Say something. Please."],
  ["[screaming] Dad! Daddy!", "[crying] Dad, don't you dare. Stay awake. Stay awake!",
   "[wailing] Dad! Dad! No!", "[sobbing] Daddy, wake up. Please wake up.",
   "[numb] He was going to teach Danny to sail on Sunday.",
   "[weak] Dad... I'm cold. Why am I so cold?", "[crying] That is not a scratch, Dad! Stop being brave!",
   "[weak] Dad... give me your hand.", "[weak] I'm here, Dad. I'm right here.",
   "[weak] Dad...? Daddy...?"],
  ["[roaring] Lena! No!", "[voice breaking] My girl... hold on, sweetheart. Papa's here.",
   "[wailing] Lena! Not my girl! Not my little girl!", "[broken] Take me. You should have taken me.",
   "[numb] A father shouldn't... a father shouldn't be the one left.",
   "[weak] Lena... I'm alright. It's just a scratch, sweetheart.", "[shaky] I know, sweetheart. Here, take my jacket. Stay with me.",
   "[weak] Lena... can you hear me?", "[weak] I hear you, sweetheart. I hear you.",
   "[weak] Lena...? Sweetheart...?"],
];

// Whom each turn of the talk is said to (the speaker looks at them), in the turns' order; -1: whoever spoke before.
export const TOWARD = [
  -1, DANNY, DANNY, MAYA, KIT, RUBY, GUS, LENA, GUS, DANNY,
  LENA, MAYA, LENA, DANNY, DANNY, KIT, DANNY, GUS,
  RUBY, KIT, RUBY, KIT, GUS, KIT, GUS, LENA, KIT, DANNY, KIT,
  MAYA, LENA, LENA,
];

// What each turn of the talk is said with (an act of tools/sidekick-clips.mjs, done once as the line starts; null: just
// said). Most lines are just said.
export const ACT = [
  'point_small', null, null, 'point_thumb', 'shake_finger', 'nod_small', null, 'wave_away', 'headshake_small', 'shrug',
  null, null, 'thumbs_up', 'facepalm', null, 'shrug', 'head_tap', 'nod_large',
  'air_guitar', 'headshake_disappointed', 'shrug', 'point_small', 'nod_small', 'chin_scratch', 'thumbs_up', 'headshake_small', 'point_thumb', 'headshake_small', null,
  null, null, 'nod_small',
];

// Somebody at their post (Code/SyntyHost.gs; Palm Island's receptionist): a welcome (3), offers of help in turn (3),
// a weapon pointed at them (3, in turn), a shot (2), the quiet after (1), and what is said about the things on the counter.
export const HOST = {
  name: 'Sofia', voice: 'sarah',
  greet: ["Good evening, and welcome to the Palm Royale.", "Welcome to the Palm Royale. Lovely to have you with us.", "[warmly] Hello there! Welcome to the Palm Royale."],
  help: ["The gaming hall is just through the doors on your right. Tables, slots, the lot.", "The restaurant and the poker salon are upstairs. The lift is past the gaming hall.", "If there's anything you need, anything at all, just ring the bell."],
  aimed: ["[frightened] Oh my god. Okay. Okay. My hands are up.", "[shaky] Please... I only work the desk. I don't have the vault keys.", "[pleading] Take whatever you want. Just please don't hurt anyone."],
  shots: ["[screaming] Security! Security!", "[screaming] Somebody help! He's shooting!"],
  relief: ["[shaky] Thank you. ... Thank you. Please, just go."],
  // the bell on the counter rung (again, and again), the bell or the computer carried off (asked, told, warned), put back
  bell: ["Yes? How can I help you?", "[patiently] I'm right here, you know.", "[irritated] Once is enough, thank you."],
  tookBell: ["Excuse me! That bell belongs to the hotel. Put it back, please.", "[firmly] I asked you nicely. The bell. Back on the counter.", "[angry] Put it back right now, or I'm calling security."],
  tookScreen: ["Hey! What are you doing? That's my computer!", "[firmly] Put the monitor back. I need that to work.", "[angry] Put it down! I mean it, I will call security!"],
  back: ["[relieved] Thank you. Was that so hard?"],
  // the first thing put back: relief, out loud
  laugh: ["[laughing] Ha ha ha ha! Oh... oh, you had me going. Thank you."],
  // at her shop (the backpack open at it): asked for chips (2, in turn), chips bought (3, in turn), a great many of
  // them at once, chips she sold brought straight back (amused, dry, cross), more chips cashed than she ever sold
  // (somebody won), the shop shut after a trade
  shop: ["Chips? Of course. How many would you like?", "Back again? Let's see what you need."],
  bought: ["There you are. Good luck in there.", "All yours. May the cards be kind.", "Here you go. Don't spend them all in one place."],
  big: ["[impressed] Oh! A high roller. Enjoy yourself tonight."],
  // Chips bought only to be sold straight back, round after round. She goes down a long ladder of it, a rung a trade:
  // waste when they come back, again when they are bought once more. At its foot there is one thing she has been
  // saving (egg), and after that she is used to it (used: any of them, each once a round, never one of the last two).
  waste: [
    "[amused] Changed your mind? That's quite all right.",
    "[dryly] So... you bought them just to sell them back. Okay.",
    "[irritated] Are we doing this all night? Some of us are working.",
    "[flatly] And they're back. What a journey they've had.",
    "[sighs] You know the casino is that way. Through the doors. Where the chips go.",
    "[suspicious] Is this a test? Did management send you?",
    "[through her teeth] I am counting to ten. In chips.",
    "[pleading] Please. I have a family. They think I do something important.",
    "[deadpan] These chips have spent more time with you than my last boyfriend spent with me.",
    "[whispering] Are you laundering something? Blink twice.",
    "[hollow] Time is a circle. The chips come. The chips go. I remain.",
    "[brightening, a little cracked] You know what? I'm starting to look forward to it.",
    "[fondly] There they are. My little travellers. Welcome home.",
    "[calmly] I've named them, you know. Every one. That one is Kevin.",
  ],
  again: [
    "[politely] The same again? Of course.",
    "[dryly] Ah. The chips. Again. What a surprise.",
    "[flatly] Let me guess.",
    "[sighs] I had just put those away.",
    "[irritated] They were right there. In your hand. A minute ago.",
    "[tired] Would you like me to simply hold them up, and you can look at them?",
    "[sarcastic] Ooh. A big spender. I'll alert the press.",
    "[muttering] Buy, sell, buy, sell. It's like watching the stock market, but sadder.",
    "[exasperated] What do you want from me? Is it money? You keep giving it back!",
    "[resigned] Fine. Here. Take them. See if I care.",
    "[conspiratorial] Between us? This is the most anybody has talked to me all week.",
    "[warmly, defeated] Here you go, sweetheart. Don't be a stranger. As if you could.",
    "[cheerful, unhinged] Chips! Fresh chips! Get them while they're exactly the same!",
  ],
  egg: ["[solemnly] Stop. Wait. ... By the power vested in me by the Palm Royale, for outstanding and completely pointless dedication, I name you Employee of the Month. You don't work here. I checked. The prize is chips. It was always chips."],
  used: [
    "[breezily] The usual?",
    "[humming] Round and round they go.",
    "[fondly] Never change.",
    "[deadpan] Chips. You. Me. As it was foretold.",
    "[yawning] Mm-hm.",
    "There we are. See you in thirty seconds.",
    "[deadpan] Riveting.",
    "[warmly] My favourite customer. My only customer.",
  ],
  win: ["[delighted] Oh my goodness! Somebody had a very good night! Congratulations!"],
  bye: ["[warmly] Have a lovely evening."],
};
export const HOST_KINDS = [['greet', 3], ['help', 3], ['aimed', 3], ['shots', 2], ['relief', 1], ['bell', 3], ['tookBell', 3], ['tookScreen', 3], ['back', 1], ['laugh', 1], ['shop', 2], ['bought', 3], ['big', 1], ['waste', 14], ['win', 1], ['bye', 1], ['again', 13], ['egg', 1], ['used', 8]];

// Small talk between a guest who walks about and the host (Code/SyntyChat.gs; Palm Island's Marcus and Sofia): a few
// exchanges, each shorter than the last; [0 the guest | 1 the host, what], null between exchanges.
export const GUEST = { name: 'Marcus', voice: 'charlie' };
export const CHAT = [
  [0, "Evening, Sofia. Quiet night?"],
  [1, "Evening, Marcus. Quiet so far. Don't jinx it."],
  [0, "Any luck getting that vending machine fixed?"],
  [1, "[laughs softly] It ate the repairman's coins too."],
  null,
  [0, "Is the restaurant still serving? My father's getting hungry."],
  [1, "Until eleven. Try the fish."],
  [0, "[amused] You always say the fish. Thanks. I'd better get back to him."],
  [1, "[warmly] Good luck to you both."],
];

// Somebody who keeps a line (Code/SyntyGuard.gs; Palm Island's officer in the staff corridor): the walker coming up to
// it (3, in turn), over it (3), followed and told to leave (3, in turn), out again (2), a weapon out (2).
export const GUARD = {
  name: 'Officer Reyes', voice: 'brian',
  warn: ["[firmly] Stop right there. This is a restricted area. Staff only.", "[sternly] That red line is as far as you go. Turn around.", "[impatient] I'm not going to say it again. Behind the line. Now."],
  crossed: ["[sharply] Hey! I said stop! You do not cross that line!", "[angry] Hey! Get back here! That area is off limits!", "[shouting] Stop! You are trespassing!"],
  follow: ["[sternly] Sir. You need to leave this area. Right now.", "[firmly] I'm not leaving your side until you're back behind that line.", "[angry] Last warning. Walk out, or I walk you out."],
  back: ["[gruffly] Good. And stay behind the line.", "[dryly] That's better. Don't make me come after you again."],
  armed: ["[commanding] Put the weapon away. Do it now.", "[tense] Easy. Nobody needs to get hurt over a hallway."],
};
// Somebody who roams (Code/SyntyRoamer.gs; Palm Island's guest about the casino's upper floor): what he may say to
// the walker who comes up to him, by what he is at (some ways of saying each, one in turn; whether he says anything
// is a chance). He is a guest with an evening to kill and no hurry at all.
export const ROAMER = {
  name: 'Hugo', voice: 'james',
  sofa: ["Evening. Best seat in the building, this. Nobody deals you anything here.", "Don't mind me. I'm resting between bad decisions.", "If you're looking for the restaurant, follow the shouting."],
  shelf: ["A casino with a library. Somebody here has a sense of humour.", "I keep hoping one of these is about winning."],
  occupied: ["Occupied!", "[strained] There's somebody in here!", "One moment! ... Several, in fact."],
  basin: ["Always wash your hands. You never know who's shaken them.", "Forty years, and I still can't work these taps."],
  coffee: ["The coffee's free up here. It's the only thing that is.", "I wouldn't. It's hot, and that's all it has going for it."],
  bar: ["Sit, if you like. I'm told the stools don't bite.", "Long night. Good, though. I think. Ask me tomorrow."],
  passing: ["Evening.", "Excuse me. Places to be.", "Lovely carpet, this. Miles of it."],
};
export const ROAMER_KINDS = [['sofa', 3], ['shelf', 2], ['occupied', 3], ['basin', 2], ['coffee', 2], ['bar', 2], ['passing', 3]];
export const GUARD_KINDS = [['warn', 3], ['crossed', 3], ['follow', 3], ['back', 2], ['armed', 2]];

// A word between the guest and somebody at a machine (Code/SyntyVisit.gs; Palm Island's Marcus and his father
// Walter, at the slots): [0 the guest | 1 the one playing, what], as many turns either way. "won" when the one
// playing has had a win since sitting down, "lost" when not. It ends with the errand the small talk goes on from.
export const ELDER = { name: 'Walter', voice: 'george' };
export const VISIT = {
  won: [
    [0, "Dad! How's it going over here?"],
    [1, "[chuckling] Marcus, my boy! Three in a row, not ten minutes ago. I told you this machine was warm."],
    [0, "[amused] You say that about every machine."],
    [1, "And one day I'm right. Listen... I'm getting hungry. Go and ask if the restaurant is still serving, would you?"],
    [0, "Sure, Dad. Don't spend it all before I'm back."],
  ],
  lost: [
    [0, "Dad! How's it going over here?"],
    [1, "[grumbling] Don't ask. This thing has eaten forty dollars and given me nothing."],
    [0, "Maybe try another machine?"],
    [1, "[stubbornly] No, no. It's due. I can feel it. But I'm getting hungry. Go and ask if the restaurant is still serving, would you?"],
    [0, "Sure, Dad. Go easy on it."],
  ],
  // back from the errand, standing by them still
  report: [
    [0, "They're serving until eleven, Dad. She says try the fish."],
    [1, "[chuckling] She always says the fish. Sit down, sit down. One more spin, then we eat."],
    [0, "[amused] One more spin. Sure."],
  ],
  // side by side at the machines: short exchanges, each once a round in an order drawn afresh
  banter: [
    [[0, "How long have you been on this one?"], [1, "[cheerfully] Since before your mother stopped calling."]],
    [[1, "Your mother thinks I'm at the hardware store."], [0, "[laughs] At midnight, Dad?"]],
    [[0, "Any system I should know about?"], [1, "Press the button. Pray. Repeat."]],
    [[1, "In my day these had a proper lever. Felt like you'd earned it."], [0, "[amused] So you've said. Every time."]],
    [[0, "We should eat before they close."], [1, "One more spin."], [0, "[sighs] You said that six spins ago."]],
    [[1, "[quietly] See that woman down the row? She hasn't left that stool since Tuesday."], [0, "[whispering] Dad. She can hear you."]],
  ],
};

// Two people sat together, talking between themselves (Code/SyntyCouple.gs), a script each: [0 the first | 1 the
// second, what]. opening: what they have to say to each other, once, from beginning to end; [null, seconds, beat]
// in it is a pause after the line before (a beat, numbered from 1, is told to the game: something may happen then).
// talk: their short exchanges afterwards, each once a round in an order drawn afresh. mind: what somebody who comes
// too close to listen is told, in turn. resume: one of them picking it up.
export const COUPLES = [
  // Palm Island's Nina and Theo, on the sofa by the aquarium
  { a: { name: 'Nina', voice: 'lily' }, b: { name: 'Theo', voice: 'will' },
    opening: [],
    talk: [
      [[0, "How much are we down?"], [1, "Depends. Are we counting the taxi?"], [0, "[flatly] Theo."], [1, "Two hundred. Give or take the taxi."]],
      [[0, "Your sister texted. She wants to know if we've eloped."], [1, "[laughs] In a casino? What does she think this is, Vegas?"], [0, "She says your mum has already bought a hat."]],
      [[1, "The barman says there's a vault back there. Behind the policeman."], [0, "[amused] And you're going to rob it, are you?"], [1, "I'm just saying. He looks bored."], [0, "He looks armed."]],
      [[0, "I've named the big one Gerald."], [1, "The fish?"], [0, "He's been watching us all night. He knows things."]],
      [[1, "That lady on the slots has been here longer than the carpet."], [0, "[whispering] I heard she won the jackpot in ninety-four and never left."], [1, "That's not a story. That's a warning."]],
      [[0, "One more hour, then we go."], [1, "You said that an hour ago."], [0, "And I meant it then, too."]],
    ],
    mind: [
      [0, "[coldly] Can we help you?"],
      [1, "[irritated] Do you mind? This is a private conversation."],
      [0, "[whispering] He's still standing there."],
      [1, "[firmly] Mate. Go and stare at the fish."],
    ],
    resume: [
      [1, "[low] Anyway. Where were we?"],
      [0, "[sighs] Some people."],
    ] },
  // Nigel and Clive, at two machines of the far row: eleven years of Thursdays, and they cannot stand each other
  { a: { name: 'Nigel', voice: 'daniel' }, b: { name: 'Clive', voice: 'callum' },
    opening: [
      [0, "Evening, Clive. Still here, I see."],
      [1, "Evening, Nigel. Still talking, I hear."],
      [null, 1.6, 1],
      [0, "That's my machine you're on, by the way."],
      [1, "Is it? I didn't see your name on it. I looked. Thoroughly."],
      [0, "I have sat at that machine every Thursday for eleven years."],
      [1, "And it shows, Nigel. The stool has given up."],
      [null, 2.2, 2],
      [0, "You still owe me forty pounds from the Christmas raffle."],
      [1, "I owe you nothing. That ham was contested."],
      [0, "It was not contested. It was mine. I had the ticket."],
      [1, "You had a ticket."],
      [null, 2.6, 3],
      [0, "[sighs] How's Margaret?"],
      [1, "[flatly] She left."],
      [null, 1.4, 4],
      [0, "...Sensible woman."],
      [1, "[dryly] She says the same about your Doreen."],
      [null, 2, 5],
      [0, "Same time next Thursday, then?"],
      [1, "[grudgingly] Wouldn't miss it."],
    ],
    talk: [
      [[0, "Winning, are we?"], [1, "Define winning."]],
      [[1, "You're pressing it wrong."], [0, "It's a button, Clive."]],
      [[0, "I could do this with my eyes shut."], [1, "Please do. And your mouth."]],
      [[1, "That's the third time you've sighed."], [0, "I'm counting yours. We're level."]],
      [[0, "Nice jumper. Did you lose a bet?"], [1, "Yes. To you. In nineteen ninety-eight."]],
      [[1, "One of us should go home."], [0, "After you."], [1, "No, no. After you."]],
    ],
    mind: [
      [0, "[coldly] This is a private feud."],
      [1, "[sharply] Quite. Get your own."],
    ],
    resume: [
      [1, "[low] Where were we? Ah, yes. You were being wrong."],
    ] },
];
/** A couple's lines in the order they are kept: the opening (a pause is the line before it's), the exchanges, the minding, the picking up. */
export function coupleLines(couple) {
  const lines = [];
  for (const item of couple.opening) {
    if (item[0] === null) { const last = lines[lines.length - 1]; last.pause += item[1]; last.beat = item[2] || 0; }
    else lines.push({ who: item[0], text: item[1], pause: 0, beat: 0 });
  }
  for (const turns of [...couple.talk, couple.mind, couple.resume]) for (const turn of turns) lines.push({ who: turn[0], text: turn[1], pause: 0, beat: 0 });
  return lines;
}

// A blackjack table that plays itself (Code/SyntyBlackjack.gs; Palm Island's Camille dealing to Ray, who cannot leave
// it alone, and Howard, who cannot believe him): [kind, who (0 the dealer, 1 the one who dares, 2 the one who does
// not), the lines, said in turn]. The game says which kind when.
export const TABLE = {
  people: [{ name: 'Camille', voice: 'alice' }, { name: 'Ray', voice: 'liam' }, { name: 'Howard', voice: 'bill' }],
  kinds: [
    ['deal', 0, ["Place your bets, gentlemen.", "Cards coming out.", "New hand."]],
    ['bust', 0, ["Bust.", "Too many. Bust."]],
    ['dealerBust', 0, ["Dealer busts."]],
    ['dealerStands', 0, ["Dealer stands."]],
    ['hit', 1, ["Hit me!", "[excited] Again! Hit me!", "Hit me. Don't look at me like that. Hit me!", "[hyped] One more. I can feel it!", "Hit. Me.", "[laughing] Come on, come on, hit me!"]],
    ['sit', 1, ["[reluctantly] Fine. I'll sit. For now."]],
    ['twentyOne', 1, ["[whooping] Twenty-one, baby!"]],
    ['rayBust', 1, ["[groaning] Ahh! That was supposed to be a three!", "[laughs] Worth it. Deal me in.", "No! ... Okay. Okay. Again."]],
    ['rayWin', 1, ["[whooping] Ha ha! That's how you do it, Howard!", "See? You gotta believe!", "[gleeful] Every time. Every. Time."]],
    ['rayLose', 1, ["Robbed. I was robbed.", "Eh. Next one's mine."]],
    ['card', 2, ["Card, please.", "One card. Just the one."]],
    ['stand', 2, ["I'll stay.", "No, no. I'm fine with these.", "Stand. Thank you."]],
    ['awe17', 2, ["[aghast] You have seventeen, Ray!"]],
    ['awe18', 2, ["[whispering] He's hitting on eighteen."]],
    ['awe19', 2, ["Ray. Ray. That is a nineteen."]],
    ['awe', 2, ["[incredulous] Again?", "[nervous] That's plenty, Ray. That is plenty!", "[pained] I can't watch."]],
    ['told', 2, ["[dryly] Shocking.", "I did try to tell you."]],
    ['stunned', 2, ["[stunned] How? How does that keep working?", "[muttering] Unbelievable."]],
    ['howardWin', 2, ["[pleased] Slow and steady."]],
    ['howardLose', 2, ["[sighs] And I played that correctly."]],
    // with the walker on the chair between them: what the dealer says to a guest, and what the two make of how the
    // guest plays (Ray of anybody who takes a card on fifteen or more, or stays low; Howard of the same, the other way)
    ['guestSits', 0, ["Good evening. You're in the next hand, if you like.", "Welcome to the table."]],
    ['guestBet', 0, ["Your bet?", "Chips on the felt, please.", "Are you in this one?"]],
    ['guestTurn', 0, ["And for you?", "Your play.", "Card, or stay?"]],
    ['guestDouble', 0, ["Doubling down. One card."]],
    ['guestBust', 0, ["Too many. Sorry.", "Bust. The house takes it."]],
    ['guestBlackjack', 0, ["Blackjack. Well played.", "Blackjack. That pays three to two."]],
    ['guestWins', 0, ["You win. Paying out.", "The house pays you.", "That's yours."]],
    ['guestLoses', 0, ["House wins.", "Not this time."]],
    ['guestPush', 0, ["Push. Your bet stays yours."]],
    ['guestLeaves', 0, ["Thank you for playing.", "Good night."]],
    ['rayGuestHit', 1, ["[delighted] Now that is a player!", "Yes! Hit it! Somebody at this table gets it!"]],
    ['rayGuestStand', 1, ["You're staying on that? Howard, you've made a friend."]],
    ['rayGuestWin', 1, ["[whooping] Nice! The new one's buying!"]],
    ['howardGuestHit', 2, ["[alarmed] Not you as well.", "[whispering] There are two of them now."]],
    ['howardGuestStand', 2, ["[approving] Sensible. Very sensible."]],
    ['howardGuestBust', 2, ["[sighs] It's catching."]],
  ],
};

// The upstairs kitchen is a file of its own (tools/kitchen-shift.mjs); its lines are the last of the story's: the
// script's (the night's story, then the routines), what the kitchen says to itself and the chef to his cooks, the asides.
import { CREW, GUESTS, EVERYBODY, SCRIPT, SMALL, REMARKS, patters, TABLES } from './kitchen-shift.mjs';
export { CREW, EVERYBODY };
// The private poker game upstairs is a file of its own too (tools/poker-night.mjs): its lines are the very last.
import { PLAYERS as POKER, NIGHT, talkLines } from './poker-night.mjs';
export { POKER };

export const OWN_KINDS = [['panic', 3], ['aimed', 2], ['after', 2], ['hurt', 3], ['plead', 2]];
export const OWN_COUNT = 12, PAIR_COUNT = 10;

/** Every story line in order: the talk's turns, each person's own lines, each person's lines about their other, the host's (who -1), the small talk (the guest's turns who -2), the guard's (who -3), the visit's (won, then lost, then the report, then the exchanges side by side; the one playing who -4), the couples' (each its opening, its exchanges, the minding, the picking up; couple k's two are who -5 - 2k and -6 - 2k). */
export function storyLines() {
  const lines = [];
  for (const turn of CALM) if (turn) lines.push({ who: turn[0], text: turn[1] });
  CAST.forEach((_, c) => { for (const [kind, n] of OWN_KINDS) for (let v = 0; v < n; v++) lines.push({ who: c, text: OWN[c][kind][v] }); });
  CAST.forEach((_, c) => { for (let k = 0; k < PAIR_COUNT; k++) lines.push({ who: c, text: PAIR[c][k] }); });
  for (const [kind, n] of HOST_KINDS) for (let v = 0; v < n; v++) lines.push({ who: -1, text: HOST[kind][v] });
  for (const turn of CHAT) if (turn) lines.push({ who: turn[0] === 0 ? -2 : -1, text: turn[1] });
  for (const [kind, n] of GUARD_KINDS) for (let v = 0; v < n; v++) lines.push({ who: -3, text: GUARD[kind][v] });
  if (VISIT.won.length !== VISIT.lost.length || VISIT.won.some((t, k) => t[0] !== VISIT.lost[k][0])) throw new Error('VISIT: won and lost are not turn for turn');
  for (const turns of [VISIT.won, VISIT.lost, VISIT.report, ...VISIT.banter]) for (const turn of turns) lines.push({ who: turn[0] === 0 ? -2 : -4, text: turn[1] });
  COUPLES.forEach((couple, k) => { for (const line of coupleLines(couple)) lines.push({ who: -5 - 2 * k - line.who, text: line.text }); });
  for (const [, who, said] of TABLE.kinds) for (const text of said) lines.push({ who: -100 - who, text });
  const crew = key => { const who = EVERYBODY.findIndex(c => c.key === key); if (who < 0) throw new Error('kitchen-shift: nobody called ' + key); return who; };
  for (const beat of SCRIPT.flat()) if (beat[0] === 'say' || beat[0] === 'call') lines.push({ who: -200 - crew(beat[1]), text: beat[2] });
  for (const talk of [...SMALL, ...Object.values(REMARKS).flat()]) for (const [who, text] of talk) lines.push({ who: -200 - crew(who), text });
  for (const [who, , said] of patters()) for (const text of said) lines.push({ who: -200 - crew(who), text });
  for (const table of [...new Set(GUESTS.map(g => g.table))]) for (const [at, , talk] of TABLES) if (at === table) for (const [who, text] of talk) lines.push({ who: -200 - crew(who), text });
  for (const beat of NIGHT) if (beat[0] === 'say') { const who = POKER.findIndex(p => p.key === beat[1]); if (who < 0) throw new Error('poker-night: nobody called ' + beat[1]); lines.push({ who: -300 - who, text: beat[2] }); }
  for (const line of talkLines()) lines.push({ who: -300 - POKER.findIndex(p => p.key === line.who), text: line.text });
  for (const [kind, n] of ROAMER_KINDS) for (let v = 0; v < n; v++) lines.push({ who: -400, text: ROAMER[kind][v] });
  return lines;
}
