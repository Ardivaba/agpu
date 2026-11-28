using static Sandbox.Gpu.Glsl;

/// <summary>
/// The wardrobe, a page of the menu: the player's own character close up on the roof and, beside it, a rail of eight
/// stickers, one for each slot of its look (Look), in the order of LineSlot (a line of the rail is not its slot: the
/// shirt, the last slot, hangs between the hair and the pants). Up and down pick a sticker, left and right change it, and every
/// change is on the character at once; Profile keeps the look. Whoever draws the character reads Open, Facing, Clock
/// and ReactAt here; the camera reads Near and Heading.
/// </summary>
[Title( "Wardrobe" ), Category( "Party" ), Icon( "checkroom" ), Order( 64 )]
public sealed class Wardrobe : GpuComponent
{
	public const int Rows = Look.Slots, ShuffleLine = Look.Slots, DoneLine = Look.Slots + 1, Lines = Look.Slots + 2;
	public const float PanelWide = 600f, Edge = 56f;
	const int ShuffleId = 10, DoneId = 11, LeftId = 20, RightId = 21, StepId = 100, ToneId = 1000;
	const float RowTop = 150f, RowStep = 90f, Strip = 270f, StripLeft = 248f, Gap = 4f, TurnRate = 2.4f, TurnStep = 0.7f, NearSeconds = 0.55f;
	static readonly string[] Label = { "BODY", "SKIN", "HAIR", "PANTS", "SHOES", "HAT", "GLASSES", "SHIRT" };
	static readonly int[] LineSlot = { Look.Body, Look.Skin, Look.Hair, Look.Shirt, Look.Legs, Look.Shoes, Look.Head, Look.Face };
	static readonly int[] SlotLine = { 0, 1, 2, 4, 5, 6, 7, 3 };

	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Kit { get; set; } = "textures/ui-kit.png";
	/// <summary>For pictures (with Menu.TestPage=2, which opens the wardrobe): the sticker in hand.</summary>
	[Property] public int TestLine { get; set; }
	/// <summary>For pictures: the luck of a look to put on (-1: as it is).</summary>
	[Property] public int TestLook { get; set; } = -1;
	/// <summary>For pictures: how far the character is turned (radians).</summary>
	[Property] public float TestTurn { get; set; }

	[Local] public bool Started;
	/// <summary>The wardrobe is up: seat 0 stands still and faces Facing.</summary>
	[Local] public bool Open;
	/// <summary>How far the camera has come in, 0 where the game has it .. 1 close up.</summary>
	[Local] public float Near;
	/// <summary>From the character to the camera, radians in the sense of Party.At's facing (0 = +Z), set as the wardrobe opens.</summary>
	[Local] public float Heading;
	/// <summary>How far the player has turned the character from facing the camera (radians, eased; positive brings its front to the picture's right).</summary>
	[Local] public float Turn;
	[Local] public float TurnTo;
	/// <summary>The wardrobe's own clock (seconds; it runs while the game is paused), and its value when the look last changed here.</summary>
	[Local] public float Clock;
	[Local] public float ReactAt;
	/// <summary>The slot that changed at ReactAt (-1: the whole look, shuffled), and how many changes there have been.</summary>
	[Local] public int ReactSlot;
	[Local] public int Reacts;
	[Local] public float Wide;
	[Local] public float ClockWas;
	[Local] public float OpenAt;
	[Local] public int Line;
	[Local] public int Hot;
	[Local] public int Want;
	[Local] public int Heard;
	[Local] public int Touched;
	[Local] public float TouchedAt;
	[Local] public float ShuffledAt;
	[Local] public int Refused;
	[Local] public float RefusedAt;
	[Local] public int Done;
	[Local] public float DoneAt;
	[Local] public int Shuffles;
	[Local, Size( Lines )] public Vector4[] Lean;

	/// <summary>Which way seat 0 faces while the wardrobe is open (radians, as Party.At's w).</summary>
	public float Facing => Heading + Turn;
	float Rail => Wide - PanelWide - Edge;

	static bool Toned( int slot ) => (slot >= Look.Skin && slot <= Look.Shoes) || slot == Look.Shirt;
	static Vector4 Mirrored( Vector4 uv ) => new Vector4( uv.z, uv.y, uv.x, uv.w );
	static Color Tone( Look look, int slot, int choice )
	{
		var party = Scene.First<Party>();
		if ( slot == Look.Shirt && choice <= 0 && party.IsValid() && party.Started ) return new Color( party.Tint[0].x, party.Tint[0].y, party.Tint[0].z, 1f );
		var tone = LookTable.Swatch( slot, look.Worn( 0, Look.Body ), choice );
		return new Color( tone.x, tone.y, tone.z, 1f );
	}
	/// <summary>A body with nothing of this slot to colour (no hair, bare feet) says so with a swatch of nothing.</summary>
	static bool Lacks( Look look, int slot )
	{
		var own = LookTable.Swatch( slot, look.Worn( 0, Look.Body ), 0 );
		return own.x + own.y + own.z <= 0f;
	}
	static int Most( int slot ) => max( LookTable.Choices[slot], 1 );
	static int Wears( Look look, int slot ) => min( look.Worn( 0, slot ), Most( slot ) - 1 );
	/// <summary>A slot's swatches lie in one line, or in two when there are more than nine.</summary>
	static int PerLine( int most ) => most > 9 ? (most + 1) / 2 : most;
	static float SwatchSize( int most )
	{
		int per = PerLine( most );
		return clamp( floor( (Strip - Gap * (per - 1)) / per ), 10f, 38f );
	}
	static Vector2 SwatchAt( int most, int i )
	{
		int per = PerLine( most ), line = i / per, here = line == 0 ? per : most - per;
		float step = SwatchSize( most ) + Gap;
		return new Vector2( StripLeft + Strip * 0.5f + (i - line * per - (here - 1) * 0.5f) * step, most > per ? 42f + (line - 0.5f) * step : 42f );
	}
	float Popped( int slot ) => Touched == slot ? Motion.Pop( Clock - TouchedAt, 0.3f ) : Motion.Pop( Clock - ShuffledAt - SlotLine[slot] * 0.03f, 0.25f );

	Element Step( int slot, int by )
	{
		int id = StepId + slot * 2 + (by > 0 ? 1 : 0);
		bool lit = Line == SlotLine[slot], any = Most( slot ) > 1;
		var uv = UiKit.At( UiKit.Pointer );
		return
			<button class="wd-step" style={{ Left = by > 0 ? 522f : 196f, Scale = Hot == id && any ? 1.25f : 1f, Opacity = any ? 1f : 0.25f }} onMouseEnter={() => { Hot = id; if ( Line != SlotLine[slot] ) { Line = SlotLine[slot]; Heard = 1; } }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				<img class="wd-img" src={Kit} uv={by > 0 ? uv : Mirrored( uv )} style={{ Left = 8f, Top = 12f, Width = 32f, Height = 32f, Tint = lit ? Ui.Hex( "#15102b" ) : Ui.Hex( "#fff4dc" ) }} />
			</button>;
	}

	Element Swatch( int slot, int i )
	{
		var look = Scene.First<Look>();
		int id = ToneId + slot * 64 + i, most = Most( slot );
		float size = SwatchSize( most );
		var at = SwatchAt( most, i );
		return
			<button class="wd-swatch" style={{ Left = at.x - size * 0.5f, Top = at.y - size * 0.5f, Width = size, Height = size, Scale = Hot == id ? 1.2f : 1f }} onMouseEnter={() => { Hot = id; if ( Line != SlotLine[slot] ) { Line = SlotLine[slot]; Heard = 1; } }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				<div class={Line == SlotLine[slot] ? "wd-chip wd-chip-lit" : "wd-chip"} style={{ Width = size, Height = size, BackgroundColor = Tone( look, slot, i ) }} />
			</button>;
	}

	Element Pick( int slot )
	{
		var look = Scene.First<Look>();
		int most = Most( slot ), worn = Wears( look, slot );
		float size = SwatchSize( most ), big = max( size + 10f, 34f );
		var at = SwatchAt( most, worn );
		return <div class={Line == SlotLine[slot] ? "wd-pick wd-pick-lit" : "wd-pick"} style={{ Left = at.x - big * 0.5f, Top = at.y - big * 0.5f, Width = big, Height = big, BackgroundColor = Tone( look, slot, worn ), Scale = Popped( slot ) }} />;
	}

	Element Row( int slot )
	{
		var look = Scene.First<Look>();
		int most = Most( slot ), shown = Wears( look, slot ) + 1, line = SlotLine[slot];
		bool lit = Line == line, toned = Toned( slot ), still = Motion.Still();
		float lean = clamp( Lean[line].x, 0f, 1f ), come = (Clock - OpenAt - 0.05f - line * 0.035f) / 0.24f, shake = Refused == slot ? Motion.Shake( Clock - RefusedAt ) : 0f;
		return
			<div class="wd-row" style={{ Left = Rail + Motion.Slide( come, 160f ) - (still ? 0f : 20f * lean) + shake, Top = RowTop + line * RowStep, Opacity = Motion.Fade( come * 3f ) }}>
				<img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 7f + 5f * lean, Top = 7f + 5f * lean, Width = 600f, Height = 84f, Tint = Ui.Hex( "#e840c2" ) }} />
				<img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 600f, Height = 84f, Tint = Ui.Hex( "#231b47" ) }} />
				<img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 600f, Height = 84f, Tint = Ui.Hex( "#ffc208" ), Opacity = lean }} />
				<div class="wd-label"><span class={lit ? "wd-label-text wd-ink" : "wd-label-text"}>{Label[slot]}</span></div>
				<Step slot={slot} by={-1} />
				{toned && <div class="wd-root" style={{ Opacity = Lacks( look, slot ) ? 0.3f : 1f }}>{for ( int i = 0; i < most; i++ ) <Swatch slot={slot} i={i} />}<Pick slot={slot} /></div>}
				{!toned &&
					<div class="wd-value" style={{ Scale = Popped( slot ) }}>
						<span class={lit ? "wd-count wd-ink" : "wd-count"}>{shown}</span>
						<span class={lit ? "wd-of wd-of-ink" : "wd-of"}>/</span>
						<span class={lit ? "wd-of wd-of-ink" : "wd-of"}>{most}</span>
					</div>}
				<Step slot={slot} by={1} />
			</div>;
	}

	Element Shuffler()
	{
		bool lit = Line == ShuffleLine;
		float lean = clamp( Lean[ShuffleLine].x, 0f, 1f ), come = (Clock - OpenAt - 0.36f) / 0.24f, spun = Motion.Pop( Clock - ShuffledAt, 0.5f );
		return
			<button class="wd-big" style={{ Left = Rail + Motion.Slide( come, 160f ), Top = 874f, Opacity = Motion.Fade( come * 3f ), Scale = Motion.Squeeze( Done == ShuffleId ? Clock - DoneAt : 9f ) }} onMouseEnter={() => { Hot = ShuffleId; if ( Line != ShuffleLine ) { Line = ShuffleLine; Heard = 1; } }} onMouseLeave={() => { if ( Hot == ShuffleId ) Hot = 0; }} onClick={() => { Want = ShuffleId; }}>
				<img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Burst )} style={{ Left = -30f, Top = -15f, Width = 130f, Height = 130f, Tint = Ui.Hex( "#e840c2" ), Scale = spun }} />
				<img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 8f + 5f * lean, Top = 8f + 5f * lean, Width = 368f, Height = 100f, Tint = Ui.Hex( "#e840c2" ) }} />
				<img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 368f, Height = 100f, Tint = Ui.Hex( "#231b47" ) }} />
				<img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 368f, Height = 100f, Tint = Ui.Hex( "#33e6db" ), Opacity = lean }} />
				<span class={lit ? "wd-big-text wd-ink" : "wd-big-text"}>SHUFFLE</span>
			</button>;
	}

	Element Closer()
	{
		bool lit = Line == DoneLine;
		float lean = clamp( Lean[DoneLine].x, 0f, 1f ), come = (Clock - OpenAt - 0.4f) / 0.24f;
		return
			<button class="wd-done" style={{ Left = Rail + 384f + Motion.Slide( come, 160f ), Top = 882f, Opacity = Motion.Fade( come * 3f ), Scale = Motion.Squeeze( Done == DoneId ? Clock - DoneAt : 9f ) }} onMouseEnter={() => { Hot = DoneId; if ( Line != DoneLine ) { Line = DoneLine; Heard = 1; } }} onMouseLeave={() => { if ( Hot == DoneId ) Hot = 0; }} onClick={() => { Want = DoneId; }}>
				<img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 7f + 4f * lean, Top = 7f + 4f * lean, Width = 216f, Height = 84f, Tint = Ui.Hex( "#e840c2" ) }} />
				<img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 216f, Height = 84f, Tint = Ui.Hex( "#231b47" ) }} />
				<img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Plate )} style={{ Left = 0f, Top = 0f, Width = 216f, Height = 84f, Tint = Ui.Hex( "#ffc208" ), Opacity = lean }} />
				<div class={lit ? "wd-lamp wd-lamp-lit" : "wd-lamp"}><span class={lit ? "wd-key wd-ink" : "wd-key"}>ESC</span></div>
				<span class={lit ? "wd-done-text wd-ink" : "wd-done-text"}>DONE</span>
			</button>;
	}

	Element Turner( int by )
	{
		int id = by > 0 ? RightId : LeftId;
		bool right = by > 0, lit = Hot == id || (right ? sgKeyDown( 69 ) : sgKeyDown( 81 ));
		float come = (Clock - OpenAt - 0.3f) / 0.24f;
		var uv = UiKit.At( UiKit.Pointer );
		return
			<button class="wd-turn" style={{ Left = (Rail - 50f) * 0.5f + (right ? 40f : -150f), TranslateY = Motion.Slide( come, 60f ), Opacity = Motion.Fade( come * 3f ), Scale = lit ? 1.12f : 1f }} onMouseEnter={() => { Hot = id; }} onMouseLeave={() => { if ( Hot == id ) Hot = 0; }} onClick={() => { Want = id; }}>
				{!right && <img class="wd-turn-arrow" src={Kit} uv={Mirrored( uv )} style={{ Tint = lit ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#fff4dc" ) }} />}
				<div class={lit ? "wd-lamp wd-lamp-round wd-lamp-gold" : "wd-lamp wd-lamp-round"}>
					{!right && <span class={lit ? "wd-key-big wd-ink" : "wd-key-big"}>Q</span>}
					{right && <span class={lit ? "wd-key-big wd-ink" : "wd-key-big"}>E</span>}
				</div>
				{right && <img class="wd-turn-arrow" src={Kit} uv={uv} style={{ Tint = lit ? Ui.Hex( "#ffc208" ) : Ui.Hex( "#fff4dc" ) }} />}
			</button>;
	}

	Element Sheet()
	{
		float come = (Clock - OpenAt) / 0.22f, shown = Motion.Fade( come * 2f ), slid = Motion.Slide( come, 160f );
		return
			<div class="wd-root">
				{for ( int k = 0; k < 14; k++ ) <div class="wd-shade" style={{ Left = Rail - 50f - 22f * k, Width = PanelWide + Edge + 54f + 22f * k, Opacity = 0.05f * shown }} />}
				{for ( int k = 0; k < 2; k++ ) <img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Halftone )} style={{ Left = Rail - 120f + k * 448f, Top = 0f, Width = 448f, Height = 150f, Tint = Ui.Hex( "#e840c2" ), Opacity = 0.3f * shown }} />}
				<img class="wd-img" src={Kit} uv={UiKit.At( UiKit.Arrow )} style={{ Left = Rail + 4f + slid, Top = 44f, Width = 64f, Height = 64f, Tint = Ui.Hex( "#e840c2" ), Opacity = shown }} />
				<span class="wd-title" style={{ Left = Rail + 84f + slid, Opacity = shown }}>WARDROBE</span>
				{for ( int line = 0; line < Rows; line++ ) <Row slot={LineSlot[line]} />}
				<Shuffler />
				<Closer />
				<Turner by={-1} />
				<Turner by={1} />
			</div>;
	}

	Element Root() => <div class="wd-hud"><Sheet /></div>;

	void Reacted( int slot ) { ReactAt = Clock; ReactSlot = slot; Reacts++; }

	protected override void OnUpdate()
	{
		var menu = Scene.First<Menu>();
		var look = Scene.First<Look>();
		var party = Scene.First<Party>();
		if ( !menu.IsValid() || !look.IsValid() || !look.Started || !party.IsValid() || !party.Started ) return;
		if ( !Started )
		{
			Started = true; TouchedAt = -10f; ShuffledAt = -10f; RefusedAt = -10f; DoneAt = -10f; ReactAt = -10f; Touched = -1; Refused = -1;
			if ( TestLook >= 0 ) look.Shuffle( 0, TestLook );
		}
		Clock = menu.Clock; Wide = menu.Wide;
		float tick = clamp( Clock - ClockWas, 0f, 0.05f );
		ClockWas = Clock;
		bool open = menu.Up && menu.Page == Menu.Wardrobe, fresh = open && !Open, still = Motion.Still();
		if ( open != Open )
		{
			Open = open;
			if ( open )
			{
				bool swift = menu.Swift || Clock - menu.PageAt > 1f;
				OpenAt = swift ? Clock - 5f : Clock;
				if ( swift ) Near = 1f;
				Line = clamp( TestLine, 0, Lines - 1 ); Hot = 0; Turn = TestTurn; TurnTo = TestTurn; Done = 0;
				var at = party.At[0];
				var cam = Scene.First<PartyCamera>();
				float far = length( new Vector2( at.x, at.z ) );
				Heading = far > 6.6f ? atan( -at.x, -at.z ) : far > 0.5f ? atan( at.x, at.z ) : cam.IsValid() ? atan( cam.Eye.x - at.x, cam.Eye.z - at.z ) : 0f;
			}
		}
		Near = still ? (open ? 1f : 0f) : clamp( Near + (open ? tick : -tick) / NearSeconds, 0f, 1f );
		if ( !open ) { Want = 0; return; }

		if ( !fresh )
		{
			if ( sgKeyPressed( 40 ) > 0.5f || sgKeyPressed( 83 ) > 0.5f ) { Line = min( Line + 1, Lines - 1 ); Hot = 0; Heard = 1; }
			if ( sgKeyPressed( 38 ) > 0.5f || sgKeyPressed( 87 ) > 0.5f ) { Line = max( Line - 1, 0 ); Hot = 0; Heard = 1; }
			int by = (sgKeyPressed( 39 ) > 0.5f || sgKeyPressed( 68 ) > 0.5f ? 1 : 0) - (sgKeyPressed( 37 ) > 0.5f || sgKeyPressed( 65 ) > 0.5f ? 1 : 0);
			if ( by != 0 && Line < Rows ) Want = StepId + LineSlot[Line] * 2 + (by > 0 ? 1 : 0);
			else if ( by != 0 ) { Line = by > 0 ? DoneLine : ShuffleLine; Hot = 0; Heard = 1; }
			if ( sgKeyPressed( 13 ) > 0.5f || sgKeyPressed( 32 ) > 0.5f ) Want = Line < Rows ? StepId + LineSlot[Line] * 2 + 1 : Line == ShuffleLine ? ShuffleId : DoneId;
			TurnTo += ((sgKeyDown( 69 ) ? 1f : 0f) - (sgKeyDown( 81 ) ? 1f : 0f)) * TurnRate * tick;
		}
		Turn = still ? TurnTo : mix( Turn, TurnTo, 1f - exp( -10f * tick ) );

		if ( Want >= StepId && Want < StepId + Rows * 2 )
		{
			int slot = (Want - StepId) / 2, most = max( LookTable.Choices[slot], 1 ), to = look.Worn( 0, slot ) + ((Want - StepId) % 2 == 1 ? 1 : -1);
			to = ((to % most) + most) % most;
			if ( most > 1 )
			{
				look.Choose( 0, slot, to ); Touched = slot; TouchedAt = Clock; Reacted( slot );
				Sfx.Flat( Sounds.UiClick, 0.5f, 0.85f + 0.5f * to / most );
			}
			else { Refused = slot; RefusedAt = Clock; Sfx.Flat( Sounds.UiHover, 0.3f, 0.7f ); }
		}
		else if ( Want >= ToneId )
		{
			int slot = clamp( (Want - ToneId) / 64, 0, Rows - 1 ), to = (Want - ToneId) % 64, most = max( LookTable.Choices[slot], 1 );
			if ( to != look.Worn( 0, slot ) && to < most )
			{
				look.Choose( 0, slot, to ); Touched = slot; TouchedAt = Clock; Reacted( slot );
				Sfx.Flat( Sounds.UiClick, 0.5f, 0.85f + 0.5f * to / most );
			}
		}
		else if ( Want == ShuffleId )
		{
			look.Shuffle( 0, (int)(Random.Hash( (uint)(Clock * 60f), (uint)Shuffles ) & 0xffffu) );
			Shuffles++; Touched = -1; ShuffledAt = Clock; Done = ShuffleId; DoneAt = Clock; Reacted( -1 );
			Sfx.Flat( Sounds.UiClick, 0.7f, 1.3f );
		}
		else if ( Want == DoneId ) { Done = DoneId; DoneAt = Clock; menu.Back(); Sfx.Flat( Sounds.UiBack, 0.6f, 1f ); }
		else if ( Want == LeftId ) TurnTo -= TurnStep;
		else if ( Want == RightId ) TurnTo += TurnStep;
		Want = 0;

		for ( int k = 0; k < Lines; k++ )
		{
			var eased = Motion.Spring( new Vector2( Lean[k].x, Lean[k].y ), Line == k ? 1f : 0f, tick );
			Lean[k] = new Vector4( eased.x, eased.y, 0f, 0f );
		}
		if ( Heard != 0 ) { Heard = 0; Sfx.Flat( Sounds.UiHover, 0.3f, 0.9f + 0.04f * Line ); }
		Ui.Begin();
		Ui.BeginModal();
		if ( Gsx.Begin() ) Gsx.Mount( Root() );
		Ui.End();
	}
}
