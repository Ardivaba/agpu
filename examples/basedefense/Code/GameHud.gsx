using static Sandbox.Gpu.Glsl;

[Title( "Game HUD" ), Category( "Base Defense" ), Icon( "dashboard" ), Order( 30 )]
public sealed class GameHud : GpuComponent
{
	const int Start = 1, Research = 2, Again = 3;
	const int WaveBegun = 1, WaveCleared = 2;
	const float BannerFade = 0.3f, Settle = 1.25f;
	const int ChipCount = 8;

	[Property] public Texture Kit { get; set; } = "textures/hud-kit.png";
	[Property, Filter( "linear" ), Wrap( "clamp" )] public Texture Print { get; set; } = "image:print-kit:2560x2048:rgba16f";

	[Local] public bool Started;
	[Local] public float Wide;
	[Local] public int Phase;
	[Local] public int Wave;
	[Local] public int Kills;
	[Local] public int Scrap;
	[Local] public float Counted;
	[Local] public int Gain;
	[Local] public float GainAt;
	[Local] public int Left;
	[Local] public int Total;
	[Local] public float LeftAt;
	[Local] public int Next;
	[Local] public bool NextBoss;
	[Local] public int Labs;
	[Local] public int Ready;
	[Local] public int Banner;
	[Local] public float BannerAt;
	[Local] public int BannerWave;
	[Local] public int BannerCount;
	[Local] public bool BannerBoss;
	[Local] public float LostAt;
	[Local] public int Hot;
	[Local] public int Want;
	[Local] public int Heard;
	[Local, Size( ChipCount )] public Vector4[] Chips;
	[Local] public int ChipNext;
	[Local] public int Deaths;
	[Local] public float StartIn;
	[Local] public int WaveShown;
	[Local] public int Best;
	[Local] public int BannerStep;
	[Local] public int LostStep;
	[Local] public float TickAt;
	[Local] public float Peril;
	[Local] public int Boosted;
	[Local] public float BoostAt;
	[Local] public float WaveAt;
	[Local] public Vector2 Warm;
	[Local] public int Warmed;
	[Local] public int Hit;
	[Local] public float HitAt;
	[Local] public bool Refused;

	[Glsl( "vec2(sgUiF_(SG_UI_SIZE), sgUiF_(SG_UI_SIZE + 1u))" )] static Vector2 View() => Vector2.Zero;

	float Lift( int id ) => Warmed == id ? Warm.x : 0f;
	float Since( int id ) => Hit == id ? Time.Now - HitAt : 9f;
	Element Sprite( int piece, float left, float top, float wide, float tall, Color tint, float see )
	{
		bool frame = piece == HudKit.OctagonFrame, panel = piece == HudKit.Panel || piece == HudKit.Header, plate = piece == HudKit.Angled, slant = piece == HudKit.Button || piece == HudKit.Tab;
		float show = see < 0.9f ? see : 1f, x = left, y = top, dots = min( min( wide, tall ) - 10f, 256f );
		return plate || slant
			? <img class="pk-img" src={Print} uv={PrintKit.At( plate ? PrintKit.Plate : PrintKit.Button )} style={{ Left = x, Top = y, Width = wide * (plate ? PrintKit.PlateWide : PrintKit.ButtonWide), Height = tall * (plate ? PrintKit.PlateTall : PrintKit.ButtonTall), Tint = tint, Opacity = show }} />
			: panel
			? <div class="pk-wrap" style={{ Left = x, Top = y, Width = wide, Height = tall, Opacity = show }}>
				{for ( int k = 0; k < 9; k++ ) <img class="pk-img" src={Print} uv={PrintKit.Nine( k % 3, k / 3 )} style={{ Left = k % 3 == 0 ? 0f : k % 3 == 1 ? 32f : wide - 32f, Top = k / 3 == 0 ? 0f : k / 3 == 1 ? 32f : tall - 32f, Width = k % 3 == 1 ? wide - 64f : 32f, Height = k / 3 == 1 ? tall - 64f : 32f, Tint = Ui.Hex( "#f4e7c6" ) }} />}
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Corner )} style={{ Left = wide - 261f, Top = tall - 261f, Width = 256f, Height = 256f, Tint = Ui.Hex( "#14233a" ), Opacity = 0.3f }} />
			</div>
			: <img class="pk-img" src={Print} uv={PrintKit.At( frame ? PrintKit.Frame : PrintKit.Node )} style={{ Left = x, Top = y, Width = wide, Height = tall, Tint = tint, Opacity = show }} />;
	}
	Element Icon( int piece, float size, Color tint ) =>
		<img src={Kit} uv={HudKit.At( piece )} style={{ Width = size, Height = size, Tint = tint }} />;

	Element WavePlate()
	{
		bool fighting = Phase == Game.Fighting;
		float punch = 1f + 0.25f * max( 1f - (Time.Now - LeftAt) / 0.2f, 0f );
		float gone = Total > 0 ? clamp( (float)Left / Total, 0f, 1f ) : 0f;
		return
			<div class="gh-wave" style={{ Left = Wide * 0.5f - 230f, Scale = Boosted == 6 ? Motion.Pop( Time.Now - BoostAt, 0.22f ) : 1f }}>
				<Sprite piece={HudKit.Angled} left={0f} top={0f} wide={460f} tall={116f} tint={Ui.Hex( "#14233a" )} see={0.9f} />
				<Icon piece={HudKit.Flag} size={52f} tint={fighting ? Ui.Hex( "#ff7a5c" ) : Ui.Hex( "#f6c12c" )} />
				<div class="gh-wave-text">
					<row class="gh-wave-row">
						<span class="gh-title">WAVE</span>
						<span class="gh-title gh-count" style={{ Scale = Motion.Pop( Time.Now - WaveAt, 0.6f ) }}>{(fighting ? Wave : Wave + 1)}</span>
						{!fighting && NextBoss && <span class="gh-tag">BOSS</span>}
					</row>
					<row class="gh-wave-row">
						<Icon piece={HudKit.Skull} size={26f} tint={fighting ? Ui.Hex( "#ff7a5c" ) : Ui.Hex( "#f4e7c6" )} />
						<span class={fighting ? "gh-num gh-warm" : "gh-num gh-pale"} style={{ Scale = fighting ? punch * (Left > 0 && Left <= 3 ? 1f + 0.16f * abs( sin( Time.Now * 5f ) ) : 1f) : 1f }}>{(fighting ? Left : Next)}</span>
						{!fighting && <span class="gh-incoming">INCOMING</span>}
						{fighting && <div class="gh-left"><div class="gh-left-fill" style={{ Width = Length.Percent( MathF.Round( gone * 100f ) ) }} /></div>}
					</row>
				</div>
			</div>;
	}

	Element ScrapPlate()
	{
		float since = Time.Now - GainAt, t = clamp( since / 0.9f, 0f, 1f ), punch = Motion.Pop( since, 0.2f );
		bool more = Gain > 0;
		return
			<div class="gh-scrap" style={{ Left = Wide - 340f, Scale = Boosted == 5 ? Motion.Pop( Time.Now - BoostAt, 0.22f ) : 1f }}>
				<Sprite piece={HudKit.Angled} left={0f} top={0f} wide={300f} tall={84f} tint={Ui.Hex( "#f4e7c6" )} see={0.9f} />
				<Icon piece={HudKit.Scrap} size={44f} tint={Ui.Hex( "#14233a" )} />
				<span class="gh-scrap-text" style={{ Scale = punch, Color = since < 0.25f ? (more ? Ui.Hex( "#2f8f4e" ) : Ui.Hex( "#d5402b" )) : Ui.Hex( "#14233a" ) }}>{MathF.Round( Counted )}</span>
				{t < 1f && Gain < 0 && <span class={more ? "gh-gain" : "gh-gain gh-loss"} style={{ Top = 74f + 54f * t * t, Scale = Motion.Pop( since, 0.3f ), Opacity = 1f - t * t * t }}>{Gain}</span>}
			</div>;
	}

	Element ResearchButton()
	{
		bool hot = Hot == Research, lab = Labs > 0;
		return
			<button class={hot ? "gh-button gh-button-hot" : "gh-button"} style={{ Left = 244f, Top = 982f, TranslateY = -3f * Lift( Research ), Scale = (1f + 0.03f * Lift( Research )) * Motion.Press( Since( Research ) ) }} onMouseEnter={() => { Hot = Research; Heard = 1; }} onMouseLeave={() => { if ( Hot == Research ) Hot = 0; }} onClick={() => Want = Research}>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = -6f * Lift( Research ), Top = 6f * Lift( Research ), Width = 214f * PrintKit.ButtonWide, Height = 58f * PrintKit.ButtonTall, Tint = Ui.Hex( "#d5402b" ), Opacity = clamp( Lift( Research ), 0f, 1f ) }} />
				<Sprite piece={HudKit.Button} left={0f} top={0f} wide={214f} tall={58f} tint={hot ? Ui.Hex( "#fff6dc" ) : Ui.Hex( "#f4e7c6" )} see={0.96f} />
				<Icon piece={lab ? HudKit.Lab : HudKit.Lock} size={28f} tint={lab ? Ui.Hex( "#14233a" ) : Ui.Hex( "#8a8676" )} />
				<span class={lab ? "gh-button-text" : "gh-button-text gh-off"}>RESEARCH</span>
				{Ready > 0 &&
					<div class="gh-badge" style={{ Scale = 1f + 0.08f * sin( Time.Now * 5f ) }}>
						<Sprite piece={HudKit.Octagon} left={0f} top={0f} wide={28f} tall={28f} tint={Ui.Hex( "#f6c12c" )} see={1f} />
						<span class="gh-badge-text">{Ready}</span>
					</div>}
			</button>;
	}

	Element StartButton()
	{
		bool hot = Hot == Start;
		float ring = fract( Time.Now / 2.2f ), grow = 1f + 0.14f * (1f - (1f - ring) * (1f - ring)), breath = hot ? 1f : 1f + 0.012f * sin( Time.Now * 2.86f );
		return
			<button class={hot ? "gh-start gh-button-hot" : "gh-start"} style={{ Left = Wide - 440f + 560f * (1f - StartIn) * (1f - StartIn), Opacity = StartIn, TranslateY = -4f * Lift( Start ), Scale = (1f + 0.03f * Lift( Start )) * Motion.Press( Since( Start ) ) * breath }} onMouseEnter={() => { Hot = Start; Heard = 1; }} onMouseLeave={() => { if ( Hot == Start ) Hot = 0; }} onClick={() => Want = Start}>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = -200f * (grow - 1f), Top = -48f * (grow - 1f), Width = 400f * PrintKit.ButtonWide * grow, Height = 96f * PrintKit.ButtonTall * grow, Tint = Ui.Hex( "#f4e7c6" ), Opacity = hot ? 0f : 0.5f * (1f - ring) * StartIn }} />
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = -6f * Lift( Start ), Top = 6f * Lift( Start ), Width = 400f * PrintKit.ButtonWide, Height = 96f * PrintKit.ButtonTall, Tint = Ui.Hex( "#f4e7c6" ), Opacity = clamp( Lift( Start ), 0f, 1f ) }} />
				<Sprite piece={HudKit.Button} left={0f} top={0f} wide={400f} tall={96f} tint={hot ? Ui.Hex( "#e8553c" ) : Ui.Hex( "#d5402b" )} see={1f} />
				<Icon piece={HudKit.Skull} size={50f} tint={Ui.Hex( "#f4e7c6" )} />
				<span class="gh-start-text">START WAVE {(Phase == Game.Fighting ? Wave : Wave + 1)}</span>
				<div class="gh-key gh-key-start" style={{ Scale = Motion.Cap( Since( Start ) ) }}><span class="gh-key-text">F</span></div>
			</button>;
	}

	float Hold() => Banner == WaveCleared ? Settle - 0.34f : BannerBoss ? 2.3f : 1.5f;

	Element WaveBanner()
	{
		float t = Time.Now - BannerAt, go = clamp( (t - Hold()) / BannerFade, 0f, 1f ), wipe = 1f - (1f - clamp( t / 0.24f, 0f, 1f )) * (1f - clamp( t / 0.24f, 0f, 1f )), away = go * go;
		float slam = clamp( (t - 0.08f) / 0.28f, 0f, 1f ), back = slam - 1f, landed = 1f + back * back * (2.6f * back + 1.6f), see = clamp( (t - 0.08f) / 0.08f, 0f, 1f ) * (1f - go);
		float tally = clamp( (t - 0.3f) / 0.55f, 0f, 1f ), counted = 1f - (1f - tally) * (1f - tally) * (1f - tally), sides = clamp( (t - 0.18f) / 0.3f, 0f, 1f ), spread = 1f - (1f - sides) * (1f - sides);
		bool begun = Banner == WaveBegun, boss = begun && BannerBoss;
		if ( Motion.Still() ) { wipe = 1f; landed = 1f; counted = 1f; spread = 1f; away = 0f; }
		var plate = boss ? Ui.Hex( "#d5402b" ) : begun ? Ui.Hex( "#14233a" ) : Ui.Hex( "#f4e7c6" );
		var under = boss ? Ui.Hex( "#14233a" ) : begun ? Ui.Hex( "#d5402b" ) : Ui.Hex( "#f6c12c" );
		var ink = begun ? Ui.Hex( "#f4e7c6" ) : Ui.Hex( "#14233a" );
		return
			<div class="gh-banner" style={{ Left = Wide * 0.5f - 500f, TranslateX = boss ? Motion.Shake( t - 0.3f ) * 1.6f : 0f }}>
				{boss && <div class="gh-alarm" style={{ Left = 500f - Wide * 0.5f, Width = Wide, Opacity = 0.2f * abs( sin( t * 5.5f ) ) * (1f - go) * clamp( 2f - t, 0f, 1f ) }} />}
				<div class="pk-wrap" style={{ Left = 20f + 980f * away, Top = 0f, Width = 980f * wipe * (1f - away), Height = 240f }}>
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Plate )} style={{ Left = 16f - 980f * away, Top = 36f, Width = 900f * PrintKit.PlateWide, Height = 184f * PrintKit.PlateTall, Tint = under }} />
					<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Plate )} style={{ Left = 30f - 980f * away, Top = 18f, Width = 900f * PrintKit.PlateWide, Height = 184f * PrintKit.PlateTall, Tint = plate }} />
				</div>
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Slashes )} style={{ Left = 110f - 90f * (1f - spread), Top = 76f, Width = 120f, Height = 64f, Tint = under, Opacity = begun ? spread * (1f - go) : 0f }} />
				<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Slashes )} style={{ Left = 770f + 90f * (1f - spread), Top = 76f, Width = 120f, Height = 64f, Tint = under, Opacity = begun ? spread * (1f - go) : 0f }} />
				<span class="gh-banner-title" style={{ Color = ink, Opacity = see, Scale = 1.8f - 0.8f * landed }}>{(begun ? $"WAVE {BannerWave}" : $"WAVE {BannerWave} CLEARED")}</span>
				<row class="gh-banner-row" style={{ Opacity = clamp( (t - 0.26f) / 0.12f, 0f, 1f ) * (1f - go) }}>
					<Icon piece={begun ? HudKit.Skull : HudKit.Scrap} size={36f} tint={boss ? Ui.Hex( "#14233a" ) : begun ? Ui.Hex( "#f6c12c" ) : Ui.Hex( "#14233a" )} />
					<span class={boss ? "gh-banner-sub gh-ink" : begun ? "gh-banner-sub gh-amber" : "gh-banner-sub gh-ink"} style={{ Scale = begun ? 1f : Motion.Pop( t - 0.85f, 0.25f ) }}>{(begun ? "" : "+")}{(begun ? BannerCount : (int)MathF.Round( BannerCount * counted ))}</span>
					{boss && <span class="gh-tag gh-tag-big gh-tag-ink">BOSS</span>}
				</row>
			</div>;
	}

	[Message] public void Boost( int path ) { Boosted = path + 1; BoostAt = Time.Now + 0.85f; }

	[Message] public void Fly( Vector3 from, int scrap )
	{
		var rot = Camera.Main.WorldRotation;
		var off = from - Isl.FromSbox( Camera.Main.WorldPosition );
		float deep = max( dot( off, Isl.DirFromSbox( rot.Forward ).Normal ), 0.1f ) * MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		var spot = new Vector2( 0.5f + 0.5f * dot( off, Isl.DirFromSbox( rot.Right ).Normal ) / (deep * max( Wide, 1f ) / 1080f), 0.5f - 0.5f * dot( off, Isl.DirFromSbox( rot.Up ).Normal ) / deep );
		Chips[ChipNext] = new Vector4( clamp( spot.x, 0.04f, 0.96f ) * Wide, clamp( spot.y, 0.16f, 0.9f ) * 1080f, scrap, Time.Now );
		ChipNext = (ChipNext + 1) % ChipCount;
	}

	Element Chip( int k )
	{
		var chip = Chips[k];
		float t = Time.Now - chip.w, rise = clamp( t / 0.2f, 0f, 1f ), back = rise - 1f, pop = 1f + back * back * (2.6f * back + 1.6f), fly = clamp( (t - 0.34f) / 0.42f, 0f, 1f ), pull = fly * fly;
		float x = mix( chip.x, Wide - 180f, pull ), y = mix( chip.y - 36f * pop, 62f, pull ) - 70f * sin( fly * 3.14159f ) * (1f - pull);
		return
			<row class="gh-chip" style={{ Left = x - 70f, Top = y - 20f, Scale = pop * (1f - 0.35f * pull), Opacity = 1f - pull * pull * pull }}>
				<Icon piece={HudKit.Scrap} size={32f} tint={Ui.Hex( "#f6c12c" )} />
				<span class="gh-chip-text">+{(int)chip.z}</span>
			</row>;
	}

	Element Hurt()
	{
		float beat = Peril * (0.3f + 0.3f * sin( Time.Now * (4f + 5f * Peril) ));
		var at = PrintKit.At( PrintKit.Corner );
		return
			<>
				<img class="pk-img" src={Print} uv={at} style={{ Left = Wide - 440f, Top = 640f, Width = 440f, Height = 440f, Tint = Ui.Hex( "#d5402b" ), Opacity = beat }} />
				<img class="pk-img" src={Print} uv={new Vector4( at.z, at.y, at.x, at.w )} style={{ Left = 0f, Top = 640f, Width = 440f, Height = 440f, Tint = Ui.Hex( "#d5402b" ), Opacity = beat }} />
				<img class="pk-img" src={Print} uv={new Vector4( at.x, at.w, at.z, at.y )} style={{ Left = Wide - 440f, Top = 0f, Width = 440f, Height = 440f, Tint = Ui.Hex( "#d5402b" ), Opacity = beat }} />
				<img class="pk-img" src={Print} uv={new Vector4( at.z, at.w, at.x, at.y )} style={{ Left = 0f, Top = 0f, Width = 440f, Height = 440f, Tint = Ui.Hex( "#d5402b" ), Opacity = beat }} />
			</>;
	}

	Element LostScreen()
	{
		float t = Time.Now - LostAt, see = clamp( t / 0.5f, 0f, 1f ), land = (t - 0.4f) / 0.3f, come = clamp( land * 3f, 0f, 1f );
		float waves = clamp( (t - 1.05f) / 0.5f, 0f, 1f ), dead = clamp( (t - 1.4f) / 0.6f, 0f, 1f ), last = (t - 1.8f) / 0.3f;
		bool hot = Hot == Again, best = Best > 0 && Wave > Best;
		return
			<div class="gh-lost" style={{ Width = Wide, Opacity = see }}>
				<div class="gh-alarm" style={{ Left = 0f, Top = 0f, Width = Wide, Opacity = 0.45f * (1f - clamp( t / 0.6f, 0f, 1f )) }} />
				<div class="gh-lost-card" style={{ Left = Wide * 0.5f - 400f, Opacity = come, Scale = 1.6f - 0.6f * Motion.Back( land ), TranslateX = Motion.Shake( t - 0.62f ) * 1.5f }}>
					<Sprite piece={HudKit.Panel} left={0f} top={0f} wide={800f} tall={520f} tint={Ui.Hex( "#170f0d" )} see={0.97f} />
					<div class="gh-lost-icon" style={{ Scale = 1f + 1.2f * (1f - Motion.Back( (t - 0.7f) / 0.24f )), Opacity = clamp( (t - 0.7f) / 0.08f, 0f, 1f ) }}>
						<Sprite piece={HudKit.Octagon} left={0f} top={0f} wide={140f} tall={140f} tint={Ui.Hex( "#d5402b" )} see={1f} />
						<Icon piece={HudKit.Skull} size={76f} tint={Ui.Hex( "#f4e7c6" )} />
					</div>
					<span class="gh-lost-title" style={{ Opacity = clamp( (t - 0.85f) / 0.12f, 0f, 1f ), Scale = 1f + 0.5f * (1f - Motion.Back( (t - 0.85f) / 0.24f )) }}>STRONGHOLD LOST</span>
					<row class="gh-lost-stats" style={{ Opacity = clamp( (t - 1.05f) / 0.15f, 0f, 1f ) }}>
						<Icon piece={HudKit.Flag} size={34f} tint={Ui.Hex( "#14233a" )} />
						<span class="gh-lost-num" style={{ Scale = Motion.Pop( t - 1.55f, 0.3f ) }}>WAVE {(int)MathF.Round( Wave * (1f - (1f - waves) * (1f - waves)) )}</span>
						{best && t > 1.6f && <span class="gh-tag gh-tag-big gh-tag-gold" style={{ Scale = 1f + 1.4f * (1f - Motion.Back( (t - 1.6f) / 0.22f )) }}>BEST</span>}
						<Icon piece={HudKit.Skull} size={34f} tint={Ui.Hex( "#14233a" )} />
						<span class="gh-lost-num" style={{ Scale = Motion.Pop( t - 2f, 0.3f ) }}>{(int)MathF.Round( Kills * (1f - (1f - dead) * (1f - dead)) )}</span>
					</row>
					<button class={hot ? "gh-again gh-button-hot" : "gh-again"} style={{ TranslateY = -4f * Lift( Again ) + 30f * (1f - Motion.Back( last )), Opacity = clamp( last * 3f, 0f, 1f ), Scale = (1f + 0.03f * Lift( Again )) * Motion.Press( Since( Again ) ) * (hot || t < 2.4f ? 1f : 1f + 0.02f * sin( t * 3.4f )) }} onMouseEnter={() => { Hot = Again; Heard = 1; }} onMouseLeave={() => { if ( Hot == Again ) Hot = 0; }} onClick={() => Want = Again}>
						<img class="pk-img" src={Print} uv={PrintKit.At( PrintKit.Button )} style={{ Left = -6f * Lift( Again ), Top = 6f * Lift( Again ), Width = 360f * PrintKit.ButtonWide, Height = 86f * PrintKit.ButtonTall, Tint = Ui.Hex( "#14233a" ), Opacity = clamp( Lift( Again ), 0f, 1f ) }} />
						<Sprite piece={HudKit.Button} left={0f} top={0f} wide={360f} tall={86f} tint={hot ? Ui.Hex( "#e8553c" ) : Ui.Hex( "#d5402b" )} see={1f} />
						<span class="gh-start-text">RESTART</span>
						<div class="gh-key gh-key-again" style={{ Scale = Motion.Cap( Since( Again ) ) }}><span class="gh-key-text">R</span></div>
					</button>
				</div>
			</div>;
	}

	Element Hud( bool covered )
	{
		bool banner = Banner != 0 && Time.Now - BannerAt < Hold() + BannerFade;
		return
			<div class="gh-hud">
				{Phase != Game.Lost && !covered && <WavePlate />}
				{Phase != Game.Lost && !covered && <ScrapPlate />}
				{Phase != Game.Lost && !covered && <ResearchButton />}
				{Phase != Game.Lost && StartIn > 0f && !covered && <StartButton />}
				{for ( int k = 0; k < ChipCount; k++ ) if ( Time.Now - Chips[k].w < 0.76f && Phase != Game.Lost && !Motion.Still() ) <Chip k={k} />}
				{Peril > 0.01f && Phase == Game.Fighting && <Hurt />}
				{banner && Phase != Game.Lost && <WaveBanner />}
				{Phase == Game.Lost && <LostScreen />}
			</div>;
	}

	[Local] public int Inked;
	[Local] public int Pressings;

	[Kernel( Threads = PrintKit.Texels, Local = 256, Stage = KernelStage.Frame, Count = nameof( Inked ) )]
	void Press( uint id )
	{
		int x = (int)(id % (uint)PrintKit.W), y = (int)(id / (uint)PrintKit.W);
		Print.Store( new Vector2Int( x, y ), PrintKit.Texel( x, y ) );
	}

	protected override void OnUpdate()
	{
		Inked = Pressings < 12 ? PrintKit.Texels : 0;
		Pressings++;
		float now = Time.Now, dt = min( Time.Delta, 0.05f );
		var game = Scene.First<Game>();
		if ( !game.IsValid() || !game.Started ) return;
		var horde = Scene.First<Horde>();
		var fort = Scene.First<Stronghold>();
		var tree = Scene.First<TechTree>();
		var fx = Scene.First<SyntyEffects>();
		if ( !Started ) { Started = true; Phase = game.Phase; Scrap = game.Scrap; Counted = Scrap; Best = game.SavedBest; GainAt = -10f; BannerAt = -10f; LeftAt = -10f; WaveAt = -10f; StartIn = 1f; for ( int k = 0; k < ChipCount; k++ ) Chips[k] = new Vector4( 0f, 0f, 0f, -10f ); }

		Wave = game.Wave; Kills = game.Kills;
		if ( game.Phase != Phase )
		{
			if ( game.Phase == Game.Fighting )
			{
				Banner = WaveBegun; BannerAt = now; BannerStep = 0; BannerWave = Wave; BannerCount = Horde.Count( Wave ); BannerBoss = Horde.BossWave( Wave );
			}
			else if ( game.Phase == Game.Building && Phase == Game.Fighting )
			{
				int pay = Tech.Drop( game.Tech[Tech.SupplyDrop] ) + Tech.Interest( game.Tech[Tech.Stockpile], game.Scrap );
				if ( pay > 0 ) game.Earn( pay );
				Banner = WaveCleared; BannerAt = now; BannerStep = 0; BannerWave = Wave; BannerCount = pay + Horde.Bonus( Wave ); BannerBoss = false;
			}
			else if ( game.Phase == Game.Lost ) { LostAt = now; LostStep = 0; Hot = 0; }
			if ( Phase == Game.Lost && Wave > Best ) Best = Wave;
			Phase = game.Phase;
		}
		int deaths = horde.IsValid() ? horde.Deaths : 0;
		if ( deaths != Deaths && game.Scrap > Scrap && horde.IsValid() )
		{
			Fly( new Vector3( horde.LastDeath.x, horde.LastDeath.y + 1.4f, horde.LastDeath.z ), game.Scrap - Scrap );
		}
		Deaths = deaths;
		bool settling = Banner == WaveCleared && now - BannerAt < Settle;
		StartIn = clamp( StartIn + (Phase == Game.Building && !settling ? dt : -dt) * 4.5f, 0f, 1f );
		if ( game.Scrap != Scrap ) { Gain = game.Scrap - Scrap; GainAt = now; Scrap = game.Scrap; }
		Counted = abs( Scrap - Counted ) < 0.6f ? Scrap : mix( Counted, (float)Scrap, 1f - exp( -9f * dt ) );
		float whole = fort.IsValid() ? clamp( fort.Hp[Stronghold.Core] / max( fort.MaxHp( Stronghold.Core ), 1f ), 0f, 1f ) : 1f;
		Peril = mix( Peril, clamp( (0.45f - whole) / 0.4f, 0f, 1f ), 1f - exp( -5f * dt ) );
		float told = now - BannerAt, fell = now - LostAt;
		if ( Banner != 0 && Phase != Game.Lost )
		{
			bool alarm = Banner == WaveBegun && BannerBoss;
			if ( BannerStep == 0 ) { BannerStep = 1; Sfx.Flat( BaseSounds.Scrape, 0.5f, Banner == WaveCleared ? 1.15f : 1f ); if ( alarm ) Sfx.Flat( BaseSounds.Klaxon, 0.7f, 1f ); }
			if ( BannerStep == 1 && told > 0.3f ) { BannerStep = 2; Sfx.Flat( BaseSounds.Stamp + Wave % BaseSounds.StampCount, 0.9f, alarm ? 0.8f : 1f ); }
			if ( Banner == WaveCleared && told > 0.3f && told < 0.85f && now - TickAt > 0.07f ) { TickAt = now; Sfx.Flat( BaseSounds.Tally, 0.3f, 1f + told * 0.6f ); }
		}
		if ( Phase == Game.Lost )
		{
			if ( LostStep == 0 && fell > 0.62f ) { LostStep = 1; Sfx.Flat( BaseSounds.Stamp, 1f, 0.72f ); }
			if ( LostStep == 1 && fell > 0.88f ) { LostStep = 2; Sfx.Flat( BaseSounds.Stamp + 1 % BaseSounds.StampCount, 0.6f, 1f ); }
			if ( fell > 1.05f && fell < 2f && (Wave > 0 || Kills > 0) && now - TickAt > 0.08f ) { TickAt = now; Sfx.Flat( BaseSounds.Tally, 0.3f, 0.9f + fell * 0.3f ); }
		}
		int shown = Phase == Game.Fighting ? Wave : Wave + 1;
		if ( shown != WaveShown ) { if ( WaveShown != 0 ) WaveAt = now; WaveShown = shown; }
		int left = horde.IsValid() ? horde.Left : 0;
		if ( left != Left ) { Left = left; LeftAt = now; }
		Total = horde.IsValid() ? horde.Total : 0;
		Next = Horde.Count( Wave + 1 ); NextBoss = Horde.BossWave( Wave + 1 );

		Labs = fort.IsValid() ? fort.Rooms( Stronghold.Lab ) : 1;
		Ready = 0;
		for ( int n = 0; n < Loop.Rolled( Tech.Nodes ); n++ )
		{
			int id = Tech.Ids[n], level = game.Tech[id], needs = Tech.Needs[id];
			if ( Labs > 0 && level < Tech.Max[id] && (needs < 0 || game.Tech[needs] >= Tech.NeedsLevel[id]) && Tech.Cost( id, level, Labs ) <= Scrap ) Ready++;
		}

		if ( Hot != 0 && Hot != Warmed ) { Warmed = Hot; Warm = Vector2.Zero; }
		Warm = Motion.Spring( Warm, Hot != 0 && Hot == Warmed ? 1f : 0f, dt );
		var ranks = Scene.First<RankTree>();
		var deal = Scene.First<Cards>();
		bool covered = (tree.IsValid() && tree.Open) || (fx.IsValid() && fx.Open) || (ranks.IsValid() && ranks.Open) || (deal.IsValid() && deal.Pending);
		if ( covered ) Hot = 0;
		if ( !(fx.IsValid() && fx.Open) )
		{
			Ui.Begin();
			var view = View();
			Wide = view.y > 1f ? 1080f * view.x / view.y : 1920f;
			if ( Gsx.Begin() ) Gsx.Mount( Hud( covered ) );
			Ui.End();
		}

		if ( Heard != 0 ) { Heard = 0; Sfx.Flat( BaseSounds.Hover, 0.25f, 1f ); }
		if ( !covered && Phase == Game.Building && !settling && sgKeyPressed( 70 ) > 0.5f ) Want = Start;
		if ( Phase == Game.Lost && now - LostAt > 0.9f && sgKeyPressed( 82 ) > 0.5f ) Want = Again;
		if ( Want == Start && Phase == Game.Building && !settling && horde.IsValid() ) { horde.StartWave(); Hot = 0; Sfx.Flat( BaseSounds.Select, 0.8f, 1f ); }
		else if ( Want == Research && tree.IsValid() ) tree.Toggle();
		else if ( Want == Again && Phase == Game.Lost ) { game.Restart(); Hot = 0; Banner = 0; Sfx.Flat( BaseSounds.Select, 0.8f, 1f ); }
		if ( Want != 0 ) { Hit = Want; HitAt = now; }
		Want = 0;
	}
}
