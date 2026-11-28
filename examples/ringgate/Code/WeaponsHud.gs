// Weapons: the combat HUD of this machine's player (see Weapons.gs), over the view after lighting: the weapon picked
// with missiles and flares left, the hull, everyone's kills and deaths; in flight the seeker's ring and the lock
// diamond (missiles), the lead pipper on the ship nearest the nose (guns), hit markers round a ship you hit (white
// for the guns, orange HIT for a missile, red KILL when it goes down); and the warnings: LOCK while someone's seeker
// builds a lock on you (amber, quicker as it builds, a diamond closing in round them), LOCKED, then MISSILE with a red
// triangle on each missile coming for you (an arrow round the middle when it's off the view); a red flash round the
// edges when you are hit; shot down, who did it and when you are back. Text in Ringgate's HUD font (rg_hud.glsl).
// What it shows is gathered once a frame (GatherHud, from OnUpdate), so each pixel reads only this instance's fields.

using static Sandbox.Gpu.Glsl;

public sealed partial class Weapons
{
	// labels for rg_hud.glsl's label(): up to 4 characters per int, the first in the low byte
	const int T_GUNS = 1397642567;          // GUNS
	const int T_MSL = 5002061;              // MSL
	const int T_FLR = 5393478;              // FLR
	const int T_HULL = 1280070984;          // HULL
	const int T_LOCK = 1262702412;          // LOCK
	const int T_ED = 17477;                 // ED
	const int T_MISS = 1397967181;          // MISS
	const int T_ILE = 4541513;              // ILE
	const int T_HIT = 5523784;              // HIT
	const int T_KILL = 1280067915;          // KILL
	const int T_SHOT = 1414482003;          // SHOT
	const int T_DOWN = 1464812576;          // " DOW"
	const int T_N = 78;                     // N
	const int T_BACK = 1262698818;          // BACK
	const int T_IN = 5130528;               // " IN"
	const int T_BYP = 1344297282;           // BY P
	const int T_P = 80;                     // P
	const int T_K = 75;                     // K
	const int T_D = 68;                     // D
	const int T_BUST = 1414747458;          // BUST

	static float Line( float dist, float w ) => 1 - smoothstep( w * 0.5f, w, MathF.Abs( dist ) );

	static float Seg( Vector2 p, Vector2 a, Vector2 b, float w )
	{
		Vector2 pa = p - a;
		Vector2 ba = b - a;
		float h = MathX.Clamp( pa.Dot( ba ) / MathF.Max( ba.Dot( ba ), 1e-9f ), 0, 1 );
		return Line( (pa - ba * h).Length, w );
	}

	/// <summary>A world point on the view (Ringgate's HUD coordinates: y up, x across by the aspect), if in front.</summary>
	static bool OnView( Vector3 p, Vector3 eye, Vector3 camF, float aspect, out Vector2 s )
	{
		Vector2 sc = Render.WorldToScreen( p );
		s = new Vector2( (sc.x * 2 - 1) * aspect, sc.y * 2 - 1 );
		return (p - eye).Dot( camF ) > 0;
	}

	/// <summary>What the HUD needs, gathered once a frame (the HUD pass then reads only this instance's fields).</summary>
	void GatherHud()
	{
		float now = Rg.rgFrameClock();
		for ( int j = 0; j < 8; j++ )
		{
			HudShip[j] = Vector4.Zero;
			HudScore[j] = Vector4.Zero;
			HudMis[j] = Vector4.Zero;
		}
		HudView[0] = Vector4.Zero;
		foreach ( var s in Scene.All<Starfighter>() )
		{
			int j = s.Slot;
			if ( j < 0 || j > 7 ) continue;
			HudShip[j] = new Vector4( s.WorldPosition, s.Connected && s.Mode == 1 ? 1 : 0 );
			HudScore[j].w = s.Connected ? 1 : 0;
			if ( j != Slot ) continue;
			var cam = s.Cam;
			HudView[0] = new Vector4( cam[0].xyz, s.Connected ? s.Mode : 0 );
			HudView[1] = new Vector4( Rg.rgQuatRotate( cam[1], Vector3.Forward ), 0 );
			HudView[2] = new Vector4( cam[3].xyz.Normal, 0 );
			HudView[3] = new Vector4( cam[4].xyz.Normal, 0 );
			HudView[4] = new Vector4( s.WorldPosition, 0 );
		}
		Vector3 me = HudView[4].xyz;
		float lockOn = 0;
		float from = -1;
		float missileD = 1e30f;
		int n = 0;
		foreach ( var w in Scene.All<Weapons>() )
		{
			int j = w.Slot;
			if ( j < 0 || j > 7 ) continue;
			Vector4 life = w.Life;
			HudScore[j].x = life.z;
			HudScore[j].y = life.w;
			if ( life.y >= 0 ) HudShip[j].w = 0;
			// (blowing up: markers go where its explosion is)
			Vector4 bp = w.BoomP;
			if ( now >= bp.w && now - bp.w < 3.5f ) HudShip[j] = new Vector4( bp.xyz + w.BoomV.xyz * ((now - bp.w) * UNIT), HudShip[j].w );
			if ( j == Slot ) continue;
			Vector4 seeker = w.Seeker;
			if ( seeker.x > -0.5f && (int)(seeker.x + 0.5f) == Slot && seeker.y > lockOn )
			{
				lockOn = seeker.y;
				from = j;
			}
			var mv = w.MisV;
			var mt = w.MisT;
			var mp = w.MisP;
			for ( int k = 0; k < MISSILES; k++ )
			{
				if ( mv[k].w < 0.5f || mv[k].w > 2.5f || mt[k].x < -0.5f || (int)(mt[k].x + 0.5f) != Slot ) continue;
				missileD = MathF.Min( missileD, (mp[k].xyz - me).Length / UNIT );
				if ( n < 8 ) HudMis[n] = new Vector4( mp[k].xyz, 1 );
				n++;
			}
		}
		HudWarn = new Vector4( lockOn, missileD, from, 0 );
		GatherAudio( now );
	}

	/// <summary>The sounds' sources for OnAudio (which then reads only this instance's fields): every player's latest
	/// shot but ours, the missiles flying, the explosions and flare bursts still sounding.</summary>
	void GatherAudio( float now )
	{
		for ( int i = 0; i < 8; i++ )
		{
			AudShot[i] = new Vector4( 0, 0, 0, -100 );
			AudMis[i] = Vector4.Zero;
			AudBoom[i] = new Vector4( 0, 0, 0, -100 );
			AudBoomK[i] = 0;
			AudFlare[i] = new Vector4( 0, 0, 0, -100 );
		}
		int nm = 0, nb = 0, nf = 0;
		foreach ( var w in Scene.All<Weapons>() )
		{
			int j = w.Slot;
			if ( j < 0 || j > 7 ) continue;
			if ( j != Slot )
			{
				var bn = w.BoltN;
				var bp = w.BoltP;
				var bv = w.BoltV;
				float best = -100;
				for ( int k = 0; k < BOLTS; k++ )
				{
					if ( bn[k].w <= best || bn[k].w > now + 0.01f ) continue;
					best = bn[k].w;
					Vector3 pos = bp[k].xyz;
					if ( bv[k].w > 0.5f && bv[k].w < 1.5f ) pos -= bv[k].xyz * ((now - best) * UNIT);
					AudShot[j] = new Vector4( pos, best );
				}
			}
			var mv = w.MisV;
			var mn = w.MisN;
			var mp = w.MisP;
			var mt = w.MisT;
			for ( int k = 0; k < MISSILES; k++ )
			{
				int st = (int)(mv[k].w + 0.5f);
				if ( (st == 1 || st == 2) && nm < 8 )
					AudMis[nm++] = new Vector4( mp[k].xyz, smoothstep( MISSILE_DROP, MISSILE_DROP + 0.15f, now - mn[k].w ) );
				if ( st == 3 && now - mt[k].w < 2.5f && nb < 8 )
				{
					AudBoomK[nb] = 0;
					AudBoom[nb++] = new Vector4( mp[k].xyz, mt[k].w );
				}
			}
			Vector4 boom = w.BoomP;
			if ( now - boom.w < 3.5f && nb < 8 )
			{
				AudBoomK[nb] = j == Slot ? 2 : 1;
				AudBoom[nb++] = new Vector4( boom.xyz + w.BoomV.xyz * (MathF.Max( now - boom.w, 0 ) * UNIT), boom.w );
			}
			var fp = w.FlP;
			var fv = w.FlV;
			for ( int b = 0; b < BURSTS; b++ )
				if ( now - fp[b].w < 0.8f && nf < 8 )
					AudFlare[nf++] = new Vector4( fp[b].xyz + fv[b].xyz * (MathF.Max( now - fp[b].w, 0 ) * UNIT), fp[b].w );
		}
	}

	[Draw( After = Stage.Lighting )]
	public Color CombatHud( in ScreenPixel px )
	{
		if ( Slot != Players.Local ) return px.Color;
		int mode = (int)(HudView[0].w + 0.5f);
		if ( mode == 0 || FreeCamera() ) return px.Color;
		Vector3 eye = HudView[0].xyz;
		Vector3 camF = HudView[1].xyz;
		Vector3 shipF = HudView[2].xyz;
		Vector3 shipU = HudView[3].xyz;
		Vector3 me = HudView[4].xyz;
		float aspect = iResolution.x / iResolution.y;
		Vector2 uv = new Vector2( (px.Uv.x * 2 - 1) * aspect, px.Uv.y * 2 - 1 );
		float one = 2 / iResolution.y;
		float fp = one * MathF.Max( MathF.Round( iResolution.y / 360 ), 1 );    // the font's pixel
		float lw = one * 1.6f;
		float now = Rg.rgFrameClock();
		Vector3 col = px.Color.Rgb;

		// hit: a red flash round the edges
		float ha = now - Hurt.x;
		if ( ha >= 0 && ha < 0.6f )
		{
			float edge = smoothstep( 0.55f, 1.3f, new Vector2( uv.x / aspect, uv.y ).Length );
			col = mix( col, new Vector3( 1.2f, 0.05f, 0.03f ), edge * 0.45f * (1 - ha / 0.6f) * (0.6f + 0.4f * MathF.Min( Hurt.z / 30, 1 )) );
		}

		Vector3 amber = new Vector3( 1, 0.7f, 0.15f ) * 1.6f;
		Vector3 red = new Vector3( 1, 0.12f, 0.08f ) * 1.8f;
		Vector3 green = new Vector3( 0.35f, 1, 0.62f ) * 1.4f;
		Vector3 white = new Vector3( 1.6f );

		// everyone's kills and deaths, top right under the frame rate: P1 K 3 D 1 ...
		Vector2 sb = new Vector2( aspect - 0.06f - fp * 48, 0.8f );
		if ( uv.x > sb.x - fp * 2 && uv.y < sb.y + fp * 7 && uv.y > sb.y - fp * 64 )
		{
			int row = 0;
			for ( int j = 0; j < 8; j++ )
			{
				if ( HudScore[j].w < 0.5f ) continue;
				Vector2 at = sb - new Vector2( 0, row * fp * 8 );
				row++;
				if ( uv.y < at.y - fp || uv.y > at.y + fp * 6 ) continue;
				float c = Rg.label( uv, at, fp, T_P, 0, 0, 1 ) + Rg.number( uv, at + new Vector2( fp * 8, 0 ), fp, j + 1, 1, 0 );
				c += Rg.label( uv, at + new Vector2( fp * 12, 0 ), fp, T_K, 0, 0, 1 ) + Rg.number( uv, at + new Vector2( fp * 28, 0 ), fp, HudScore[j].x, 3, 0 );
				c += Rg.label( uv, at + new Vector2( fp * 32, 0 ), fp, T_D, 0, 0, 1 ) + Rg.number( uv, at + new Vector2( fp * 48, 0 ), fp, HudScore[j].y, 3, 0 );
				col = mix( col, j == Slot ? green : green * 0.55f, MathF.Min( c, 1 ) );
			}
		}

		// shot down: by whom, and when you are back
		if ( Life.y >= 0 )
		{
			if ( MathF.Abs( uv.x ) < fp * 40 && MathF.Abs( uv.y - 0.1f ) < fp * 40 )
			{
				float back = MathF.Max( RESPAWN_TIME - (now - Life.y), 0 );
				float c = Rg.label( uv, new Vector2( -fp * 18, 0.2f ), fp * 2, T_SHOT, T_DOWN, T_N, 9 );
				int by = (int)(BoomV.w + 0.5f);
				if ( by != Slot && by >= 0 && by < 8 )
					c += Rg.label( uv, new Vector2( -fp * 10, 0.2f - fp * 16 ), fp * 2, T_BYP, 0, 0, 4 ) + Rg.number( uv, new Vector2( fp * 10, 0.2f - fp * 16 ), fp * 2, by + 1, 1, 0 );
				c += Rg.label( uv, new Vector2( -fp * 16, 0.2f - fp * 32 ), fp * 2, T_BACK, T_IN, 0, 7 ) + Rg.number( uv, new Vector2( fp * 18, 0.2f - fp * 32 ), fp * 2, MathF.Ceiling( back ), 1, 0 );
				col = mix( col, red, MathF.Min( c, 1 ) );
			}
			return new Color( col, 1 );
		}
		if ( mode != 1 ) return new Color( col, 1 );

		// the weapon, missiles and flares left, the hull: bottom left
		Vector2 wp = new Vector2( -aspect + 0.06f, -0.78f );
		if ( uv.x < wp.x + fp * 64 && uv.y < wp.y + fp * 7 )
		{
			int pick = (int)(Arms.x + 0.5f);
			float g = Rg.label( uv, wp, fp, T_GUNS, 0, 0, 4 );
			float m = Rg.label( uv, wp + new Vector2( 0, -fp * 8 ), fp, T_MSL, 0, 0, 3 ) + Rg.number( uv, wp + new Vector2( fp * 20, -fp * 8 ), fp, Arms.y, 1, 0 );
			float bu = Rg.label( uv, wp + new Vector2( 0, -fp * 16 ), fp, T_BUST, 0, 0, 4 ) + Rg.number( uv, wp + new Vector2( fp * 20, -fp * 16 ), fp, Arms.w, 1, 0 );
			float f = Rg.label( uv, wp + new Vector2( 0, -fp * 24 ), fp, T_FLR, 0, 0, 3 ) + Rg.number( uv, wp + new Vector2( fp * 20, -fp * 24 ), fp, Arms.z, 1, 0 );
			col = mix( col, pick == 0 ? green : green * 0.45f, MathF.Min( g, 1 ) );
			col = mix( col, pick == 1 ? green : green * 0.45f, MathF.Min( m, 1 ) );
			col = mix( col, pick == 2 ? amber : green * 0.45f, MathF.Min( bu, 1 ) );
			col = mix( col, green * 0.8f, MathF.Min( f, 1 ) );
			// (a mark by the weapon picked)
			Vector2 mk = wp + new Vector2( -fp * 4, -fp * 8 * pick + fp * 2.5f );
			if ( MathF.Abs( uv.x - mk.x ) < fp * 1.2f && MathF.Abs( uv.y - mk.y ) < fp * 1.2f ) col = green;
			// the hull: a bar
			Vector2 h0 = wp + new Vector2( 0, -fp * 34 );
			float hl = Rg.label( uv, h0, fp, T_HULL, 0, 0, 4 );
			Vector2 b0 = h0 + new Vector2( fp * 20, 0 );
			float frac = Life.x / HULL;
			Vector3 hc = frac > 0.5f ? green : (frac > 0.25f ? amber : red);
			col = mix( col, hc, MathF.Min( hl, 1 ) );
			if ( uv.y > b0.y && uv.y < b0.y + fp * 5 && uv.x > b0.x && uv.x < b0.x + fp * 40 )
			{
				bool full = uv.x < b0.x + fp * 40 * frac;
				bool rim = uv.y < b0.y + one || uv.y > b0.y + fp * 5 - one || uv.x < b0.x + one || uv.x > b0.x + fp * 40 - one;
				if ( full || rim ) col = mix( col, hc, full ? 0.85f : 0.6f );
			}
		}

		Vector3 shipR = shipF.Cross( shipU ).Normal;

		// the seeker (missiles picked): its ring, and the diamond on what it holds
		if ( Arms.x > 0.5f && Arms.x < 1.5f && Arms.y >= 1 )
		{
			Vector2 cq = new Vector2( Seeker.z, Seeker.w );
			float r = mix( SEEKER_R0, SEEKER_R1, smoothstep( 0, 1, Seeker.y ) );
			Vector2 c0, c1;
			bool ok0 = OnView( eye + (shipF + shipR * cq.x + shipU * cq.y) * 1e5f, eye, camF, aspect, out c0 );
			bool ok1 = OnView( eye + (shipF + shipR * (cq.x + r) + shipU * cq.y) * 1e5f, eye, camF, aspect, out c1 );
			bool locked = Seeker.y >= 1;
			if ( ok0 && ok1 )
			{
				float R = (c1 - c0).Length;
				float ring = Line( (uv - c0).Length - R, lw );
				col = mix( col, locked ? red : (Seeker.x > -0.5f ? amber : green * 0.7f), ring );
			}
			int tgt = (int)(Seeker.x + 0.5f);
			Vector2 ts;
			if ( Seeker.x > -0.5f && tgt < 8 && OnView( HudShip[tgt].xyz, eye, camF, aspect, out ts ) )
			{
				float size = mix( 0.13f, 0.045f, Seeker.y );
				Vector2 q = uv - ts;
				float dia = Line( MathF.Abs( q.x ) + MathF.Abs( q.y ) - size, lw * 1.3f );
				col = mix( col, locked ? red : amber, dia );
				if ( locked && MathF.Abs( q.x ) < fp * 14 && MathF.Abs( q.y + size + fp * 6 ) < fp * 5 )
					col = mix( col, red, MathF.Min( Rg.label( uv, ts + new Vector2( -fp * 12, -size - fp * 9 ), fp, T_LOCK, T_ED, 0, 6 ), 1 ) );
			}
		}

		// the guns: the lead pipper on the ship nearest the nose (where to aim so the bolts meet it), and a bracket
		if ( Arms.x < 0.5f )
		{
			int best = -1;
			float bestA = 0.45f;
			for ( int j = 0; j < 8; j++ )
			{
				if ( j == Slot || HudShip[j].w < 0.5f || ShipP[j].w < 0.5f || ShipP[j].w > 1.5f ) continue;
				Vector3 rel = HudShip[j].xyz - me;
				float dist = rel.Length / UNIT;
				if ( dist > 2500 || dist < 1 ) continue;
				float a = MathF.Acos( MathX.Clamp( rel.Normal.Dot( shipF ), -1, 1 ) );
				if ( a < bestA ) { bestA = a; best = j; }
			}
			if ( best >= 0 )
			{
				Vector3 tp = HudShip[best].xyz;
				Vector3 P = (tp - me) / UNIT;
				Vector3 V = ShipV[best].xyz - ShipV[Slot].xyz;
				Vector3 aim = P + V * InterceptTime( P, V, BOLT_SPEED );
				Vector2 ps, ts;
				if ( OnView( eye + aim.Normal * 1e5f, eye, camF, aspect, out ps ) )
				{
					float pip = Line( (uv - ps).Length - 0.018f, lw ) + Line( (uv - ps).Length, lw * 1.8f );
					col = mix( col, red, MathF.Min( pip, 1 ) );
				}
				if ( OnView( tp, eye, camF, aspect, out ts ) )
				{
					// a bracket's four corners (folded into one)
					Vector2 q = new Vector2( MathF.Abs( uv.x - ts.x ), MathF.Abs( uv.y - ts.y ) );
					float bs = 0.05f;
					float br = Seg( q, new Vector2( bs, bs ), new Vector2( bs * 0.5f, bs ), lw ) + Seg( q, new Vector2( bs, bs ), new Vector2( bs, bs * 0.5f ), lw );
					col = mix( col, red, MathF.Min( br, 1 ) );
				}
			}
		}

		// your hits: a marker round the ship you hit
		{
			float age = now - HitMark.x;
			int kind = (int)(HitMark.z + 0.5f);
			float life = kind == 0 ? 0.3f : (kind == 1 ? 0.9f : 1.6f);
			int victim = (int)(HitMark.y + 0.5f);
			Vector2 vs;
			if ( age >= 0 && age < life && victim >= 0 && victim < 8 && OnView( HudShip[victim].xyz, eye, camF, aspect, out vs ) )
			{
				Vector2 q = uv - vs;
				Vector2 qa = new Vector2( MathF.Abs( q.x ), MathF.Abs( q.y ) );
				float s0 = 0.03f + age * 0.04f;
				float s1 = s0 + 0.035f;
				float x = Seg( qa, new Vector2( s0, s0 ), new Vector2( s1, s1 ), lw * 1.5f );
				Vector3 mc = kind == 0 ? white : (kind == 1 ? amber : red);
				float fade = 1 - smoothstep( life * 0.6f, life, age );
				if ( kind == 1 ) x += Rg.label( uv, vs + new Vector2( -fp * 6, s1 + fp * 3 ), fp, T_HIT, 0, 0, 3 );
				if ( kind == 2 ) x += Rg.label( uv, vs + new Vector2( -fp * 8, s1 + fp * 3 ), fp, T_KILL, 0, 0, 4 );
				col = mix( col, mc, MathF.Min( x, 1 ) * fade );
			}
		}

		// the warnings: missiles coming (a red triangle on each, an arrow round the middle for those off the view),
		// MISSILE (flashing quicker the nearer); else someone's seeker on you: LOCK (quicker as it builds), LOCKED
		float lockOn = HudWarn.x;
		float missileD = HudWarn.y;
		for ( int i = 0; i < 8; i++ )
		{
			if ( HudMis[i].w < 0.5f ) break;
			Vector3 mp = HudMis[i].xyz;
			Vector2 ms;
			if ( OnView( mp, eye, camF, aspect, out ms ) && MathF.Abs( ms.x ) < aspect && MathF.Abs( ms.y ) < 1 )
			{
				Vector2 q = uv - ms;
				if ( q.LengthSquared > 0.0025f ) continue;
				float tz = 0.03f;
				float tri = Seg( q, new Vector2( 0, tz ), new Vector2( -tz * 0.87f, -tz * 0.5f ), lw ) + Seg( q, new Vector2( -tz * 0.87f, -tz * 0.5f ), new Vector2( tz * 0.87f, -tz * 0.5f ), lw )
				          + Seg( q, new Vector2( tz * 0.87f, -tz * 0.5f ), new Vector2( 0, tz ), lw );
				col = mix( col, red, MathF.Min( tri, 1 ) );
			}
			else
			{
				Vector2 dir = Render.WorldDirToScreen( mp - eye );
				dir = dir.LengthSquared > 1e-9f ? dir.Normal : new Vector2( 0, -1 );
				Vector2 tip = dir * 0.42f;
				if ( (uv - tip).LengthSquared > 0.01f ) continue;
				Vector2 side = new Vector2( -dir.y, dir.x ) * 0.03f;
				float arr = Seg( uv, tip, tip - dir * 0.05f + side, lw * 1.4f ) + Seg( uv, tip, tip - dir * 0.05f - side, lw * 1.4f )
				          + Seg( uv, tip - dir * 0.05f + side, tip - dir * 0.05f - side, lw * 1.4f );
				col = mix( col, red, MathF.Min( arr, 1 ) );
			}
		}
		if ( MathF.Abs( uv.x ) < fp * 30 && MathF.Abs( uv.y - 0.36f ) < fp * 8 )
		{
			if ( missileD < 1e29f )
			{
				float rate = 3 + 9 * (1 - MathX.Clamp( missileD / 1200, 0, 1 ));
				float on = fract( now * rate ) < 0.55f ? 1 : 0;
				float t = Rg.label( uv, new Vector2( -fp * 14, 0.34f ), fp * 2, T_MISS, T_ILE, 0, 7 );
				col = mix( col, red, MathF.Min( t, 1 ) * on );
			}
			else if ( lockOn > 0 )
			{
				bool full = lockOn >= 1;
				float rate = 1.5f + 6 * lockOn;
				float on = full || fract( now * rate ) < 0.5f ? 1 : 0;
				float t = full ? Rg.label( uv, new Vector2( -fp * 12, 0.34f ), fp * 2, T_LOCK, T_ED, 0, 6 ) : Rg.label( uv, new Vector2( -fp * 8, 0.34f ), fp * 2, T_LOCK, 0, 0, 4 );
				col = mix( col, full ? red : amber, MathF.Min( t, 1 ) * on );
			}
		}
		int lf = (int)(HudWarn.z + 0.5f);
		Vector2 ls;
		if ( lockOn > 0 && lf >= 0 && lf < 8 && OnView( HudShip[lf].xyz, eye, camF, aspect, out ls ) )
		{
			float size = mix( 0.16f, 0.05f, lockOn );
			Vector2 q = uv - ls;
			float dia = Line( MathF.Abs( q.x ) + MathF.Abs( q.y ) - size, lw * 1.3f );
			col = mix( col, lockOn >= 1 ? red : amber, dia );
		}
		return new Color( col, 1 );
	}
}
