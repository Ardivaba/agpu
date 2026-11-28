using static Sandbox.Gpu.Glsl;

/// <summary>
/// The walker's HUD, in GSX: the crosshair (its ticks open with the recoil and fade while aiming), the weapon in the
/// hands, once drawn, with the rounds of its magazine and of the spare ones and the reload, and the walker's state
/// where it has run low. What a key would do is in the room, on the thing it does it to: TAB on the stash in reach,
/// E at the shopkeeper. What is being said is SyntySubtitles' own screen. Hidden while riding, while the inventory or the effects panel is open, and by the panel's HUD switch.
/// </summary>
[Title( "Synty HUD" ), Category( "Synty" ), Icon( "center_focus_weak" ), Order( 63 )]
public sealed class SyntyHud : GpuComponent
{
	static readonly string[] Weapons = { "PISTOL", "RIFLE" };
	static readonly string[] Vitals = { "HEALTH", "STAMINA", "WATER", "FOOD" };
	[Property] public Texture Kit { get; set; } = "textures/ui-kit.png";
	[Local] public float Stowed;
	[Local] public float Trades;

	Element Key( string letter, float wide, float see ) =>
		<div class="hud-cap" style={{ Width = wide, Opacity = see }}>
			<img class="hud-under" src={Kit} uv={SyntyKit.At( SyntyKit.Box )} style={{ Left = 0f, Top = 0f, Width = wide, Height = 96f, Tint = Ui.Hex( "#ffe9a8" ) }} />
			<span class={wide > 100f ? "hud-cap-text hud-cap-word" : "hud-cap-text"}>{letter}</span>
		</div>;

	void Hang( int id, Vector3 at, float wide, float metres, string letter, float see )
	{
		var there = Isl.ToSbox( at );
		Ui.BeginWorld( there, Rotation.LookAt( Camera.Main.WorldPosition - there ), new Vector2( wide, 96f ), metres / (96f * Isl.Inch), id );
		if ( Gsx.Begin() ) Gsx.Mount( <Key letter={letter} wide={wide} see={see} /> );
		Ui.End();
	}

	Element Tick( float x, float y, float w, float h ) =>
		<div class="hud-tick" style={{ Left = x, Top = y, Width = w, Height = h }} />;

	static Element Vital( string name, float value ) =>
		<div class={value < 25f ? "hud-vital hud-vital-bad" : "hud-vital"}>
			<span class="hud-vital-name">{name}</span>
			<div class="hud-vital-bar"><div class={value < 25f ? "hud-vital-fill hud-vital-low" : "hud-vital-fill"} style={{ Width = Length.Percent( MathF.Round( value ) ) }} /></div>
		</div>;

	Element Render()
	{
		var pack = Scene.First<SyntyInventory>();
		var vitals = Scene.First<SyntyVitals>();
		var shells = Scene.First<SyntyShells>();
		var voices = Scene.First<SyntyVoices>();
		var people = Scene.First<RagdollPlay>();
		int looked = people.IsValid() ? people.ShowRagdoll : -1;
		bool named = looked >= 0 && voices.IsValid() && looked < voices.CastNow;
		// somebody placed by hand under the crosshair: the nearest whose head or chest the view's middle is on
		int placed = -1;
		float placedFar = 14f;
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var ahead = PlanetSpace.DirectionToLocal( eye, Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ) ).Normal;
		foreach ( var figure in Scene.All<RagdollFigure>() )
		{
			if ( figure.Ragdoll >= 0 || figure.Person < 0 || figure.Person >= SyntyPeople.Count ) continue;
			var to = figure.AnchorPos + new Vector3( 0f, figure.Seated ? 0.95f : 1.25f, 0f ) - eye;
			float along = dot( to, ahead );
			if ( along > 0.3f && along < placedFar && length( to - ahead * along ) < 0.45f ) { placedFar = along; placed = figure.Person; }
		}
		// a note counter under the crosshair: what it reads
		int reads = -1, batches = 0, total = 0;
		float readsFar = 3.2f;
		foreach ( var work in Scene.All<SyntyCounter>() )
		{
			var to = work.Hopper - eye;
			float along = dot( to, ahead );
			if ( along > 0.2f && along < readsFar && length( to - ahead * along ) < 0.3f ) { readsFar = along; reads = (int)work.Shown * work.Worth; batches = work.Batches; total = work.Total; }
		}
		bool struck = shells.IsValid() && (int)Time.Tick - shells.HitTick < 9;
		float hurt = vitals.IsValid() ? MathF.Round( MathF.Max( vitals.Flash, vitals.Health < 30f ? 0.25f : 0f ) * 20f ) / 20f : 0f;
		var gun = Scene.First<SyntyGun>();
		bool armed = pack.Held >= 4 && gun.IsValid();
		float open = armed ? 9f + 16f * gun.Kick : 6f;
		float seen = armed ? 1f - gun.Aim : 0.7f;
		bool low = pack.Rounds * 4 <= (pack.Held == 5 ? 30 : 15);
		return
			<div class="hud">
				{hurt > 0f && <div class="hud-hurt" style={{ Opacity = hurt }} />}
				{vitals.IsValid() &&
					<div class="hud-vitals">
						{vitals.Health < 70f && <Vital key={0} name={Vitals[0]} value={vitals.Health} />}
						{vitals.Stamina < 60f && <Vital key={1} name={Vitals[1]} value={vitals.Stamina} />}
						{vitals.Water < 40f && <Vital key={2} name={Vitals[2]} value={vitals.Water} />}
						{vitals.Food < 40f && <Vital key={3} name={Vitals[3]} value={vitals.Food} />}
					</div>}
				<div class="hud-cross" style={{ Opacity = seen }}>
					{for ( int t = 0; t < 4; t++ )
						<Tick key={t} x={t == 0 ? -open - 9f : t == 1 ? open : -1f} y={t == 2 ? -open - 9f : t == 3 ? open : -1f} w={t < 2 ? 9f : 2f} h={t < 2 ? 2f : 9f} />}
					<div class="hud-dot" />
					{for ( int m = 0; m < (struck ? 4 : 0); m++ )
						<div key={m} class="hud-hit" style={{ Left = (m & 1) == 0 ? -13f : 9f, Top = m < 2 ? -13f : 9f }} />}
				</div>
				{armed && gun.Drawn != 0 &&
					<div class="hud-weapon">
						<span class="hud-name">{Weapons[pack.Held - 4]}</span>
						<div class="hud-ammo">
							<span class={low ? "hud-rounds hud-low" : "hud-rounds"}>{pack.Rounds}</span>
							<span class="hud-reserve">/ {pack.Reserve}</span>
						</div>
						{gun.Reloading
							? <div class="hud-bar"><div class="hud-bar-fill" style={{ Width = Length.Percent( gun.ReloadAmount * 100f ) }} /></div>
							: !pack.Fitted ? <span class="hud-hint hud-low">NO MAGAZINE</span>
							: pack.Rounds == 0 ? <span class="hud-hint hud-low">EMPTY</span>
							: <span class="hud-hint">{pack.Held == 5 ? <>AUTO</> : <>SEMI</>}</span>}
					</div>}
				{named &&
					<div class="hud-who"><span class="hud-who-name">{SyntyLines.CastName[looked]}</span></div>}
				{!named && placed >= 0 &&
					<div class="hud-who"><span class="hud-who-name">{SyntyPeople.Name[placed]}</span></div>}
				{reads >= 0 &&
					<div class="hud-who"><span class="hud-who-name">{reads:N0}   •   {batches} batches   •   {total:N0} counted</span></div>}
			</div>;
	}

	protected override void OnUpdate()
	{
		var pack = Scene.First<SyntyInventory>();
		var walker = Scene.First<FlatWalker>();
		var fx = Scene.First<SyntyEffects>();
		if ( !pack.IsValid() || pack.Open || !walker.IsValid() || walker.Mounted != 0 ) return;
		if ( fx.IsValid() && (fx.HudOff || fx.Open) ) return;
		Ui.Begin();
		if ( Gsx.Begin() ) Gsx.Mount( Render() );
		Ui.End();

		var eye = Isl.FromSbox( Camera.Main.WorldPosition );
		var gun = Scene.First<SyntyGun>();
		bool aims = pack.Held >= 4 && gun.IsValid() && gun.Aim >= 0.3f;
		bool stows = pack.Shown != 0 && (pack.ShownLoot < 12 || pack.ShownLoot == 14) && !aims;
		Stowed = clamp( Stowed + (stows ? 1f : -1f) * Time.Delta * 7f, 0f, 1f );
		if ( stows )
		{
			var on = pack.ShownAt + new Vector3( 0f, 0.55f, 0f );
			var back = eye - on;
			Hang( 21, on + back.Normal * min( back.Length * 0.6f, pack.ShownReach * 0.45f ), 190f, 0.1f, "TAB", Stowed );
		}
		var host = Scene.First<SyntyHost>();
		bool trades = pack.Counter && host.IsValid() && !aims;
		Trades = clamp( Trades + (trades ? 1f : -1f) * Time.Delta * 7f, 0f, 1f );
		if ( trades )
		{
			var on = PlanetSpace.ToWorld( host.Spot ) - new Vector3( 0f, 0.42f, 0f );
			var back = eye - on;
			Hang( 22, on + back.Normal * min( back.Length * 0.5f, 0.45f ), 96f, 0.12f, "E", Trades );
		}
	}
}
