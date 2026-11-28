using static Sandbox.Gpu.Glsl;

/// <summary>
/// Somebody at their post who speaks to the walker: a figure placed by hand (RagdollFigure with Person = this Person,
/// no ragdoll), their lines the host's of tools/voice-story.mjs (SyntyLines.Host*).
///   The walker comes near: a welcome, once. While they stay near: an offer of help now and then.
///   A weapon pointed at them: the hands go up and they plead, again while it stays on them; lowered, a word of relief.
///   A shot anywhere near: a scream for security and down behind the counter, until it has been quiet a while.
///   The bell on the counter (Bell): a click on it rings it, and they answer, less patiently each time.
///   The bell or the computer (Screen) carried off (picked up and taken away, not knocked over): they ask for it back, then tell, then warn, until it is put back.
/// They do not chatter: every line makes the next wait longer (Talked, which fades over half a minute); only the first
/// word at a gun, a shot or a theft cuts in.
/// Stance, Gesture and GestureTime are what RagdollSkin shows them doing, HandsUp that their hands are in the air, Lips and Mood what RagdollFigure shapes the
/// face by, and the subtitle is SyntyHud's when the people of SyntyVoices are not speaking.
/// </summary>
[Title( "Synty host" ), Category( "Synty" ), Icon( "support_agent" ), Order( 28 )]
public sealed class SyntyHost : GpuComponent
{
	[Property] public int Person { get; set; } = 0;
	/// <summary>Where their head is (chart metres), and the voice slot they speak in.</summary>
	[Property] public Vector3 Spot { get; set; }
	[Property] public int Slot { get; set; } = 46;
	[Property] public DataTexture MouthTrack { get; set; } = "ragdoll/voice-mouth.bin";
	/// <summary>How near the walker is welcomed and helped (metres), how wide of the head a weapon still points at them
	/// (degrees), how far a shot is heard, and the seconds of quiet before they get up again.</summary>
	[Property] public float Near { get; set; } = 5.5f;
	[Property] public float AimWide { get; set; } = 7f;
	[Property] public float Hears { get; set; } = 40f;
	[Property] public float Quiet { get; set; } = 10f;
	/// <summary>The stance at rest (SyntyActs; -1: the figure's own, a seat for one).</summary>
	[Property] public int Rest { get; set; } = -1;
	/// <summary>The things on their counter that are theirs to mind, and how far one may stray (metres).</summary>
	[Property] public GameObject Bell { get; set; }
	[Property] public GameObject Screen { get; set; }
	[Property] public float Strays { get; set; } = 0.6f;

	[Local] public int Stance = -1;
	[Local] public int Gesture = -1;
	[Local] public int HandsUp;
	/// <summary>The gesture is the whole body's (a seated clip on a seat), not the arms' and the head's alone.</summary>
	[Local] public int GestureWhole;
	[Local] public int Laughed;
	[Local] public int SeenChat;
	[Local] public float Talked;
	[Local] public int WasTrading;
	[Local] public int SeenTrade;
	[Local] public int Traded;
	[Local] public int Shops;
	[Local] public int Sales;
	[Local] public int Sold;
	[Local] public int Cashed;
	[Local] public int Wasted;
	[Local] public int Again;
	[Local] public int BigSaid;
	/// <summary>The ladder's foot reached (1): the inventory puts something on the house in the backpack.</summary>
	[Local] public int Egg;
	[Local] public int UsedSaid;
	[Local] public int UsedLast = -1;
	[Local] public int UsedBefore = -1;
	[Local] public uint Rng;
	[Local] public float GestureTime;
	[Local] public Vector4 Lips;
	[Local] public int Mood;
	[Local] public int Speaking = -1;
	[Local] public int SpokenAt;
	[Local] public int QuietUntil;
	[Local] public int Welcomed;
	[Local] public int Helped;
	[Local] public int Feared;
	[Local] public int AimedSaid;
	[Local] public int SeenShot;
	[Local] public int LastShot = -100000;
	[Local] public int Down;
	[Local] public int Begun;
	[Local] public Vector3 BellHome;
	[Local] public Vector3 ScreenHome;
	[Local] public int BellTaken;
	[Local] public int ScreenTaken;
	[Local] public int BellGone;
	[Local] public int ScreenGone;
	[Local] public int Nagged;
	[Local] public int Rings;
	[Local] public int RungAt = -100000;
	[Local] public int SubtitleText;
	[Local] public int SubtitleUntil;

	/// <summary>Nothing stands between the two points (a wall, a shut door): the one can see the other.</summary>
	bool Sees( Vector3 from, Vector3 to )
	{
		var line = to - from;
		float far = length( line );
		if ( far < 0.7f ) return true;
		var hit = Scene.Trace( Isl.ToSbox( from ), Isl.DirToSbox( line / far ), far / Isl.Inch );
		return !hit.Hit || hit.Distance * Isl.Inch > far - 0.45f;
	}

	void Say( int kind, int variant, int tick, float dt, float pause )
	{
		int s = SyntyLines.HostFirst + kind + variant;
		int line = SyntyLines.StoryFirst + s;
		float seconds = SyntyLines.Seconds[line];
		Sound.PlayVoice( Slot, SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( Spot ) ), SyntyEar.Heard( Spot ), 1f, SyntyEar.Carries / Isl.Inch );
		Speaking = line;
		SpokenAt = tick;
		QuietUntil = tick + (int)((seconds + pause * (1f + Talked * 0.9f)) / dt);
		Talked += 1f;
		SubtitleText = SyntyLines.StoryText + s;
		SubtitleUntil = tick + (int)((seconds + 0.4f) / dt);
	}

	[Local] public int Hushed;

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (somebody of this has been knocked down or shot: nothing more is said or done here)
		var gone = Scene.First<RagdollPlay>();
		if ( gone.IsValid() && gone.Gone( Person ) )
		{
			if ( Hushed == 0 ) { Hushed = 1; SubtitleUntil = 0; Sound.Stop( Slot, 0.1f ); }
			return;
		}
		if ( tick < SubtitleUntil ) SyntyEar.Follow( Slot, Spot );
		if ( Begun == 0 )
		{
			if ( tick < 90 ) return;   // the things on the counter have come to rest
			Begun = 1; Stance = Rest; Speaking = -1; Gesture = -1; QuietUntil = tick + (int)(1.5f / dt);
			if ( Bell.IsValid() ) BellHome = PlanetSpace.ToLocal( Isl.FromSbox( Bell.WorldPosition ) );
			if ( Screen.IsValid() ) ScreenHome = PlanetSpace.ToLocal( Isl.FromSbox( Screen.WorldPosition ) );
		}
		Talked = max( Talked - dt / 30f, 0f );
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var forward = PlanetSpace.DirectionToLocal( eye, Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ) ).Normal;
		var to = Spot - eye;
		float far = to.Length;
		var gun = Scene.First<SyntyGun>();
		bool armed = gun.IsValid() && gun.Weapon >= 0;
		bool shot = gun.IsValid() && gun.LoudSeq != SeenShot;
		if ( gun.IsValid() ) SeenShot = gun.LoudSeq;
		if ( shot && far < Hears ) LastShot = tick;
		bool aimed = armed && far < 14f && dot( forward, to / max( far, 0.01f ) ) > cos( radians( AimWide ) ) && Sees( Spot, eye );

		if ( Speaking >= 0 )
		{
			float into = (float)(tick - SpokenAt) * dt;
			if ( into > SyntyLines.Seconds[Speaking] ) Speaking = -1;
			else
			{
				float at = into * SyntyLines.MouthRate;
				int k = (int)at;
				Lips = k < SyntyLines.MouthSamples - 1 ? MouthTrack.Load( k, Speaking ) + (MouthTrack.Load( k + 1, Speaking ) - MouthTrack.Load( k, Speaking )) * (at - (float)k) : new Vector4( 0f, 0f, 0f, 0f );
			}
		}
		if ( Speaking < 0 ) Lips = new Vector4( 0f, 0f, 0f, 0f );
		bool free = Speaking < 0 && tick >= QuietUntil;
		uint dice = (uint)(tick * 7919) * 2654435761u >> 9;

		// a shot: down, with a scream; up again when it has been quiet
		if ( shot && far < Hears )
		{
			if ( Down == 0 ) { Sound.Stop( Slot, 0.05f ); Say( SyntyLines.HostShots, (int)(dice % 2u), tick, dt, 2f ); }
			Down = 1;
			HandsUp = 0;
			Stance = SyntyActs.Crouch;
			Mood = SyntyVoices.Afraid;
			Feared = 1;
			return;
		}
		if ( Down != 0 )
		{
			if ( tick - LastShot > (int)(Quiet / dt) && !aimed ) { Down = 0; Stance = Rest; if ( free ) Say( SyntyLines.HostRelief, 0, tick, dt, 6f ); }
			return;
		}
		// a weapon on them: hands up, pleading; lowered: relief
		if ( aimed )
		{
			if ( Feared == 0 || (free && AimedSaid < 3) )
			{
				if ( Feared == 0 ) Sound.Stop( Slot, 0.05f );
				Say( SyntyLines.HostAimed, AimedSaid % 3, tick, dt, 6f );
				AimedSaid++;
			}
			HandsUp = 1;
			Feared = 1;
			Mood = SyntyVoices.Afraid;
			return;
		}
		if ( Feared != 0 )
		{
			// the hands stay up while the weapon is out, come down a moment after it is lowered
			if ( !armed || tick - SpokenAt > (int)(5f / dt) )
			{
				HandsUp = 0;
				if ( free ) { Say( SyntyLines.HostRelief, 0, tick, dt, 10f ); Feared = 0; AimedSaid = 0; Mood = SyntyVoices.Calm; }
			}
			return;
		}
		// their things: carried off, asked for; put back, thanked for
		var bellAt = Bell.IsValid() ? PlanetSpace.ToLocal( Isl.FromSbox( Bell.WorldPosition ) ) : BellHome;
		var screenAt = Screen.IsValid() ? PlanetSpace.ToLocal( Isl.FromSbox( Screen.WorldPosition ) ) : ScreenHome;
		// carried off, that is: a thing knocked over by somebody walking into the counter is nobody's theft
		var carry = Scene.First<SyntyCarry>();
		bool carrying = carry.IsValid() && carry.Holding != 0;
		if ( carrying && Bell.IsValid() && carry.HeldObject.Id == Bell.Id ) BellTaken = 1;
		if ( carrying && Screen.IsValid() && carry.HeldObject.Id == Screen.Id ) ScreenTaken = 1;
		bool bellAway = BellTaken != 0 && length( bellAt - BellHome ) > Strays, screenAway = ScreenTaken != 0 && length( screenAt - ScreenHome ) > Strays;
		if ( !carrying && !bellAway ) BellTaken = 0;
		if ( !carrying && !screenAway ) ScreenTaken = 0;
		if ( (bellAway && BellGone == 0) || (screenAway && ScreenGone == 0) )
		{
			Sound.Stop( Slot, 0.05f );
			Nagged = 1;
			Say( screenAway && ScreenGone == 0 ? SyntyLines.HostTookScreen : SyntyLines.HostTookBell, 0, tick, dt, 4f );
			Gesture = SyntyActs.ShakeFinger; GestureTime = Time.Now + 0.1f; GestureWhole = 0;
			if ( bellAway ) BellGone = 1;
			if ( screenAway ) ScreenGone = 1;
		}
		if ( BellGone != 0 || ScreenGone != 0 )
		{
			Mood = SyntyVoices.Angry;
			if ( !bellAway && !screenAway )
			{
				if ( free )
				{
					BellGone = 0; ScreenGone = 0; Nagged = 0;
					Mood = SyntyVoices.Friendly;
					// the first time, relief comes out as a laugh
					if ( Laughed == 0 ) { Laughed = 1; Say( SyntyLines.HostLaugh, 0, tick, dt, 8f ); Gesture = SyntyActs.SitLaugh; GestureTime = Time.Now; GestureWhole = 1; }
					else Say( SyntyLines.HostBack, 0, tick, dt, 6f );
				}
			}
			else if ( free && far < 25f )
			{
				Say( screenAway ? SyntyLines.HostTookScreen : SyntyLines.HostTookBell, Math.Min( Nagged, 2 ), tick, dt, 7f );
				if ( Nagged == 1 ) { Gesture = SyntyActs.PointSmall; GestureTime = Time.Now + 0.1f; GestureWhole = 0; }
				Nagged++;
			}
			return;
		}
		// the bell: a click on it rings it
		var toBell = bellAt - eye;
		float bellFar = toBell.Length;
		bool onBell = Bell.IsValid() && bellFar < 2.4f && length( toBell - forward * dot( toBell, forward ) ) < 0.16f && dot( toBell, forward ) > 0f;
		if ( onBell && sgKeyPressed( Keys.E ) > 0.5f && tick - RungAt > 12 )
		{
			Sound.PlayAt( "sounds/bell.wav", Bell.WorldPosition, 1f, 1f, 30f / Isl.Inch );
			if ( tick - RungAt > (int)(25f / dt) ) Rings = 0;
			RungAt = tick;
			Rings++;
			if ( free && Welcomed != 0 ) { Say( SyntyLines.HostBell, Math.Min( Rings - 1, 2 ), tick, dt, 3f ); return; }
		}
		// small talk with a guest (SyntyChat): their turns are asked for there and said here; the walker waits their turn
		var chat = Scene.First<SyntyChat>();
		if ( chat.IsValid() && chat.HostSeq != SeenChat )
		{
			SeenChat = chat.HostSeq;
			if ( Speaking < 0 && chat.HostLine >= 0 )
			{
				int line = SyntyLines.StoryFirst + chat.HostLine;
				Sound.PlayVoice( Slot, SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( Spot ) ), SyntyEar.Heard( Spot ), 1f, SyntyEar.Carries / Isl.Inch );
				Speaking = line;
				SpokenAt = tick;
				QuietUntil = tick + (int)((SyntyLines.Seconds[line] + 2f) / dt);
				SubtitleText = SyntyLines.StoryText + chat.HostLine;
				SubtitleUntil = tick + (int)((SyntyLines.Seconds[line] + 0.4f) / dt);
			}
		}
		if ( chat.IsValid() && chat.Busy != 0 ) { Mood = SyntyVoices.Friendly; return; }
		// At the shop (the backpack open at it) there is no small talk, only the trade: what is asked for, what is bought,
		// and what she makes of it. More chips cashed than she ever sold were won.
		var pack = Scene.First<SyntyInventory>();
		bool trading = pack.IsValid() && pack.Trading;
		if ( trading && WasTrading == 0 )
		{
			SeenTrade = pack.TradeSeq; Traded = 0;
			if ( Speaking >= 0 ) Sound.Stop( Slot, 0.1f );
			Say( SyntyLines.HostShop, Shops % 2, tick, dt, 1f );
			Shops++;
		}
		if ( trading && pack.TradeSeq != SeenTrade )
		{
			SeenTrade = pack.TradeSeq; Traded = 1;
			if ( Speaking >= 0 ) Sound.Stop( Slot, 0.1f );
			// Chips bought only to be sold straight back, round after round: a ladder of what she makes of it, a rung a
			// trade; at its foot the one thing she has been saving (and a little something on the house: Egg tells the
			// inventory); after that she is used to it, and says any of a handful, never one of the last two.
			bool bought = pack.TradeGot == 13;
			if ( bought ) Sold += pack.TradeCount; else Cashed += pack.TradeCount;
			bool won = !bought && Cashed > Sold;
			int rung = bought ? Again : Wasted, rungs = bought ? SyntyLines.HostAgainCount : SyntyLines.HostWasteCount;
			Mood = SyntyVoices.Friendly;
			if ( won )
			{
				Say( SyntyLines.HostWin, 0, tick, dt, 1f ); Sold = Cashed;
				Gesture = SyntyActs.HandOnHeart; GestureTime = Time.Now + 0.1f; GestureWhole = 0;
			}
			else if ( bought && Wasted == 0 )
			{
				// an honest purchase: a great many at once is a high roller, once
				if ( pack.TradeCount >= 400 && BigSaid == 0 ) { BigSaid = 1; Say( SyntyLines.HostBig, 0, tick, dt, 1f ); }
				else { Say( SyntyLines.HostBought, Sales % 3, tick, dt, 1f ); Sales++; }
			}
			else if ( rung < rungs )
			{
				Say( bought ? SyntyLines.HostAgain : SyntyLines.HostWaste, rung, tick, dt, 1f );
				if ( bought ) Again++; else Wasted++;
				if ( rung >= 2 && rung <= 9 ) { Mood = SyntyVoices.Angry; if ( rung % 3 == 0 ) { Gesture = rung == 6 ? SyntyActs.Facepalm : SyntyActs.HeadshakeDisappointed; GestureTime = Time.Now + 0.1f; GestureWhole = 0; } }
			}
			else if ( Egg == 0 )
			{
				Egg = 1;
				Say( SyntyLines.HostEgg, 0, tick, dt, 1f );
				Gesture = SyntyActs.ThumbsUp; GestureTime = Time.Now + 2f; GestureWhole = 0;
			}
			else
			{
				Rng = Rng * 1664525u + 1013904223u + (uint)tick;
				int all = (1 << SyntyLines.HostUsedCount) - 1, first = (int)((Rng >> 8) % (uint)SyntyLines.HostUsedCount), chosen = -1;
				if ( (UsedSaid & all) == all ) UsedSaid = 0;
				for ( int pass = 0; pass < 2; pass++ )
				{
					for ( int k = 0; k < SyntyLines.HostUsedCount; k++ )
					{
						int i = (first + k) % SyntyLines.HostUsedCount;
						if ( chosen >= 0 || i == UsedLast || i == UsedBefore || (pass == 0 && (UsedSaid & (1 << i)) != 0) ) continue;
						chosen = i;
					}
					if ( chosen < 0 ) UsedSaid = 0;
				}
				UsedSaid |= 1 << chosen;
				UsedBefore = UsedLast; UsedLast = chosen;
				Say( SyntyLines.HostUsed, chosen, tick, dt, 1f );
			}
			Talked = 0f;
		}
		if ( !trading && WasTrading != 0 && Traded != 0 && Speaking < 0 ) Say( SyntyLines.HostBye, 0, tick, dt, 8f );
		WasTrading = trading ? 1 : 0;
		if ( trading ) return;
		Mood = far < Near ? SyntyVoices.Friendly : SyntyVoices.Calm;
		// somebody who has been welcomed and gone off into the house knows their way: no more of the offers
		bool sees = far < Near + 8f && Sees( Spot, eye );
		if ( Welcomed != 0 && (far > Near + 6f || (!sees && far > 3f)) ) Helped = 3;
		if ( !free || far > Near || !sees ) return;
		if ( Welcomed == 0 )
		{
			Welcomed = 1;
			Say( SyntyLines.HostGreet, (int)(dice % 3u), tick, dt, 12f );
			Gesture = SyntyActs.Wave; GestureTime = Time.Now + 0.1f; GestureWhole = 0;
		}
		else if ( Helped < 3 )
		{
			Say( SyntyLines.HostHelp, Helped, tick, dt, 18f );
			if ( Helped == 0 ) { Gesture = SyntyActs.PointThumb; GestureTime = Time.Now + 0.2f; GestureWhole = 0; }
			Helped++;
		}
	}
}
