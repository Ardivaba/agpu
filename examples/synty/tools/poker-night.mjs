// poker-night.mjs — the weekly game in the poker salon upstairs: who plays in it and everything they do and say
// (Code/SyntyPoker.gs plays it, from the tables tools/make-voices.mjs makes of this: Code/SyntyPokerNight.gs). One
// night, from the first shuffle to the last hand, and then again.
//
// The game: a dollar-ante hold'em that has met at the salon's first table every week for thirty years. Four places
// and the house's dealer; one place is empty tonight, and is dealt in all the same.
//   mort      a retired dentist. He plays every hand, tells every story twice, and has not beaten Marisol since
//             March of ninety-eight. He hums when he bluffs. Tonight is his last game: he is moving to the mainland.
//   marisol   thirty years a pit boss downstairs. She has watched ten thousand men lie with their hands, keeps a
//             ledger of what Mort owes the universe, and would sooner fold kings than say anything kind.
//   declan    forty years master of the ferry. He folds. He has folded every hand for longer than anybody can prove.
//   vance     the empty chair: the man from upstairs, who owns the place, said ten minutes, and is in the restaurant
//             watching the kitchen (tools/kitchen-shift.mjs: table three).
//   felix     the house's dealer, eleven years at this table, six of them trained by Marisol. He says what a dealer
//             says (the antes, whose action it is, what is bet, who has folded, what wins), rules when a rule is
//             wanted, calls them Doctor, ma'am and Captain, and has no opinion of anything. Once, tonight, he has.
//
// The night has an arc: Mort wants one real pot off Marisol before the Thursday boat; the other two decide to give
// him one, with the dealer's help; and the only time in thirty years that he should call, he plays it properly.
//
// A beat is one of:
//   ['hand', { vance: [card, card], mort: [..], marisol: [..], declan: [..] }, [five cards of the board]]
//                               the cards gathered and shuffled, then two dealt to every place by the dealer
//                               (a card: rank A 2..9 T J Q K and suit s h c d, 'Kd')
//   ['ante']                    a dollar from each of the three
//   ['say', who, text]          said, and the game waits until it has been
//   ['wait', seconds]
//   ['peek', who]               a look at their own two cards
//   ['bet', who, dollars]       chips pushed out (a bet, a call, a raise: the words say which)
//   ['all', who]                all they have
//   ['check', who]              a knock on the felt
//   ['fold', who]               their cards to the muck
//   ['flop'] ['turn'] ['river'] what is bet goes to the middle, and the dealer turns the board's next cards
//   ['show', who]               their two cards face up (the empty place's, by the dealer)
//   ['win', who]                the pot to them
//   ['do', who, act]            a gesture (tools/sidekick-clips.mjs's ACTS)
export const PLAYERS = [
  { key: 'mort', name: 'Mort', voice: 'mrp', body: 'poker_01', woman: false },
  { key: 'marisol', name: 'Marisol', voice: 'isabela', body: 'poker_02', woman: true },
  { key: 'declan', name: 'Declan', voice: 'gideon', body: 'poker_03', woman: false },
  { key: 'felix', name: 'Felix', voice: 'daniel', body: 'poker_04', woman: false, house: true },
];
/** The places round the table, the way the cards go (from the dealer's left), and last the dealer's own. */
export const CHAIRS = ['vance', 'mort', 'marisol', 'declan', 'felix'];
export const STAKE = 100;

// ---- the table played for real. When somebody takes the empty chair (Vance's: he is always dealt in, and tonight
// somebody is there to pick the cards up), the night stops where it is and the table plays limit hold'em with them,
// with real cards (Code/SyntyPoker.gs), until they get up; then the night goes on from the hand it was at. What is
// said then is said for what happens, not for a story: TALK_KINDS names what there is to say, TALK who says it and
// how (some ways of saying each; one is taken in turn). The guest says nothing: the dealer says what they did.
export const TALK_KINDS = ['check', 'call', 'raise', 'fold', 'win', 'lose', 'sits', 'leaves', 'guestWins',
  'welcome', 'antes', 'action', 'flop', 'turn', 'river', 'showdown',
  'highCard', 'pair', 'twoPair', 'trips', 'straight', 'flush', 'fullHouse', 'quads', 'straightFlush',
  'toGuest', 'toMort', 'toMarisol', 'toDeclan', 'noCallers', 'goodbye', 'split',
  'guestChecks', 'guestCalls', 'guestRaises', 'guestFolds', 'guestBroke'];
export const TALK = {
  mort: {
    check: ["Check. I'm thinking.", "I'll check. For now.", "Check. Don't read anything into it."],
    call: ["I call. I always call.", "Call. Somebody has to keep you honest.", "I'll see that. I see everything."],
    raise: ["Raise! Ha. Did you see that coming?", "I raise. I have a feeling.", "Up it goes. Doctor's orders."],
    fold: ["Fold. Even I have limits.", "No. Not with these. Fold.", "I fold. Write it down, Marisol, it's rare."],
    win: ["Ha! Thirty years, and it still feels good.", "Mine! Did you see that? Mine.", "I told you I had a feeling."],
    lose: ["Every time. Every single time.", "I had it. I had it until I didn't.", "That's the hand in ninety-four all over again."],
    sits: ["Fresh blood! Sit, sit. Do you know the game? It doesn't matter, neither do I.", "Somebody in Vance's chair. About time somebody was."],
    leaves: ["Going already? You were just getting unlucky.", "Come back Thursday. No, wait, not Thursday."],
    guestWins: ["Beginner's luck. I've had it for thirty years.", "Well played. I'd have done the same, only worse."],
  },
  marisol: {
    check: ["Check.", "I check. Go on.", "Check. Surprise me."],
    call: ["Call.", "I'll pay to see it.", "Call. You're not that good a liar."],
    raise: ["Raise.", "I raise. Think about it carefully.", "Make it more. You wanted to play."],
    fold: ["Fold.", "Not this one. Fold.", "I'm out. Don't look so pleased."],
    win: ["As usual.", "Thank you. It goes in the ledger.", "That's how it's done."],
    lose: ["Enjoy it. It won't happen twice.", "Hm. Noted.", "Fine. Take it."],
    sits: ["That's Vance's chair. Play better than he does. It isn't hard.", "Sit. Hands where I can see them."],
    leaves: ["Leaving while you can count it. Sensible.", "Go on, then. The chair will keep."],
    guestWins: ["Not bad. I've watched ten thousand worse.", "You play like somebody who's been taught. Good."],
  },
  declan: {
    check: ["Check.", "I'll check.", "Aye. Check."],
    call: ["Call.", "Go on, then. Call.", "I'll see it."],
    raise: ["Raise.", "I'll raise. Don't faint, Mort.", "Up."],
    fold: ["Fold.", "Fold. As ever.", "No. Fold."],
    win: ["Well. That's a first this year.", "I'll take it. Quietly.", "Even a ferry comes in sometimes."],
    lose: ["Should have folded.", "That's why I fold.", "Aye. There it goes."],
    sits: ["Evening. Mind the dentist, he talks.", "Welcome aboard."],
    leaves: ["Fair winds.", "Safe home."],
    guestWins: ["Well sailed.", "Good hand, that."],
  },
  felix: {
    welcome: ["Good evening. Mr. Vance's chair is open, and he won't mind. Limit hold'em: a five dollar ante, ten to bet, twenty after the turn.", "Welcome back to the table. Same game: five to ante, ten and twenty."],
    antes: ["Antes, please.", "Antes in, please.", "Five dollars each, please."],
    action: ["Your action.", "It's on you.", "The action is with you."],
    flop: ["The flop.", "Flop.", "Three to the board."],
    turn: ["The turn.", "Turn card.", "Fourth street."],
    river: ["The river.", "River card.", "Last card."],
    showdown: ["Showdown. Cards up, please.", "Let's see them, please."],
    highCard: ["High card."], pair: ["A pair."], twoPair: ["Two pair."], trips: ["Three of a kind."], straight: ["A straight."],
    flush: ["A flush."], fullHouse: ["Full house."], quads: ["Four of a kind."], straightFlush: ["Straight flush. You don't see many of those."],
    toGuest: ["The pot is yours.", "That one comes to you.", "Yours. Nicely played."],
    toMort: ["The doctor takes it.", "Pot to the doctor."],
    toMarisol: ["Ma'am takes it.", "Pot to you, ma'am."],
    toDeclan: ["The captain takes it.", "Pot to the captain."],
    noCallers: ["No callers.", "Everybody's out."],
    goodbye: ["Thank you for playing. Good evening.", "Good night. The chair's yours whenever you like."],
    split: ["Split pot.", "They chop it."],
    guestChecks: ["Check.", "Checks."],
    guestCalls: ["Call.", "Calls."],
    guestRaises: ["Raise.", "Raises."],
    guestFolds: ["Fold.", "Folds."],
    guestBroke: ["You're short, I'm afraid. Chips at the cage, or dollars on the rail.", "Not enough behind for the ante. I'll deal you out."],
  },
};
/** Every line of TALK, in TALK_KINDS' order chair by chair (the tables' order): { who, kind, text }. */
export function talkLines() {
  const lines = [];
  CHAIRS.forEach(key => { if (TALK[key]) TALK_KINDS.forEach(kind => (TALK[key][kind] || []).forEach(text => lines.push({ who: key, kind, text }))); });
  return lines;
}

const say = (who, text) => ['say', who, text], wait = seconds => ['wait', seconds], bet = (who, dollars) => ['bet', who, dollars];
const hand = (holes, board) => ['hand', holes, board];

export const NIGHT = [
  // ---------------- before the first hand: where is Vance
  wait(2),
  say('mort', "Where's Vance? He said ten minutes."),
  say('marisol', "He said ten minutes an hour ago. He went along to the restaurant for the fish."),
  say('declan', "He'll be watching that kitchen again."),
  say('mort', "Thirty years he's owned this place. Now he sits at table three as if it were the theatre."),
  say('marisol', "Deal him in, Felix. He'll come."),
  say('felix', "Mr. Vance is always dealt in, ma'am. Standing order."),
  say('mort', "The man wins more when he isn't here."),

  // ---------------- the first hand: Mort's lucky hand
  say('felix', "Antes, please."),
  say('mort', "Ante up. A dollar. Declan: a dollar. It's the round one, with the lady on it."),
  ['ante'],
  hand({ mort: ['9c', '4d'], marisol: ['Ks', 'Qs'], declan: ['3h', 'Jc'], vance: ['6s', 'Td'] }, ['Kd', '9h', '5c', '2s', '8d']),
  say('declan', "Fold."),
  ['fold', 'declan'],
  say('felix', "Captain folds."),
  say('mort', "You haven't looked at them."),
  say('declan', "I looked last week."),
  ['peek', 'mort'],
  say('mort', "[delighted] Oh, hello. Nine, four. My lucky hand."),
  say('felix', "Doctor. Please don't announce your hand."),
  ['peek', 'marisol'],
  say('marisol', "You have eleven lucky hands, Mort. I've counted. Not one of them is lucky."),
  say('mort', "Two dollars."),
  bet('mort', 2),
  say('marisol', "Make it six."),
  bet('marisol', 6),
  say('felix', "Raise. Four more to the Doctor."),
  say('mort', "Call. I've got a feeling."),
  bet('mort', 4),
  say('marisol', "You have had a feeling since nineteen ninety-four."),
  say('felix', "Pot's right."),
  ['flop'],
  say('mort', "[under his breath] There's a nine. ... I didn't say that."),
  say('marisol', "Eight."),
  bet('marisol', 8),
  say('mort', "You're trying to push me off my nine."),
  say('marisol', "I'm trying to take your money. It only feels the same."),
  say('mort', "Call."),
  bet('mort', 8),
  ['turn'],
  say('marisol', "Check."),
  ['check', 'marisol'],
  say('mort', "Check. You see? Friendly."),
  ['check', 'mort'],
  say('felix', "Check, check."),
  ['river'],
  say('marisol', "Ten."),
  bet('marisol', 10),
  say('mort', "[a long breath] She's got the king. She has always got the king. ... Call."),
  bet('mort', 10),
  say('felix', "Showdown."),
  ['show', 'marisol'],
  say('marisol', "King, queen."),
  ['show', 'mort'],
  say('mort', "Nine, four. ... I had outs."),
  say('felix', "Pair of kings. Ma'am takes it."),
  say('marisol', "You had hope, Mort. It isn't the same thing as outs."),
  ['win', 'marisol'],
  say('declan', "[dry] Nice hand."),
  say('mort', "Don't you 'nice hand' me. You folded."),

  // ---------------- the second hand: the story, the tune, the ledger
  say('mort', "Did I ever tell you about the hand in ninety-four? At the old Seabreeze?"),
  say('marisol', "Yes."),
  say('declan', "Twice tonight."),
  say('mort', "So I flop a set of..."),
  say('marisol', "[sliding a chip over] Here. A dollar. That's the going rate for not hearing it."),
  ['do', 'mort', 'shrug'],
  say('mort', "[taking it] ... I'll tell it later."),
  say('felix', "Antes, please."),
  ['ante'],
  hand({ mort: ['Ac', '7d'], marisol: ['Jh', 'Th'], declan: ['4c', '8s'], vance: ['2d', '9s'] }, ['Qh', 'Js', '3d', '6c', '2h']),
  say('declan', "Fold."),
  ['fold', 'declan'],
  say('felix', "Captain folds."),
  say('mort', "He does it to annoy me."),
  say('declan', "That's a bonus."),
  ['peek', 'mort'],
  say('mort', "Three dollars."),
  bet('mort', 3),
  ['peek', 'marisol'],
  say('marisol', "Call."),
  bet('marisol', 3),
  ['flop'],
  say('mort', "Five more."),
  bet('mort', 5),
  say('marisol', "Call."),
  bet('marisol', 5),
  say('felix', "Pot's right."),
  ['turn'],
  say('mort', "Check."),
  ['check', 'mort'],
  say('marisol', "Check."),
  ['check', 'marisol'],
  ['river'],
  say('mort', "[humming a few bars] ... Twelve dollars."),
  bet('mort', 12),
  say('felix', "Twelve to you, ma'am."),
  say('marisol', "You're humming."),
  say('mort', "I am not humming."),
  say('marisol', "Thirty years in the pit, Mort. I have watched ten thousand men lie with their hands. You are the only one who does it with show tunes."),
  say('declan', "Same tune as last week."),
  say('felix', "One player to a hand, Captain."),
  say('declan', "I'm not playing. I'm reviewing."),
  say('marisol', "Call."),
  bet('marisol', 12),
  say('felix', "Showdown."),
  ['show', 'mort'],
  say('mort', "[deflated] ... Ace high."),
  ['show', 'marisol'],
  say('marisol', "Jacks."),
  say('felix', "Pair of jacks. Ma'am takes it."),
  ['win', 'marisol'],
  say('marisol', "[writing it down] Eleven thousand, three hundred and fifty-two."),
  say('mort', "You keep a ledger?"),
  say('marisol', "Since the first night. Seven dollars a week, give or take, for thirty years. It adds up. It is the only pension I trust."),

  // ---------------- the third hand: the empty chair, and what Declan folds
  say('mort', "Felix. Be honest with me. Do you deal that chair better cards than you deal me?"),
  say('felix', "The cards have no opinion of you, Doctor."),
  say('mort', "They've a funny way of showing it."),
  say('felix', "Antes, please."),
  ['ante'],
  hand({ mort: ['Jd', '3s'], marisol: ['8c', '4s'], declan: ['As', 'Ah'], vance: ['Kc', 'Kh'] }, ['7c', 'Td', '2c', '5h', '9d']),
  say('declan', "Fold."),
  say('mort', "One time. Just one time, look at them. ... Then turn them over for me. Go on."),
  ['show', 'declan'],
  say('mort', "[stunned] ... Aces. He has folded aces."),
  say('declan', "Did I."),
  say('mort', "Pocket aces! Declan!"),
  say('declan', "They'd only have frightened everybody."),
  ['fold', 'declan'],
  say('felix', "[after a moment] ... Captain folds."),
  ['do', 'marisol', 'sit_laugh'],
  say('marisol', "[laughing] Forty years on that ferry. The man has never once been in a hurry."),
  ['peek', 'marisol'],
  say('marisol', "No. I have nothing. And for once so have you, so take it."),
  ['fold', 'marisol'],
  say('felix', "Three dollars to the Doctor."),
  ['win', 'mort'],
  say('mort', "[triumphant] Ship it! Three dollars!"),
  say('marisol', "He has won the antes. Somebody telephone the newspaper."),
  say('mort', "A win is a win. Now, Felix: what did Vance throw away?"),
  say('felix', "It isn't customary to show a dead hand, Doctor."),
  say('mort', "Humour me. It's a friendly game."),
  ['show', 'vance'],
  say('felix', "... Kings."),
  say('mort', "... Kings. The empty chair had kings."),
  say('marisol', "I would have folded to the chair as well."),
  say('mort', "Aces. Kings. And I take it down with a jack and a three. God is in this room, and he is laughing at somebody."),

  // ---------------- the fourth hand: the Thursday boat
  say('mort', "I ought to tell you both. This is my last one."),
  say('marisol', "Your last hand? It's nine o'clock."),
  say('mort', "My last game. Ellie has the spare room ready. On the mainland. She says a man of my age shouldn't live over a bait shop."),
  wait(2.2),
  say('declan', "When?"),
  say('mort', "The Thursday boat."),
  wait(1.2),
  say('marisol', "[briskly] ... Well. Who am I going to take seven dollars a week from?"),
  say('mort', "You'll manage. You've the ledger to keep you warm."),
  say('declan', "[quietly] Thirty years."),
  say('mort', "Thirty-one in March."),
  say('marisol', "Deal the cards, Felix. Before he says something sincere."),
  say('felix', "Antes, please."),
  ['ante'],
  hand({ mort: ['Kh', '6h'], marisol: ['5c', '5d'], declan: ['9c', '2s'], vance: ['Qc', '4h'] }, ['6s', 'Jd', '8h', '3c', 'Ts']),
  say('felix', "Captain folds."),
  say('declan', "Fold."),
  ['fold', 'declan'],
  say('mort', "You said it before he did!"),
  say('felix', "Eleven years I've dealt this game, Doctor."),
  ['peek', 'marisol'],
  wait(1.4),
  say('marisol', "... Fold."),
  ['fold', 'marisol'],
  say('mort', "You never fold before the flop."),
  say('marisol', "I'm tired."),
  say('felix', "Three dollars to the Doctor."),
  ['win', 'mort'],
  say('mort', "Twice running! I'm on a heater!"),
  say('declan', "Two antes. He's on a pilot light."),
  say('mort', "[narrowing his eyes] ... Are you two letting me win?"),
  say('marisol', "Mort. In thirty years, have I ever once let you do anything?"),

  // ---------------- the fifth hand: nine hearts with his name on them
  say('mort', "Declan. They have a word for a man who folds every hand, you know."),
  say('declan', "Solvent."),
  say('felix', "Antes, please."),
  ['ante'],
  hand({ mort: ['Ah', '5h'], marisol: ['Kc', 'Tc'], declan: ['6h', 'Qd'], vance: ['7s', '7d'] }, ['Kh', '9h', '2c', 'Js', '3d']),
  say('declan', "Fold."),
  ['fold', 'declan'],
  say('felix', "Captain folds."),
  ['peek', 'mort'],
  say('mort', "Suited. They are suited, Marisol."),
  ['peek', 'marisol'],
  say('marisol', "Everything you have ever lost with was suited. Three."),
  bet('marisol', 3),
  say('mort', "I call. ... And I raise two."),
  say('felix', "String bet, Doctor. It's a call."),
  say('mort', "In a friendly game?"),
  say('marisol', "There is no such thing. There are games, and there are friends, and a sensible woman seats them at different tables."),
  bet('mort', 3),
  ['flop'],
  say('mort', "[very casually] Two hearts. On the board. I'm only observing."),
  say('marisol', "Six."),
  bet('marisol', 6),
  say('mort', "Call."),
  bet('mort', 6),
  say('felix', "Please don't splash the pot, Doctor."),
  say('mort', "It's festive."),
  ['turn'],
  say('marisol', "Eight."),
  bet('marisol', 8),
  say('mort', "Nine outs. Nine hearts left in that deck with my name on them."),
  say('declan', "Eight. I folded one."),
  say('felix', "Captain. We don't discuss folded cards."),
  say('mort', "You folded a heart? You don't even look!"),
  say('declan', "I looked at that one."),
  say('mort', "Call. One time, Felix. One time."),
  bet('mort', 8),
  say('felix', "I only turn them, Doctor."),
  ['river'],
  say('mort', "[staring at it] ... That is a diamond."),
  say('marisol', "It so often is. Check."),
  ['check', 'marisol'],
  say('mort', "Check. ... Ace high."),
  ['show', 'mort'],
  ['show', 'marisol'],
  say('marisol', "Kings."),
  say('felix', "Pair of kings. Ma'am takes it."),
  ['win', 'marisol'],
  say('mort', "[sighs] That's poker."),
  say('marisol', "No, Mort. That's you. Poker is what the rest of us are playing."),
  say('mort', "One real pot. That is all I want before the Thursday boat. One. Off you. Written in that book in your handwriting."),
  say('marisol', "March of ninety-eight. You had a straight. I remember, because I checked the deck afterwards."),
  ['do', 'mort', 'facepalm'],
  say('declan', "[low, to Marisol] Next hand."),
  say('marisol', "[low] I know."),
  say('mort', "What are you two whispering?"),
  say('declan', "Tide times."),

  // ---------------- the last hand
  say('marisol', "Felix. Deal us a good one."),
  wait(1.2),
  say('felix', "[carefully] ... Antes, please."),
  ['ante'],
  hand({ mort: ['Ac', 'Ad'], marisol: ['Qd', '9s'], declan: ['7h', '2c'], vance: ['5s', '5d'] }, ['Kd', '8c', '4h', 'Jh', '3s']),
  ['peek', 'mort'],
  wait(2.4),
  say('marisol', "He's gone quiet."),
  say('declan', "He has it."),
  say('marisol', "It's the first time he has stopped talking since the nineties."),
  say('mort', "[tightly] ... Four dollars."),
  bet('mort', 4),
  say('marisol', "Fold."),
  ['fold', 'marisol'],
  ['peek', 'declan'],
  wait(1.6),
  say('felix', "Captain folds."),
  say('declan', "Raise."),
  say('felix', "[thrown] ... I beg your pardon, Captain?"),
  say('mort', "... What?"),
  say('declan', "All of it."),
  ['all', 'declan'],
  say('felix', "[recovering] All in. Ninety more to the Doctor."),
  say('mort', "You... you have not played a hand since the ferry still took cars!"),
  say('declan', "It's a good one."),
  say('mort', "[in agony] Every week. Thirty years. 'Mort, learn to fold. Mort, when the rock bets, you run.' ... He has aces. No. I have aces. What beats aces before the flop? Nothing beats aces before the flop!"),
  say('felix', "Doctor. Your hand."),
  say('marisol', "So call."),
  say('mort', "That is exactly what you want me to think."),
  say('marisol', "[through her teeth] Mort. Call."),
  wait(1.5),
  say('mort', "No. ... No. Tonight I play it properly. For once in my life."),
  ['show', 'mort'],
  say('mort', "Pocket aces. And I lay them down. Look at that. Look at the discipline."),
  ['fold', 'mort'],
  say('felix', "[faintly] ... Doctor folds. Aces."),
  wait(2),
  ['show', 'declan'],
  say('declan', "... Seven, two."),
  say('mort', "... Seven, two?"),
  say('declan', "Off suit."),
  say('marisol', "[exploding] Thirty years! Thirty years he calls everything! The one night we try to lose to him, he learns poker!"),
  say('mort', "You were trying to lose? ... By going all in?"),
  say('declan', "You always call."),
  say('marisol', "Do you know what it took to get Felix to deal a man aces off the bottom of the deck? Six years I trained him never to. I had to ask twice."),
  say('felix', "[evenly] I have no recollection of that hand, ma'am."),
  ['do', 'mort', 'sit_laugh'],
  say('mort', "[laughing, and not only laughing] You cheated. To give me... You are the worst card players I have ever met. All three of you."),
  say('felix', "Thank you, Doctor."),
  ['win', 'declan'],
  say('declan', "Seven, two. We'll not speak of it."),
  wait(1.5),
  say('mort', "... Deal again."),
  say('marisol', "You have a boat on Thursday."),
  say('mort', "Ellie has a spare room. She has not got a card table. I am not leaving this island down a pot to a seven-two."),
  say('declan', "Same time next week, then."),
  say('mort', "Same time next week. And somebody tell Vance he's up sixty dollars."),
  say('marisol', "[writing] Eleven thousand, three hundred and sixty-one. ... Welcome back, Mort."),
  wait(1.5),
  say('mort', "Did I ever tell you about the hand in ninety-four?"),
  say('declan', "Go on, then."),
  say('mort', "[delighted] ... Really?"),
  say('marisol', "No."),
  say('felix', "Antes, please."),
  wait(25),
];

// ---- cards and what a hand is worth (so that whoever the night says wins a showdown does)
const RANKS = 'A23456789TJQK', SUITS = 'shcd';
/** A card's number (suit * 13 + rank, the ace first: tools/make-cards.mjs's order). */
export const card = text => {
  const rank = RANKS.indexOf(text[0]), suit = SUITS.indexOf(text[1]);
  if (text.length !== 2 || rank < 0 || suit < 0) throw new Error('poker-night: no card ' + text);
  return suit * 13 + rank;
};
/** What the best five of some cards are worth, as numbers that compare (more is better). */
export function worth(cards) {
  let best = [0];
  const high = c => (c % 13 + 12) % 13 + 2, pick = (from, n) => n === 0 ? [[]] : from.length < n ? [] : [...pick(from.slice(1), n - 1).map(r => [from[0], ...r]), ...pick(from.slice(1), n)];
  for (const five of pick(cards, 5)) {
    const ranks = five.map(high).sort((a, b) => b - a), flush = five.every(c => Math.floor(c / 13) === Math.floor(five[0] / 13));
    const wheel = ranks.join() === '14,5,4,3,2', straight = wheel || ranks.every((r, k) => k === 0 || ranks[k - 1] - r === 1);
    const count = new Map(); for (const r of ranks) count.set(r, (count.get(r) || 0) + 1);
    const groups = [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0]), shape = groups.map(g => g[1]).join('');
    const kind = straight && flush ? 8 : shape === '41' ? 7 : shape === '32' ? 6 : flush ? 5 : straight ? 4 : shape === '311' ? 3 : shape === '221' ? 2 : shape === '2111' ? 1 : 0;
    const value = [kind, ...(straight ? [wheel ? 5 : ranks[0]] : groups.map(g => g[0]))];
    for (let k = 0; k < value.length; k++) { if (value[k] > (best[k] ?? -1)) { best = value; break; } if (value[k] < (best[k] ?? -1)) break; }
  }
  return best;
}
