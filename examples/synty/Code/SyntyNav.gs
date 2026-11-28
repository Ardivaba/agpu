using static Sandbox.Gpu.Glsl;

/// <summary>
/// Where the story's people can go and how they get there (SyntyVoices says who is going where: Moving, Goal).
///
/// The ground they can stand on is found as the scene runs: a grid of Cell-metre cells, Along by Across of them, laid
/// from a little behind the walker's start along its heading. It is flooded out from the start, a few cells a tick:
/// a neighbour is ground when it lies level with the start, nothing stands between the two cells at knee or at chest
/// height, and there is room for a body around it. So nothing inside a wall or on top of a prop is ever ground. The
/// flood is over (Mapped) before the people are put down (RagdollPlay waits for it): they would stand in its way.
///
/// Each of the cast who is going somewhere has a field over the grid, the steps from every cell to their goal (swept
/// twice a tick, begun again when the goal moves to another cell), and follows it downhill a few cells ahead. They are
/// Somebody running from the walker (Moving 2) has the steps from the walker instead and climbs them: to wherever is
/// furthest from the walker by the ways there are, never past them; with nowhere higher to go they are Settled. They are
/// carried: a point runs along the path at Speed, the pelvis and the chest are held over it (the solver's grips), and
/// RagdollSkin shows them running, turned the way they go (Facing). Arrived, they are held where they stand; hurt or
/// hit, they are let go and the ragdoll is its own.
/// </summary>
[Title( "Synty nav" ), Category( "Synty" ), Icon( "directions_run" ), Order( 27 )]
public sealed class SyntyNav : GpuComponent
{
	public const int Along = 64, Across = 32, Cells = Along * Across, Cast = 8;
	const int Far = 9999;

	[Property] public float Cell { get; set; } = 0.5f;
	/// <summary>How far behind the walker's start the grid begins (metres); it is centred on the start across.</summary>
	[Property] public float Behind { get; set; } = 6f;
	[Property] public float Speed { get; set; } = 3f;
	/// <summary>Cells flooded a tick, and the room a body needs around a cell's middle (metres).</summary>
	[Property] public int FloodRate { get; set; } = 40;
	[Property] public float Room { get; set; } = 0.32f;

	[Buffer( Cells )] public int[] Ground;      // 1: somebody can stand here
	[Buffer( Cells )] public int[] Queue;       // the flood's cells to grow from
	[Buffer( Cast * Cells )] public int[] Steps;
	[Local] public int QueueHead;
	[Local] public int QueueTail;
	[Local] public int Begun;
	[Local] public int Mapped;
	[Local, Size( 8 )] public int[] Settled;
	[Local] public Vector3 Origin;
	[Local] public Vector3 Ahead;
	[Local] public Vector3 Aside;
	[Local] public float Floor;
	/// <summary>Per cast member: carried (1), the point they are held over, the cell their field leads to, the tick it
	/// was begun, the pelvis's height over the ground and the chest's over the pelvis.</summary>
	[Local, Size( 8 )] public int[] Carried;
	[Local, Size( 8 )] public Vector3[] At;
	[Local, Size( 8 )] public int[] GoalCell;
	[Local, Size( 8 )] public int[] FieldAt;
	[Local, Size( 8 )] public float[] Hip;
	[Local, Size( 8 )] public float[] HoldAt;
	[Local, Size( 8 )] public int[] LooseUntil;
	[Local] public int SeenHit;
	[Local, Size( 8 )] public Vector3[] Chest;
	/// <summary>Per person: the way they face (x: yaw, radians; y: 1 while it holds). RagdollSkin turns the shown figure by it.</summary>
	[Local, Size( 128 )] public Vector2[] Facing;

	public Vector3 Middle( int cell ) => Origin + Ahead * (((float)(cell % Along) + 0.5f) * Cell) + Aside * (((float)(cell / Along) + 0.5f) * Cell);
	public int CellAt( Vector3 p )
	{
		var d = p - Origin;
		int u = (int)floor( dot( d, Ahead ) / Cell ), v = (int)floor( dot( d, Aside ) / Cell );
		return u < 0 || v < 0 || u >= Along || v >= Across ? -1 : v * Along + u;
	}
	public static int Next( int cell, int way )
	{
		int u = cell % Along, v = cell / Along;
		if ( way == 0 ) u++; else if ( way == 1 ) u--; else if ( way == 2 ) v++; else v--;
		return u < 0 || v < 0 || u >= Along || v >= Across ? -1 : v * Along + u;
	}

	/// <summary>The flood: FloodRate cells grow into their neighbours.</summary>
	void Flood()
	{
		for ( int n = 0; n < FloodRate && QueueHead != QueueTail; n++ )
		{
			int cell = Queue[QueueHead];
			QueueHead = (QueueHead + 1) % Cells;
			var from = Middle( cell );
			for ( int way = 0; way < 4; way++ )
			{
				int next = Next( cell, way );
				if ( next < 0 || Ground[next] != 0 ) continue;
				var to = Middle( next );
				float level = WalkableDeck.GroundOn( PlanetSpace.ActiveBody(), new Vector2( to.x, to.z ), Floor + 1f );
				bool open = abs( level - Floor ) < 0.3f;
				var step = (to - from).Normal;
				// between the two cells at knee and at chest height, then round the new cell's middle at the waist
				for ( int ray = 0; ray < 6 && open; ray++ )
				{
					bool across = ray < 2;
					float turn = 1.5707963f * (float)(ray - 2);
					var dir = across ? step : Ahead * cos( turn ) + Aside * sin( turn );
					var start = across ? new Vector3( from.x, Floor + (ray == 0 ? 0.35f : 1.15f), from.z ) : new Vector3( to.x, Floor + 0.8f, to.z );
					if ( Scene.Trace( Isl.ToSbox( start ), Isl.DirToSbox( dir ), (across ? Cell + 0.15f : Room) / Isl.Inch ).Hit ) open = false;
				}
				if ( !open ) continue;
				Ground[next] = 1;
				Queue[QueueTail] = next;
				QueueTail = (QueueTail + 1) % Cells;
			}
		}
	}

	/// <summary>The ground cell nearest a point, within a few cells (-1: none).</summary>
	public int Nearest( Vector3 p )
	{
		int at = CellAt( p );
		if ( at >= 0 && Ground[at] != 0 ) return at;
		var d = p - Origin;
		int u0 = clamp( (int)floor( dot( d, Ahead ) / Cell ), 0, Along - 1 ), v0 = clamp( (int)floor( dot( d, Aside ) / Cell ), 0, Across - 1 );
		int best = -1, bestFar = Far;
		for ( int dv = -7; dv <= 7; dv++ )
			for ( int du = -7; du <= 7; du++ )
			{
				int u = u0 + du, v = v0 + dv;
				if ( u < 0 || v < 0 || u >= Along || v >= Across ) continue;
				int far = du * du + dv * dv;
				if ( far < bestFar && Ground[v * Along + u] != 0 ) { bestFar = far; best = v * Along + u; }
			}
		return best;
	}

	protected override void OnFixedUpdate()
	{
		var walker = Scene.First<FlatWalker>();
		var voices = Scene.First<SyntyVoices>();
		var solver = Scene.First<Ragdoll>();
		var brain = Scene.First<RagdollBrain>();
		if ( !walker.IsValid() ) return;
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		if ( Begun == 0 )
		{
			if ( tick < 45 ) return;
			Begun = 1;
			float yaw = radians( walker.StartYaw );
			Ahead = new Vector3( MathF.Sin( yaw ), 0f, MathF.Cos( yaw ) );
			Aside = new Vector3( Ahead.z, 0f, -Ahead.x );
			Floor = walker.Start.y;
			Origin = new Vector3( walker.Start.x, 0f, walker.Start.z ) - Ahead * Behind - Aside * ((float)Across * Cell * 0.5f);
			int seed = CellAt( walker.Start );
			if ( seed >= 0 ) { Ground[seed] = 1; Queue[0] = seed; QueueTail = 1; }
		}
		Flood();
		if ( QueueHead == QueueTail ) Mapped = 1;
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		// the story's cast is carried only where there are ragdolls; the map above is for whoever walks (SyntyStroll)
		if ( !voices.IsValid() || !solver.IsValid() || !brain.IsValid() ) return;

		var play = Scene.First<RagdollPlay>();
		int struck = play.IsValid() && play.HitSeq != SeenHit ? play.HitRagdoll : -1;
		if ( play.IsValid() ) SeenHit = play.HitSeq;
		int count = Math.Min( Math.Min( voices.CastNow, Cast ), solver.Count );
		for ( int r = 0; r < count; r++ )
		{
			int b = r * Cells;
			int state = (int)brain.HealthState[r].z;
			bool going = voices.Moving[r] != 0 && solver.Alive[r] != 0 && state < RagdollBrain.HpInjured;
			var pelvis = solver.PartPosition[r * Ragdoll.Parts].xyz;
			// Hurt, dead or just hit: let go, the ragdoll is its own. Arrived: held where they stand (a body let go at a
			// run falls over), until one of those.
			bool down = state >= RagdollBrain.HpInjured || solver.Alive[r] == 0;
			if ( struck == r ) LooseUntil[r] = tick + 90;
			if ( down || tick < LooseUntil[r] )
			{
				if ( Carried[r] != 0 ) { solver.Detach( r, 0 ); solver.Detach( r, 10 ); Carried[r] = 0; }
				if ( down ) Facing[r] = new Vector2( 0f, 0f );
				Settled[r] = 0;
				continue;
			}
			if ( !going )
			{
				Settled[r] = 0;
				if ( Carried[r] != 0 )
				{
					var stay = new Vector3( At[r].x, HoldAt[r], At[r].z );
					solver.Attach( r, 0, stay, 0f );
					solver.Attach( r, 10, stay + Chest[r], 0f );
				}
				continue;
			}
			if ( Carried[r] == 0 )
			{
				// only somebody on their feet is picked up
				if ( Dm.QRot( solver.PartRotation[r * Ragdoll.Parts], new Vector3( 0f, 1f, 0f ) ).y < 0.9f || pelvis.y - Floor < 0.6f ) continue;
				Carried[r] = 1;
				At[r] = new Vector3( pelvis.x, 0f, pelvis.z );
				float under = WalkableDeck.GroundOn( PlanetSpace.ActiveBody(), new Vector2( pelvis.x, pelvis.z ), pelvis.y );
				Hip[r] = clamp( pelvis.y - under, 0.7f, 1.1f );
				Chest[r] = solver.PartPosition[r * Ragdoll.Parts + 10].xyz - pelvis;
				GoalCell[r] = -2;
				if ( Facing[r].y < 0.5f )
				{
					var front = Dm.QRot( solver.PartRotation[r * Ragdoll.Parts], new Vector3( 0f, 0f, 1f ) );
					Facing[r] = new Vector2( atan( front.x, front.z ), 1f );
				}
			}
			// the field to the goal: begun again when the goal is in another cell, swept both ways every tick
			bool fleeing = voices.Moving[r] == 2;
			var goal = fleeing ? eye : voices.Goal[r];
			int goalCell = Nearest( goal );
			if ( goalCell != GoalCell[r] && tick - FieldAt[r] > 20 )
			{
				GoalCell[r] = goalCell;
				FieldAt[r] = tick;
				for ( int c = 0; c < Cells; c++ ) Steps[b + c] = Far;
			}
			if ( GoalCell[r] >= 0 )
			{
				Steps[b + GoalCell[r]] = 0;
				for ( int pass = 0; pass < 2; pass++ )
					for ( int k = 0; k < Cells; k++ )
					{
						int c = pass == 0 ? k : Cells - 1 - k;
						if ( Ground[c] == 0 ) continue;
						int u = c % Along;
						int best = Steps[b + c];
						if ( pass == 0 ) { if ( u > 0 ) best = min( best, Steps[b + c - 1] + 1 ); if ( c >= Along ) best = min( best, Steps[b + c - Along] + 1 ); }
						else { if ( u < Along - 1 ) best = min( best, Steps[b + c + 1] + 1 ); if ( c < Cells - Along ) best = min( best, Steps[b + c + Along] + 1 ); }
						Steps[b + c] = best;
					}
			}
			// a few cells downhill from here is where the point runs to; with no path yet, straight at the goal
			var at = At[r];
			var aim = fleeing ? at : new Vector3( goal.x, 0f, goal.z );
			int here = Nearest( at );
			if ( here >= 0 && GoalCell[r] >= 0 && Steps[b + here] < Far )
			{
				// to a goal: downhill; from the walker: uphill
				int cell = here;
				for ( int hop = 0; hop < 3; hop++ )
				{
					int better = cell;
					for ( int way = 0; way < 4; way++ )
					{
						int next = Next( cell, way );
						if ( next < 0 || Ground[next] == 0 || Steps[b + next] >= Far ) continue;
						if ( fleeing ? Steps[b + next] > Steps[b + better] : Steps[b + next] < Steps[b + better] ) better = next;
					}
					cell = better;
				}
				if ( fleeing ) Settled[r] = cell == here && tick - FieldAt[r] > 30 ? 1 : 0;
				if ( cell != GoalCell[r] && cell != here ) { var m = Middle( cell ); aim = new Vector3( m.x, 0f, m.z ); }
			}
			var to = aim - at;
			float left = length( to );
			if ( left > 0.02f )
			{
				at += to / left * min( Speed * dt, left );
				float way2 = atan( to.x, to.z ), turn = way2 - Facing[r].x;
				turn -= 6.2831853f * floor( (turn + 3.1415927f) / 6.2831853f );
				Facing[r] = new Vector2( Facing[r].x + turn * min( dt * 9f, 1f ), 1f );
			}
			At[r] = at;
			float ground = WalkableDeck.GroundOn( PlanetSpace.ActiveBody(), new Vector2( at.x, at.z ), Floor + 1f );
			if ( abs( ground - Floor ) > 0.6f ) ground = Floor;
			HoldAt[r] = ground + Hip[r];
			var hold = new Vector3( at.x, ground + Hip[r], at.z );
			solver.Attach( r, 0, hold, 0f );
			solver.Attach( r, 10, hold + Chest[r], 0f );
		}
	}
}
