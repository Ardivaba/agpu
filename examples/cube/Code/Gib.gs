/// <summary>
/// One piece of a diced prisoner. Each prisoner has a pool of these (hidden GameObjects with the citizen mesh). When
/// the laser kills him, piece k takes lattice cell k of the cut: a GPU physics box the size of the flesh inside that
/// cell (spawned on the host, replicated by physics), drawing Terry's frozen pose clipped to the cell. The cut faces
/// are capped with what is inside him, seared hot by the laser.
/// </summary>
[Title( "Gib" ), Category( "The Cube" ), Icon( "grid_view" ), Order( 10 )]
public sealed class Gib : GpuComponent
{
	[Property] public Prisoner Owner { get; set; }
	[Property] public int Index { get; set; }

	/// <summary>The pieces' collision category (they hit everything).</summary>
	public const uint PieceCategory = 8;
	const float Density = 0.0164f;   // kg per cubic inch (water)

	[State] public int Death;          // the owner's DeathId this piece was cut from
	[State] public bool Active;
	[State] public Vector3 Lo, Hi;     // the cell (death-time world space, room axes)
	[State] public Vector3 Centre;     // the box's centre when it was cut
	[State] public Vector3 Extent;     // the box's half extents
	[State] public uint Command;
	[State] public int CutTick;
	[State] public bool Launched;      // the box exists (after Prisoner.Hold: until then the body stands whole)
	[State] public uint PieceBody = 0xFFFFFFFF;
	Rigidbody Piece => Body( PieceBody );
	[Glsl( "{0}" )] static Rigidbody Body( uint index ) => default;
	[Glsl( "{0}" )] static uint Index_( Rigidbody body ) => 0;
	[State] public float DiedAt;

	[Local] int posed;                 // the death whose pose this machine copied
	[Local] Vector3 feet;
	[Local] Rotation body;
	[Local] Vector3 bodyPos;
	[Local] Rotation bodyRot;
	[Local, Size( Terry.Bones )] Vector3[] boneFrom;
	[Local, Size( Terry.Bones )] Vector3[] boneTo;

	SkinnedModelRenderer Model => GetComponent<SkinnedModelRenderer>();

	protected override void OnFixedUpdate()
	{
		var p = Owner;
		if ( !p.IsValid() ) return;
		bool host = !Networking.IsClient;
		if ( host )
		{
			if ( Active && (!p.Dead || p.DeathId != Death) ) Retire();
			if ( p.Dead && p.CutId == p.DeathId && Death != p.DeathId ) Cut( p );
			if ( Active && !Launched && Time.Now - DiedAt >= Prisoner.Hold ) Launch( p );
			if ( Active && Launched && !Piece.IsValid() && Time.Tick == CutTick + 1 )
			{
				PieceBody = Index_( Physics.Spawned( Command ) );
				if ( Piece.IsValid() ) Piece.SetCollisionFilter( PieceCategory, 0xFFFF );
			}
		}
		if ( Active && posed != Death )
		{
			Model.CopyPose( p.GetComponent<SkinnedModelRenderer>() );
			feet = p.DeathFeet;
			body = p.DeathBody;
			for ( int k = 0; k < Terry.Bones; k++ ) { boneFrom[k] = p.BoneFromAt( k ); boneTo[k] = p.BoneToAt( k ); }
			posed = Death;
		}
		Follow();
	}

	/// <summary>Take cell Index of the owner's cut (host): find the flesh in it. Its box comes after the hold (Launch).</summary>
	void Cut( Prisoner p )
	{
		Death = p.DeathId;
		DiedAt = p.DiedAt;
		Active = false;
		if ( Index >= p.CellCount ) return;
		// piece k is the k-th cell (x, y, z order) with flesh in it and a laser through it; the cells in the grid's
		// gap make one more piece, after the rest
		var c = p.DeathCell;
		var o = p.DeathOrigin;
		var lo0 = p.CellLo;
		var hi0 = p.CellHi;
		int n = 0;
		bool found = false;
		var chunkLo = Vector3.One * 1e9f;
		var chunkHi = Vector3.One * -1e9f;
		for ( int x = (int)lo0.x; x <= (int)hi0.x; x++ )
			for ( int y = (int)lo0.y; y <= (int)hi0.y; y++ )
				for ( int z = (int)lo0.z; z <= (int)hi0.z; z++ )
				{
					var cell = new Vector3( x, y, z );
					int kind = p.Piece( cell );
					if ( kind == 2 ) { chunkLo = Vector3.Min( chunkLo, o + cell * c ); chunkHi = Vector3.Max( chunkHi, o + (cell + 1) * c ); }
					if ( kind != 1 ) continue;
					if ( n == Index ) { Lo = o + cell * c; Hi = Lo + c; found = true; }
					n++;
				}
		if ( !found )
		{
			if ( Index != n || chunkLo.x > chunkHi.x ) return;
			Lo = chunkLo;
			Hi = chunkHi;
		}
		// stay inside the room (the lattice may not line up with its walls)
		var inner = Vector3.One * (Cube.Half - 0.5f);
		Lo = Vector3.Max( Vector3.Max( Lo, p.DeathOrigin - inner ), p.BodyLo );
		Hi = Vector3.Min( Vector3.Min( Hi, p.DeathOrigin + inner ), p.BodyHi );

		// the flesh in the cell: 5 x 5 x 5 samples of Terry's SDF; the box is the bounds of the ones inside
		var step = (Hi - Lo) / 5;
		var lo = Hi;
		var hi = Lo;
		int inside = 0;
		for ( int x = 0; x < 5; x++ )
			for ( int y = 0; y < 5; y++ )
				for ( int z = 0; z < 5; z++ )
				{
					var q = Lo + new Vector3( x + 0.5f, y + 0.5f, z + 0.5f ) * step;
					if ( p.Sdf( q ) > 0 ) continue;
					inside++;
					lo = Vector3.Min( lo, q - step * 0.5f );
					hi = Vector3.Max( hi, q + step * 0.5f );
				}
		if ( inside < 10 ) return;   // a sliver (under a tenth of the cell): the laser vaporised it
		Centre = (lo + hi) / 2;
		Extent = Vector3.Max( (hi - lo) / 2 - 0.15f, Vector3.One * 0.6f );

		PieceBody = 0xFFFFFFFF;
		Launched = false;
		Active = true;
	}

	/// <summary>
	/// The body has stood its moment: the pieces come apart. Slowly at first: each slides out along the cut planes, away
	/// from the middle of the body, and the laser nudges it on; the room's gravity comes in after (Cube.Settling).
	/// </summary>
	void Launch( Prisoner p )
	{
		var room = p.DeathRoom;
		float slow = room.IsValid() ? room.TimeScale : 1;
		var middle = p.DeathFeet + p.DeathBody.Up * 36;
		var apart = (Centre - middle) * 1.1f + p.DeathSweep * 10;
		var spin = new Vector3( Hash( 1 ) - 0.5f, Hash( 2 ) - 0.5f, Hash( 3 ) - 0.5f ) * 2;
		float mass = MathF.Max( 8 * Extent.x * Extent.y * Extent.z * Density, 0.05f );
		Command = Physics.SpawnBox( BodyType.Dynamic, Centre, Rotation.Identity, Extent, (p.DeathVelocity * 0.3f + apart) * slow, spin * slow, mass, 0.7f, 0.05f, 0 );
		CutTick = Time.Tick;
		Launched = true;
	}

	void Retire()
	{
		if ( Piece.IsValid() ) Piece.Destroy();
		PieceBody = 0xFFFFFFFF;
		Active = false;
	}

	float Hash( int k ) => Cube.Random( (uint)(Index * 7 + k * 131 + Death * 17) );

	protected override void OnUpdate() => Follow();

	/// <summary>Draw where the box is: the frozen body, moved by the box's motion since the cut.</summary>
	void Follow()
	{
		GameObject.Visible = Active && posed == Death;
		if ( !Active ) return;
		bodyPos = Piece.IsValid() ? Piece.Position : Centre;
		bodyRot = Piece.IsValid() ? Piece.Rotation : Rotation.Identity;
		WorldRotation = bodyRot * body;
		WorldPosition = bodyPos + bodyRot * (feet - Centre);
	}

	/// <summary>A world point as it was when Terry was cut.</summary>
	Vector3 Before( Vector3 world ) => bodyRot.Inverse * (world - bodyPos) + Centre;
	Vector3 After( Vector3 then ) => bodyPos + bodyRot * (then - Centre);

	bool InCell( Vector3 q, float margin ) =>
		q.x > Lo.x - margin && q.y > Lo.y - margin && q.z > Lo.z - margin && q.x < Hi.x + margin && q.y < Hi.y + margin && q.z < Hi.z + margin;

	/// <summary>Only the triangles near the cell: the rest of the body collapses to a point (no cost in the rasteriser).</summary>
	[Draw( TwoSided = true )]
	VertexOutput Clip( in SkinnedVertex v )
	{
		var o = Render.Project( InCell( Before( v.Position ), 3.6f ) ? v.Position : bodyPos );
		o.Uv = new Vector2( (Before( v.Position ) - feet).Dot( body.Up ), Terry.Part( v.Index ) );
		return o;
	}

	/// <summary>The bone nearest to p (of the copied death pose) and how deep p sits in it (0 on its axis, 1 at the skin).</summary>
	float Depth( Vector3 p, out int bone )
	{
		float best = 1e9f;
		bone = 0;
		for ( int k = 0; k < Terry.Bones; k++ )
		{
			float d = Terry.Segment( p, boneFrom[k], boneTo[k] ) / Terry.BoneR[k];
			if ( d < best ) { best = d; bone = k; }
		}
		return best;
	}

	float Age => Time.Now - DiedAt;
	/// <summary>How hot the laser left the cut: white hot, orange, a dull red, then dark.</summary>
	Vector3 Heat( float k ) => new Vector3( 1, 0.3f + 0.45f * k, 0.08f + 0.5f * k * k ) * k * k * 3;

	[Draw( TwoSided = true )]
	Color Flesh( in Surface s )
	{
		var q = Before( s.Position );
		if ( !InCell( q, 0 ) ) Render.Discard();
		if ( (s.Position - Render.CameraPosition).Length < 14 ) Render.Discard();   // the death camera starts inside the head
		// the end: the pieces burn away from their cut faces
		float burn = MathX.SmoothStep( Prisoner.DeadTime - 1.3f, Prisoner.DeadTime - 0.15f, Age );
		var edge = Vector3.Min( q - Lo, Hi - q );
		float face = MathF.Min( MathF.Min( edge.x, edge.y ), edge.z );
		float noise = MathX.Fract( MathF.Sin( (q * 0.9f).Dot( new Vector3( 12.9898f, 78.233f, 37.719f ) ) ) * 43758.547f );
		float left = face / MathF.Max( (Hi - Lo).Length * 0.5f, 1 ) + noise * 0.15f;
		if ( burn > 0 && left < burn * 1.2f ) Render.Discard();
		float ember = burn > 0 ? 1 - MathX.SmoothStep( 0, 0.12f, left - burn * 1.2f ) : 0;
		float heat = MathF.Exp( -Age * 1.1f );

		if ( Render.FrontFacing )
		{
			// skin and jumpsuit, seared along the cut
			var dressed = Terry.Dress( s, s.Uv.y, s.Uv.x );
			float sear = MathF.Exp( -face * 5 );
			float line = MathF.Exp( -face * 9 ) * (1 - MathX.SmoothStep( Prisoner.Hold, Prisoner.Hold + 0.9f, Age ));
			// while he stands only the thin lines glow (the grid on his silhouette); the cut faces heat up as they part
			float parted = MathX.SmoothStep( Prisoner.Hold - 0.05f, Prisoner.Hold + 0.3f, Age );
			var glow = Heat( heat ) * sear * parted + new Vector3( 1, 0.55f, 0.25f ) * line * 9 + new Vector3( 1, 0.25f, 0.05f ) * ember * 4;
			var charred = dressed.Albedo * (1 - 0.85f * MathF.Exp( -face * 3 ) * MathX.SmoothStep( 0, 2, Age ));
			return Lighting.Standard( dressed with { Albedo = charred, Emissive = glow } );
		}

		// a back face seen through a cut: draw the cap where the view ray enters the cell
		var cam = Before( Render.CameraPosition );
		var dir = (q - cam).Normal;
		var inv = new Vector3( 1 / (MathF.Abs( dir.x ) > 1e-6f ? dir.x : 1e-6f), 1 / (MathF.Abs( dir.y ) > 1e-6f ? dir.y : 1e-6f), 1 / (MathF.Abs( dir.z ) > 1e-6f ? dir.z : 1e-6f) );
		var t1 = (Lo - cam) * inv;
		var t2 = (Hi - cam) * inv;
		var tn = Vector3.Min( t1, t2 );
		float enter = MathF.Max( MathF.Max( tn.x, tn.y ), tn.z );
		var n = tn.x >= tn.y && tn.x >= tn.z ? new Vector3( -MathF.Sign( dir.x ), 0, 0 )
			: tn.y >= tn.z ? new Vector3( 0, -MathF.Sign( dir.y ), 0 ) : new Vector3( 0, 0, -MathF.Sign( dir.z ) );
		var e = enter > 0 ? cam + dir * enter : q;
		float depth = Depth( e, out int bone );
		var inside = Terry.Flesh( e, bone, depth );
		var cap = s with { Position = After( e ), Normal = bodyRot * n, Albedo = inside, Roughness = 0.6f, Metalness = 0 };
		var hot = Heat( heat * 0.8f ) * 0.3f + new Vector3( 1, 0.25f, 0.05f ) * ember * 4 + inside * 0.05f;
		return Lighting.Standard( cap with { Albedo = inside * (1 - 0.5f * MathX.SmoothStep( 0.5f, 3, Age ) * 0.4f), Emissive = hot } );
	}
}
