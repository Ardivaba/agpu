using static Sandbox.Gpu.Glsl;

/// <summary>A line's text out of ragdoll/voice-text.bin (Code/synty_text.glsl).</summary>
[GlslBuiltins, Include( "synty_text.glsl" )]
public static class TextGl
{
	public static string stText( int len, Vector4 a0, Vector4 b0, Vector4 a1, Vector4 b1, Vector4 a2, Vector4 b2, Vector4 a3, Vector4 b3,
		Vector4 a4, Vector4 b4, Vector4 a5, Vector4 b5, Vector4 a6, Vector4 b6, Vector4 a7, Vector4 b7 ) => "";
}

/// <summary>
/// What is being said, written under the view: of everybody who is speaking (the story's people, somebody at their
/// post, the small talk, a guard, a word at the machines, a couple by themselves, a kitchen and its tables) the line of
/// whoever is looked at: the speaker nearest the middle of the look, of those in it (within Sight of its middle), in
/// earshot and not behind anything. So the eyes choose what is read, in the middle of a sentence too: look at somebody
/// else who is speaking and it is their line. The one being read is kept until another is nearer the middle by Holds.
/// The texts are data (Lines: a row a line, tools/make-voices.mjs), read as they are needed, so this is a small
/// screen of its own and not part of the HUD.
/// </summary>
[Title( "Synty subtitles" ), Category( "Synty" ), Icon( "subtitles" ), Order( 64 )]
public sealed class SyntySubtitles : GpuComponent
{
	[Property] public DataTexture Lines { get; set; } = "ragdoll/voice-text.bin";
	/// <summary>How far off somebody speaking is still read (metres): further than anybody minds the walker from (a
	/// guard warns at 7, the street talks from 9), so that whoever speaks to the walker is read, and near enough that
	/// what is read is what is stood by.</summary>
	[Property] public float Overheard { get; set; } = 11f;
	/// <summary>How far off the middle of the look somebody is still read (degrees: about the view's own edge), and by
	/// how much another has to be nearer the middle to take the reading over.</summary>
	[Property] public float Sight { get; set; } = 42f;
	[Property] public float Holds { get; set; } = 5f;
	/// <summary>The line being read, where whoever says it is, and until when they say it.</summary>
	[Local] public int Shown = -1;
	[Local] public Vector3 ShownAt;
	[Local] public int ShownUntil;

	/// <summary>How far off the middle of the look somebody speaking is (degrees), to be read: out of all reach (1e9)
	/// when they are out of the look, out of earshot, on another floor, or behind something: a ray from the eye to
	/// their head (a wall, a shut door; an open doorway is none). Reading only: what is heard is SyntyEar's.</summary>
	float Reads( Vector3 head )
	{
		if ( SyntyEar.Away( head ) > Overheard ) return 1e9f;
		float off = SyntyEar.Off( head );
		if ( off > Sight ) return 1e9f;
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var line = head - eye;
		float far = length( line );
		if ( far < 1.2f ) return off;
		var hit = Scene.Trace( Isl.ToSbox( eye ), Isl.DirToSbox( line / far ), far / Isl.Inch );
		return !hit.Hit || hit.Distance * Isl.Inch > far - 0.6f ? off : 1e9f;
	}

	/// <summary>A line's part (a long line is shown a part at a time).</summary>
	Element Render( int row, int part )
	{
		var lengths = Lines.Load( 0, row );
		int c = 1 + part * 16;
		string said = TextGl.stText( (int)(part == 0 ? lengths.x : part == 1 ? lengths.y : lengths.z),
			Lines.Load( c, row ), Lines.Load( c + 1, row ), Lines.Load( c + 2, row ), Lines.Load( c + 3, row ), Lines.Load( c + 4, row ), Lines.Load( c + 5, row ), Lines.Load( c + 6, row ), Lines.Load( c + 7, row ),
			Lines.Load( c + 8, row ), Lines.Load( c + 9, row ), Lines.Load( c + 10, row ), Lines.Load( c + 11, row ), Lines.Load( c + 12, row ), Lines.Load( c + 13, row ), Lines.Load( c + 14, row ), Lines.Load( c + 15, row ) );
		return
			<div class="subtitles">
				<div class="hud-subtitle"><span class="hud-subtitle-text">{said}</span></div>
			</div>;
	}

	protected override void OnUpdate()
	{
		int tick = (int)Time.Tick;
		// of everybody who is saying something in the look, within earshot and not behind a wall (Reads), the one nearest
		// its middle
		int row = -1, until = 0;
		float near = 1e9f;
		var at = new Vector3( 0f, 0f, 0f );
		foreach ( var pair in Scene.All<SyntyCouple>() )
		{
			if ( tick >= pair.SubtitleUntil ) continue;
			var head = pair.Speaker == 1 ? pair.HeadB : pair.HeadA;
			float off = Reads( head );
			if ( off < near ) { near = off; row = pair.SubtitleText; until = pair.SubtitleUntil; at = head; }
		}
		foreach ( var kitchen in Scene.All<SyntyKitchen>() )
			for ( int s = 0; s < SyntyKitchen.Crew + SyntyShift.Guests; s++ )
			{
				if ( tick >= kitchen.SubtitleUntil[s] ) continue;
				float off = Reads( kitchen.Heads[s] );
				if ( off < near ) { near = off; row = kitchen.SubtitleText[s]; until = kitchen.SubtitleUntil[s]; at = kitchen.Heads[s]; }
			}
		foreach ( var game in Scene.All<SyntyBlackjack>() )
		{
			if ( tick >= game.SubtitleUntil ) continue;
			var head = game.Speaker == 0 ? game.HeadDealer : game.Speaker == 1 ? game.HeadRisky : game.HeadCautious;
			float off = Reads( head );
			if ( off < near ) { near = off; row = game.SubtitleText; until = game.SubtitleUntil; at = head; }
		}
		foreach ( var poker in Scene.All<SyntyPoker>() )
		{
			if ( tick >= poker.SubtitleUntil || poker.Speaker < 0 ) continue;
			float off = Reads( poker.SpeakerHead );
			if ( off < near ) { near = off; row = poker.SubtitleText; until = poker.SubtitleUntil; at = poker.SpeakerHead; }
		}
		foreach ( var visit in Scene.All<SyntyVisit>() )
		{
			if ( tick >= visit.SubtitleUntil ) continue;
			var head = visit.Speaker == 1 ? visit.ElderHead : visit.GuestHead;
			float off = Reads( head );
			if ( off < near ) { near = off; row = visit.SubtitleText; until = visit.SubtitleUntil; at = head; }
		}
		foreach ( var roamer in Scene.All<SyntyRoamer>() )
		{
			if ( tick >= roamer.SubtitleUntil ) continue;
			float off = Reads( roamer.Head );
			if ( off < near ) { near = off; row = roamer.SubtitleText; until = roamer.SubtitleUntil; at = roamer.Head; }
		}
		foreach ( var guard in Scene.All<SyntyGuard>() )
		{
			if ( tick >= guard.SubtitleUntil ) continue;
			float off = Reads( guard.Head );
			if ( off < near ) { near = off; row = guard.SubtitleText; until = guard.SubtitleUntil; at = guard.Head; }
		}
		var chat = Scene.First<SyntyChat>();
		if ( chat.IsValid() && tick < chat.SubtitleUntil )
		{
			float off = Reads( chat.GuestHead );
			if ( off < near ) { near = off; row = chat.SubtitleText; until = chat.SubtitleUntil; at = chat.GuestHead; }
		}
		var host = Scene.First<SyntyHost>();
		if ( host.IsValid() && tick < host.SubtitleUntil )
		{
			float off = Reads( host.Spot );
			if ( off < near ) { near = off; row = host.SubtitleText; until = host.SubtitleUntil; at = host.Spot; }
		}
		var voices = Scene.First<SyntyVoices>();
		if ( voices.IsValid() && voices.Subtitles && tick < voices.SubtitleUntil )
		{
			float off = Reads( voices.SubtitleAt );
			if ( off < near ) { near = off; row = voices.SubtitleText; until = voices.SubtitleUntil; at = voices.SubtitleAt; }
		}
		// (somebody has just gone down: what was being read is not kept, it may have been theirs or their table's)
		var downed = Scene.First<RagdollPlay>();
		if ( downed.IsValid() && tick - downed.GoneAt < 6 ) { Shown = -1; ShownUntil = 0; }
		// the one being read keeps the reading while they speak and are in the look, unless another is clearly nearer its middle
		if ( Shown >= 0 && row != Shown && tick < ShownUntil )
		{
			float kept = Reads( ShownAt );
			if ( kept < 1e8f && near > kept - Holds ) { row = Shown; until = ShownUntil; at = ShownAt; }
		}
		Shown = row; ShownAt = at; ShownUntil = until;
		var pack = Scene.First<SyntyInventory>();
		var fx = Scene.First<SyntyEffects>();
		if ( row < 0 || (pack.IsValid() && pack.Open && !pack.Trading) || (fx.IsValid() && (fx.HudOff || fx.Open)) ) return;
		// a long line a part at a time: the part that is being said now (the line's row is its place among the lines)
		int parts = max( (int)Lines.Load( 0, row ).w, 1 ), part = 0;
		if ( parts > 1 && row >= SyntyLines.StoryText )
		{
			float lasts = SyntyLines.Seconds[SyntyLines.StoryFirst + row - SyntyLines.StoryText] + 0.4f;
			part = clamp( (int)((1f - (float)(until - tick) * Time.Delta / lasts) * (float)parts), 0, parts - 1 );
		}
		Ui.Begin();
		if ( Gsx.Begin() ) Gsx.Mount( Render( row, part ) );
		Ui.End();
	}
}
