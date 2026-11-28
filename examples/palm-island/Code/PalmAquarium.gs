using static Sandbox.Gpu.Glsl;

/// <summary>
/// The fish of one of the casino's aquariums. The GameObject's mesh is all of them (tools/aquarium.mjs: every fish at
/// rest in a cell of its own of a grid that fills the water, RestMin, RestCell, RestAcross by RestUp a layer, nose
/// along +Z); the vertex stage finds a vertex's fish by the cell it is modelled in and puts it where that fish is,
/// turned the way it swims, its body bent by its tail's beat and by its turning.
///
/// They know their tank. Field holds what is in it (the same file's first rows: for every 25 mm cell the distance to
/// the nearest of the rocks, the corals, the plants, the sand, the glass and the surface, below zero inside them, and
/// the way out): a fish feels what is at its place and what is a little ahead of its nose, turns along whatever it
/// would meet and is never let into it. Under the field are the tank's places (PlacesRow: open water, spots by the
/// decoration with the way to face it, low spots by the rocks, those under cover first, and spots on the sand) and
/// this tank's fish (Roster: sort, nose to tail, pace, school; then girth, how quickly it turns, and half its height).
///
/// By sort: a school keeps together and goes from one stretch of open water to the next; a cruiser laps the tank; a
/// hoverer goes from one piece of decoration to another and hangs before it, nose to it; a lurker keeps low by the
/// rocks and under the arch; a rester lies on the sand and shifts now and then. Small fish give the big ones room.
///
/// And they know who is outside. Somebody standing at the glass is come to and looked at (the schools drift over, a
/// hoverer hangs in front of them). A shot near by, or somebody running up to the glass, frightens them: they dart
/// from it, the lurkers to their cover, and gather again when it is over.
///
/// All of it in the tank's own metres from its corner (Origin, the island's), the tank not turned.
/// </summary>
[Title( "Palm aquarium" ), Category( "Palm Island" ), Icon( "set_meal" ), Order( 31 )]
public sealed class PalmAquarium : GpuComponent
{
	[Property] public DataTexture Field { get; set; } = "nav/aquarium.bin";
	[Property] public Vector3 Origin { get; set; }
	[Property] public Vector3 FieldMin { get; set; }
	[Property] public float Cell { get; set; } = 0.025f;
	[Property] public int Nx { get; set; } = 2;
	[Property] public int Ny { get; set; } = 2;
	[Property] public int Nz { get; set; } = 2;
	[Property] public int Columns { get; set; } = 8;
	[Property] public int PlacesRow { get; set; }
	[Property] public int Open { get; set; } = 1;
	[Property] public int Hover { get; set; } = 1;
	[Property] public int Lurk { get; set; } = 1;
	[Property] public int Rest { get; set; } = 1;
	[Property] public int Roster { get; set; }
	[Property] public int Count { get; set; }
	[Property] public int Schools { get; set; }
	[Property] public Vector3 WaterMin { get; set; }
	[Property] public Vector3 WaterMax { get; set; }
	[Property] public Vector3 RestMin { get; set; }
	[Property] public Vector3 RestCell { get; set; } = new Vector3( 1f, 1f, 1f );
	[Property] public int RestAcross { get; set; } = 4;
	[Property] public int RestUp { get; set; } = 2;
	[Property] public int Seed { get; set; } = 1;
	/// <summary>How near the glass somebody is noticed (metres), and how near a shot frightens.</summary>
	[Property] public float Notices { get; set; } = 1.9f;
	[Property] public float Hears { get; set; } = 22f;

	/// <summary>Where each fish is (xyz) and where its tail's beat has got to (w, radians).</summary>
	[Local, Size( 32 )] public Vector4[] At;
	/// <summary>The way each fish points (xyz, unit) and how hard it is turning (w: -1 to its left .. 1 to its right).</summary>
	[Local, Size( 32 )] public Vector4[] Way;
	/// <summary>Where each loner is going (xyz) and the way it faces once there (w, radians about +Y from +Z).</summary>
	[Local, Size( 32 )] public Vector4[] Goal;
	[Local, Size( 32 )] public Vector4[] Trait;
	[Local, Size( 32 )] public Vector4[] Build;
	[Local, Size( 32 )] public float[] Pace;
	[Local, Size( 32 )] public int[] Until;
	[Local, Size( 32 )] public int[] Staying;
	[Local, Size( 4 )] public Vector4[] SchoolAt;
	[Local, Size( 4 )] public Vector4[] SchoolWay;
	[Local, Size( 4 )] public Vector4[] SchoolGoal;
	[Local, Size( 4 )] public int[] SchoolUntil;
	[Local] public int Begun;
	[Local] public int FrightUntil;
	[Local] public Vector3 FrightFrom;
	[Local] public int ShotsHeard;
	[Local] public Vector3 EyeWas;

	Vector4 Texel( int x, int y, int z ) => Field.Load( (y % Columns) * Nx + x, (y / Columns) * Nz + z );

	/// <summary>What is round a place of the tank: the way out of whatever is nearest (xyz) and how far off it is (w, metres; below zero inside it).</summary>
	Vector4 Sense( Vector3 p )
	{
		var g = clamp( (p - FieldMin) / Cell - new Vector3( 0.5f, 0.5f, 0.5f ), new Vector3( 0f, 0f, 0f ), new Vector3( Nx - 1.001f, Ny - 1.001f, Nz - 1.001f ) );
		int x = (int)g.x, y = (int)g.y, z = (int)g.z;
		float fx = g.x - x, fy = g.y - y, fz = g.z - z;
		var low = mix( mix( Texel( x, y, z ), Texel( x + 1, y, z ), fx ), mix( Texel( x, y, z + 1 ), Texel( x + 1, y, z + 1 ), fx ), fz );
		var high = mix( mix( Texel( x, y + 1, z ), Texel( x + 1, y + 1, z ), fx ), mix( Texel( x, y + 1, z + 1 ), Texel( x + 1, y + 1, z + 1 ), fx ), fz );
		var s = mix( low, high, fy );
		var way = new Vector3( s.x, s.y, s.z );
		float l = length( way );
		way = l > 0.001f ? way / l : new Vector3( 0f, 1f, 0f );
		return new Vector4( way.x, way.y, way.z, s.w );
	}

	float Roll( int who, int when, int what ) => Random.Float( Random.Hash( Seed * 7919 + who * 131 + what * 17, when ) );

	protected override void OnUpdate()
	{
		var fx = Scene.First<SyntyEffects>();
		GameObject.Visible = !(fx.IsValid() && fx.FishOff);
	}

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		var eye = Isl.FromSbox( Camera.Main.WorldPosition ) - Origin;
		var up = new Vector3( 0f, 1f, 0f );
		if ( Begun == 0 )
		{
			for ( int k = 0; k < Count; k++ )
			{
				Trait[k] = Field.Load( k, Roster );
				Build[k] = Field.Load( k, Roster + 1 );
				int sort = (int)Trait[k].x;
				var start = sort == 2 ? Field.Load( (k * 7 + Seed) % Hover, PlacesRow + 1 ) : sort == 3 ? Field.Load( (k * 3 + Seed) % Lurk, PlacesRow + 2 )
					: sort == 4 ? Field.Load( (k * 5 + Seed) % Rest, PlacesRow + 3 ) : Field.Load( ((sort == 0 ? (int)Trait[k].w * 11 : k * 13) + Seed) % Open, PlacesRow );
				var nudge = sort == 0 ? Random.InSphere( Seed * 31 + k ) * 0.12f : new Vector3( 0f, 0f, 0f );
				float yaw = Roll( k, 0, 1 ) * 6.2831853f;
				At[k] = new Vector4( start.x + nudge.x, start.y + nudge.y * 0.5f, start.z + nudge.z, Roll( k, 0, 2 ) * 6.2831853f );
				Way[k] = new Vector4( sin( yaw ), 0f, cos( yaw ), 0f );
				Goal[k] = start;
				Staying[k] = sort >= 2 ? 1 : 0;
				Until[k] = tick + (int)(Roll( k, 0, 3 ) * 6f / dt);
				Pace[k] = 0f;
			}
			for ( int s = 0; s < 4; s++ ) { SchoolGoal[s] = Field.Load( (s * 11 + Seed) % Open, PlacesRow ); SchoolUntil[s] = tick + (int)((3f + 4f * Roll( s, 0, 4 )) / dt); }
			EyeWas = eye;
			foreach ( var gun in Scene.All<SyntyGun>() ) ShotsHeard += gun.ShotSeq;
			Begun = 1;
		}
		var middle = (WaterMin + WaterMax) * 0.5f;
		if ( length( eye - middle ) > 40f ) { EyeWas = eye; return; }

		// who is outside: how far from the water, and the place in it nearest to them
		var nearest = clamp( eye, WaterMin, WaterMax );
		float gap = length( eye - nearest );
		bool watched = gap < Notices && gap > 0.02f;
		var visit = clamp( new Vector3( eye.x, eye.y - 0.12f, eye.z ), WaterMin + new Vector3( 0.22f, 0.25f, 0.16f ), WaterMax - new Vector3( 0.22f, 0.16f, 0.16f ) );
		var eyeFlat = new Vector3( eye.x - visit.x, 0f, eye.z - visit.z );
		float visitYaw = atan( eyeFlat.x, eyeFlat.z );

		// what frightens: a shot near by, somebody running up to the glass
		int shots = 0;
		var shotAt = eye;
		foreach ( var gun in Scene.All<SyntyGun>() ) { shots += gun.ShotSeq; shotAt = gun.MuzzleAt - Origin; }
		if ( shots != ShotsHeard )
		{
			ShotsHeard = shots;
			if ( length( shotAt - middle ) < Hears ) { FrightUntil = tick + (int)(2.6f / dt); FrightFrom = shotAt; }
		}
		if ( gap < 1.1f && length( eye - EyeWas ) / dt > 3.4f && tick >= FrightUntil ) { FrightUntil = tick + (int)(1.3f / dt); FrightFrom = eye; }
		EyeWas = eye;
		bool fright = tick < FrightUntil;

		// the schools: where each is, the way it heads, where it goes next
		for ( int s = 0; s < 4; s++ ) { SchoolAt[s] = new Vector4( 0f, 0f, 0f, 0f ); SchoolWay[s] = new Vector4( 0f, 0f, 0f, 0f ); }
		for ( int k = 0; k < Count; k++ )
		{
			if ( (int)Trait[k].x != 0 ) continue;
			int s = clamp( (int)Trait[k].w, 0, 3 );
			SchoolAt[s] += new Vector4( At[k].x, At[k].y, At[k].z, 1f );
			SchoolWay[s] += new Vector4( Way[k].x, Way[k].y, Way[k].z, 0f );
		}
		for ( int s = 0; s < Schools && s < 4; s++ )
		{
			if ( SchoolAt[s].w < 0.5f ) continue;
			SchoolAt[s] = new Vector4( SchoolAt[s].x / SchoolAt[s].w, SchoolAt[s].y / SchoolAt[s].w, SchoolAt[s].z / SchoolAt[s].w, SchoolAt[s].w );
			var centre = new Vector3( SchoolAt[s].x, SchoolAt[s].y, SchoolAt[s].z );
			var to = new Vector3( SchoolGoal[s].x, SchoolGoal[s].y, SchoolGoal[s].z ) - centre;
			if ( length( to ) < 0.2f ) SchoolUntil[s] = min( SchoolUntil[s], tick + (int)(1.2f / dt) );
			if ( tick < SchoolUntil[s] ) continue;
			if ( watched && Roll( s, tick, 5 ) < 0.45f )
			{
				SchoolGoal[s] = new Vector4( visit.x + (Roll( s, tick, 6 ) - 0.5f) * 0.5f, visit.y + (Roll( s, tick, 7 ) - 0.5f) * 0.2f, visit.z, 0f );
				SchoolUntil[s] = tick + (int)((5f + 4f * Roll( s, tick, 8 )) / dt);
			}
			else
			{
				SchoolGoal[s] = Field.Load( Random.Int( Random.Hash( Seed * 13 + s, tick ), 0, Open ), PlacesRow );
				SchoolUntil[s] = tick + (int)((7f + 8f * Roll( s, tick, 8 )) / dt);
			}
		}

		for ( int k = 0; k < Count; k++ )
		{
			int sort = (int)Trait[k].x;
			float len = Trait[k].y, cruise = Trait[k].z, girth = Build[k].x, turns = Build[k].y;
			var p = new Vector3( At[k].x, At[k].y, At[k].z );
			var dir = new Vector3( Way[k].x, Way[k].y, Way[k].z );
			float pace = Pace[k], top = cruise;
			var want = new Vector3( 0f, 0f, 0f );
			var face = dir;
			bool still = false;

			if ( fright && sort != 4 )
			{
				// away from it, each a little its own way; the lurkers to their cover
				var from = p - FrightFrom;
				from = new Vector3( from.x, from.y * 0.3f, from.z );
				var own = Random.Direction( Seed * 53 + k * 7 + FrightUntil );
				if ( sort == 3 ) { var cover = Field.Load( (k * 3 + Seed) % min( Lurk, 8 ), PlacesRow + 2 ); from = new Vector3( cover.x, cover.y, cover.z ) - p; own *= 0.1f; }
				top = cruise * (sort == 0 ? 3.6f : 2.6f);
				want = normalize( normalize( from + new Vector3( 0.001f, 0f, 0f ) ) + own * 0.45f ) * top;
				turns *= 2.6f;
				Staying[k] = 0;
				Until[k] = min( Until[k], FrightUntil );
			}
			else if ( sort == 0 )
			{
				int s = clamp( (int)Trait[k].w, 0, 3 );
				// its own place in the school, going slowly round its middle so that the school breathes
				float round = At[k].w * 0.02f + k * 2.399f, wide = 0.07f + 0.13f * Roll( k, 0, 9 );
				var place = new Vector3( SchoolGoal[s].x + cos( round ) * wide, SchoolGoal[s].y + (Roll( k, 0, 10 ) - 0.5f) * 0.16f, SchoolGoal[s].z + sin( round ) * wide * 0.8f );
				var to = place - p;
				float far = length( to );
				want = to / max( far, 0.001f ) * cruise * clamp( far / 0.3f, 0.3f, 1.25f );
				// with the others: toward their middle when it has strayed, and the way they head
				var centre = new Vector3( SchoolAt[s].x, SchoolAt[s].y, SchoolAt[s].z ) - p;
				want += centre * (length( centre ) > 0.3f ? 0.5f : 0.12f);
				want += normalize( new Vector3( SchoolWay[s].x, SchoolWay[s].y, SchoolWay[s].z ) + dir * 0.01f ) * cruise * 0.3f;
				top = cruise * 1.35f;
			}
			else
			{
				var goal = new Vector3( Goal[k].x, Goal[k].y, Goal[k].z );
				var to = goal - p;
				float far = length( to );
				if ( Staying[k] != 0 )
				{
					still = true;
					face = new Vector3( sin( Goal[k].w ), sort == 2 ? -0.18f : 0f, cos( Goal[k].w ) );
					if ( tick >= Until[k] ) Staying[k] = 0;
				}
				if ( Staying[k] == 0 && (tick >= Until[k] || far < 0.07f) )
				{
					bool came = far < 0.07f;
					if ( came && sort != 1 && tick < Until[k] )
					{
						// there: it stays a while (a hoverer before its coral, a lurker in its corner, a rester on the sand)
						Staying[k] = 1;
						Until[k] = tick + (int)((sort == 2 ? 3f + 5f * Roll( k, tick, 11 ) : sort == 3 ? 8f + 9f * Roll( k, tick, 11 ) : 12f + 14f * Roll( k, tick, 11 )) / dt);
						still = true;
					}
					else
					{
						uint pick = Random.Hash( Seed * 29 + k, tick );
						if ( watched && sort <= 2 && Roll( k, tick, 12 ) < (sort == 2 ? 0.55f : 0.3f) )
							Goal[k] = new Vector4( visit.x + (Roll( k, tick, 13 ) - 0.5f) * 0.7f, visit.y + (Roll( k, tick, 14 ) - 0.5f) * 0.25f, visit.z, visitYaw );
						else if ( sort == 1 ) Goal[k] = Field.Load( Random.Int( pick, 0, Open ), PlacesRow );
						else if ( sort == 2 ) Goal[k] = Field.Load( Random.Int( pick, 0, Hover ), PlacesRow + 1 );
						else if ( sort == 3 ) Goal[k] = Field.Load( Random.Int( pick, 0, Lurk ), PlacesRow + 2 );
						else Goal[k] = Field.Load( Random.Int( pick, 0, Rest ), PlacesRow + 3 );
						Until[k] = tick + (int)((sort == 1 ? 16f : 22f) / dt);
						goal = new Vector3( Goal[k].x, Goal[k].y, Goal[k].z );
						to = goal - p;
						far = length( to );
					}
				}
				if ( still ) want = new Vector3( to.x, 0f, to.z ) * 0.9f;
				else want = to / max( far, 0.001f ) * cruise * clamp( far / 0.22f, 0.25f, 1f );
			}

			// the others: nobody swims through anybody, and the small give the big room
			for ( int j = 0; j < Count; j++ )
			{
				if ( j == k ) continue;
				var apart = p - new Vector3( At[j].x, At[j].y, At[j].z );
				float far = length( apart ), other = Build[j].x;
				float room = girth + other + (other > girth * 1.6f ? 0.14f : 0.035f);
				if ( far < room && far > 0.0005f ) want += apart / far * ((1f - far / room) * (cruise * 1.6f + 0.03f));
			}

			// the tank: what is a little ahead is turned along and away from; what is at hand is kept off
			var here = Sense( p );
			float keep = girth + (sort == 4 ? 0.012f : 0.045f);
			if ( !(still && sort >= 3) )
			{
				var ahead = Sense( p + dir * (0.07f + len * 0.6f + pace * 0.5f) );
				float near = 1f - clamp( (ahead.w - keep * 0.5f) / (keep + 0.07f), 0f, 1f );
				if ( near > 0f )
				{
					var off = new Vector3( ahead.x, ahead.y, ahead.z );
					float into = dot( want, off );
					if ( into < 0f ) want -= off * (into * near);
					want += off * (cruise * 1.3f * near);
				}
				if ( here.w < keep ) want += new Vector3( here.x, here.y, here.z ) * (cruise * 2.2f * (1f - here.w / keep));
			}

			// it goes where its nose points, and its nose comes round at its own rate
			float wantPace = length( want );
			var wantDir = wantPace > 0.004f ? want / wantPace : dir;
			if ( still && wantPace < 0.03f ) wantDir = face;
			// no fish stands on its nose or its tail: what it wants straight above or below it, it climbs or sinks to as it goes
			float rise = clamp( wantDir.y, sort == 0 ? -0.45f : -0.36f, sort == 0 ? 0.45f : 0.36f );
			var level = new Vector3( wantDir.x, 0f, wantDir.z );
			float flat = length( level );
			level = flat > 0.08f ? level / flat : normalize( new Vector3( dir.x, 0f, dir.z ) + new Vector3( 0.0001f, 0f, 0f ) );
			wantDir = level * sqrt( 1f - rise * rise ) + up * rise;
			var next = dir + (wantDir - dir) * (1f - exp( -dt * turns ));
			if ( dot( next, next ) < 0.02f ) next = dir + cross( up, dir ) * 0.2f;
			next = normalize( next );
			var right = normalize( cross( up, dir ) + new Vector3( 0.0001f, 0f, 0f ) );
			float turning = clamp( dot( next, right ) / dt * 0.3f, -1f, 1f );
			float along = max( dot( wantDir, next ), 0f );
			float to2 = still ? min( wantPace, cruise * 0.5f ) : min( wantPace, top ) * mix( 0.35f, 1f, along );
			pace += (to2 - pace) * (1f - exp( -dt * (fright ? 7f : 2.4f) ));
			p += next * (pace * dt);
			if ( still && sort != 4 ) p += (new Vector3( Goal[k].x, Goal[k].y + sin( Time.Now * 1.3f + k ) * 0.006f, Goal[k].z ) - p) * (1f - exp( -dt * 1.1f ));

			var after = Sense( p );
			// a rester lies on the sand: it sinks until its belly is on what is under it
			float least = sort == 4 ? Build[k].z + 0.004f : girth;
			if ( sort == 4 && still && after.w > least ) p -= up * min( (after.w - least) * 0.2f, 0.05f * dt );
			if ( after.w < least ) p += new Vector3( after.x, after.y, after.z ) * (least - after.w);
			p = new Vector3( clamp( p.x, WaterMin.x + girth, WaterMax.x - girth ), min( p.y, WaterMax.y - girth ), clamp( p.z, WaterMin.z + girth, WaterMax.z - girth ) );

			float beat = At[k].w + dt * 6.2831853f * (0.9f + 1.3f * pace / max( len, 0.03f ));
			At[k] = new Vector4( p.x, p.y, p.z, beat > 6283.1853f ? beat - 6283.1853f : beat );
			Way[k] = new Vector4( next.x, next.y, next.z, mix( Way[k].w, turning, 0.14f ) );
			Pace[k] = pace;
		}
	}

	[Draw]
	VertexOutput Swim( in Vertex v )
	{
		var m = Isl.FromSbox( v.Position ) - Origin;
		var c = (m - RestMin) / RestCell;
		int ix = clamp( (int)c.x, 0, RestAcross - 1 ), iy = clamp( (int)c.y, 0, RestUp - 1 ), iz = max( (int)c.z, 0 );
		int k = ix + RestAcross * (iy + RestUp * iz);
		if ( k >= Count || k >= 32 || Begun == 0 ) return Render.Project( v.Position );
		var f = m - (RestMin + new Vector3( ix + 0.5f, iy + 0.5f, iz + 0.5f ) * RestCell);
		float len = max( Trait[k].y, 0.02f );
		// along the body, 0 at the nose and 1 at the tail: the beat runs down it and grows toward the tail, and a turn bends it
		float s = clamp( 0.5f - f.z / len, 0f, 1f );
		float swims = 0.3f + 0.7f * clamp( Pace[k] / max( Trait[k].z, 0.01f ), 0f, 1.7f );
		float sway = len * ((0.01f + 0.085f * s * s) * sin( At[k].w - 5.2f * s ) * swims + 0.3f * Way[k].w * s * s);
		var fwd = new Vector3( Way[k].x, Way[k].y, Way[k].z );
		var right = normalize( cross( new Vector3( 0f, 1f, 0f ), fwd ) + new Vector3( 0.0001f, 0f, 0f ) );
		var over = cross( fwd, right );
		var p = Origin + new Vector3( At[k].x, At[k].y, At[k].z ) + right * (f.x + sway) + over * f.y + fwd * f.z;
		var n = Isl.DirFromSbox( v.Normal );
		return Render.Project( Isl.ToSbox( p ), Isl.DirToSbox( normalize( right * n.x + over * n.y + fwd * n.z ) ) );
	}
}
