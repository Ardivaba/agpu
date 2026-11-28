using static Sandbox.Gpu.Glsl;

/// <summary>
/// Synty leaf on a native GPU hinge. Push to swing; E drives a bounded opening/closing torque.
///
/// Somebody on legs (SyntyStroll, on an errand) coming squarely up to it shut, bound for somewhere beyond it (not
/// somebody passing along the wall it is in), is told where to stand and where its handle is (AtDoor, every tick until
/// it has swung): by its free edge, and clear of the leaf where it swings to them. It opens
/// for the hand they put to it (and for a hand on the other leaf of its pair), stays open while anybody is in the
/// doorway and shuts behind them.
/// </summary>
[Title( "Palm hinged door" ), Category( "Palm Island" ), Order( 25 )]
public sealed class PalmDoor : GpuComponent
{
	[Property] public GameObject Anchor { get; set; }
	[Property] public int JointSlot { get; set; }
	[Property] public Vector3 Hinge { get; set; }
	[Property] public Vector3 LocalHinge { get; set; }
	[Property] public Vector3 ClosedRight { get; set; }
	[Property] public float Width { get; set; }
	[Property] public float Height { get; set; }
	[Property] public float OpenSign { get; set; } = 1f;
	[Property] public float SpanSign { get; set; } = 1f;
	[Property] public bool StartOpen { get; set; }
	/// <summary>Kept shut against everybody until the walker has the vault's key in their backpack (SyntyInventory.HasKey).</summary>
	[Property] public bool Locked { get; set; }
	[State] public int Barred;
	/// <summary>Tried while locked (E, or walked into): it rattles, not more often than every second or so.</summary>
	[State] public int Tried;
	[State] public int RattledAt = -1000;
	[State] public int Started;
	[State] public bool JointReady;
	[State] public int Lost;
	[State] public int HeldFor;
	[State] public int HeldAt;
	[State] public int Age;
	[State] public int Shut;
	[State] public int Holder = -1;
	[State] public int HolderAt;
	[State] public bool Motor;
	[State] public bool OpenTarget;
	[State] public float Angle;
	[State] public float AngularSpeed;
	[State] public float HingeError;
	[State] public Vector3 Center;
	[State] public Vector3 Right;
	[Glsl( "sgCreateJointEx(uint({0}), {1}, {2}, {3}, vec4(0,0,0.70710678,0.70710678), 0.002, true, {4}, {5}, 0.0, 0u)" )]
	static void CreateHinge( int slot, Rigidbody anchor, Rigidbody leaf, Vector3 at, float lo, float hi ) {}
	[Glsl( "sgJointActive(uint({0}))" )] static bool Active( int slot ) => false;
	[Glsl( "sgApplyTorque({0}, {1})" )] static void Torque( Rigidbody body, Vector3 torque ) {}
	[Message] public void Toggle()
	{
		if ( Barred != 0 ) { Tried = 1; return; }
		OpenTarget = !OpenTarget;
		Motor = true;
	}
	protected override void OnFixedUpdate()
	{
		var body = Rigidbody;
		if ( !body.IsValid() || !Anchor.IsValid() ) return;
		if ( Started == 0 )
		{
			CreateHinge( JointSlot, Anchor.Rigidbody, body, Hinge, min( 0f, OpenSign*1.82f ), max( 0f, OpenSign*1.82f ) );
			Started = 1; OpenTarget = StartOpen; Motor = StartOpen;
			return;
		}
		JointReady = Active( JointSlot );
		Lost = JointReady ? 0 : Lost + 1;
		if ( Lost > 30 ) { Lost = 0; Started = 0; return; }
		Right = Isl.DirFromSbox( WorldRotation * Isl.DirToSbox( new Vector3( SpanSign, 0f, 0f ) ) );
		var pivot = Isl.FromSbox( WorldPosition + WorldRotation * Isl.ToSbox( LocalHinge ) );
		// The hinge axis sits on the opening-side face of the centred panel.
		// Interaction and pushing must follow the panel's offset from that axis.
		var panelNormal = Isl.DirFromSbox( WorldRotation * Isl.DirToSbox( new Vector3( 0f, 0f, 1f ) ) );
		Center = pivot + Right * (Width*.5f) - panelNormal * LocalHinge.z;
		HingeError = (pivot-Hinge).Length;
		Angle = atan( dot( Right, new Vector3( ClosedRight.z, 0f, -ClosedRight.x ) ), dot( Right, ClosedRight ) );
		AngularSpeed = Isl.DirFromSbox( body.AngularVelocity ).y;
		// heard: the latch as it comes open, the frame as it shuts (harder the faster), the hinge, faintly, when it is swung hard
		Age++;
		bool shut = abs( Angle ) < (Shut != 0 ? .09f : .045f);
		if ( Age > 150 )
		{
			float swing = abs( AngularSpeed );
			if ( Shut != 0 && !shut ) Sound.PlayAt( SyntySounds.Dooropen + Age%SyntySounds.DooropenCount, Isl.ToSbox( Center ), .45f, .97f+.06f*fract( (float)Age*.618f ), 16f/Isl.Inch );
			if ( Shut == 0 && shut ) Sound.PlayAt( SyntySounds.Doorclose + Age%SyntySounds.DoorcloseCount, Isl.ToSbox( Center ), clamp( .22f+swing*.25f, .22f, .6f ), .97f+.06f*fract( (float)Age*.618f ), 20f/Isl.Inch );
		}
		Shut = shut ? 1 : 0;
		var keys = Scene.First<SyntyInventory>();
		Barred = Locked && !(keys.IsValid() && keys.HasKey) ? 1 : 0;
		if ( Barred != 0 )
		{
			OpenTarget = false; Motor = false; HeldFor = 0;
			Torque( body, new Vector3( 0f, clamp( -Angle*400f-AngularSpeed*60f, -400f, 400f ), 0f ) );
			var comer = Scene.First<FlatWalker>();
			if ( comer.IsValid() && comer.Mounted == 0 )
			{
				var normal = new Vector3( -Right.z, 0f, Right.x );
				var from = comer.Feet + new Vector3( 0f, .95f, 0f ) - Center;
				float off = dot( from, normal );
				var ahead = new Vector3( sin( comer.Yaw ), 0f, cos( comer.Yaw ) );
				bool into = abs( off ) < .6f && abs( dot( from, Right ) ) < Width*.5f+.12f && abs( from.y ) < Height*.5f && sgKeyDown( 87 ) && dot( ahead, normal )*off < -.3f;
				if ( into ) Tried = 1;
			}
			if ( Tried != 0 && (int)Time.Tick-RattledAt > 70 )
			{
				RattledAt = (int)Time.Tick;
				Sound.PlayAt( SyntySounds.Locked, Isl.ToSbox( Center ), .7f, .96f+.08f*fract( (float)Age*.618f ), 18f/Isl.Inch );
			}
			Tried = 0;
			return;
		}
		if ( Motor )
		{
			float target = OpenTarget ? OpenSign*1.65f : 0f;
			Torque( body, new Vector3( 0f, clamp( (target-Angle)*42f-AngularSpeed*18f, -45f, 45f ), 0f ) );
		}
		// somebody on an errand coming up to it shut: where to stand, where the handle is; open for their hand
		bool someone = false;
		int tick = (int)Time.Tick;
		var across = new Vector3( -ClosedRight.z, 0f, ClosedRight.x );
		var middle = Hinge + ClosedRight*(Width*.5f);
		bool swung = abs( Angle ) > 1.3f;
		foreach ( var legs in Scene.All<SyntyStroll>() )
		{
			if ( legs.Mode < 5 || abs( legs.At.y+.95f-Center.y ) > Height*.5f ) continue;
			var rel = legs.At-middle;
			float off = dot( rel, across ), down = dot( rel, ClosedRight );
			if ( abs( off ) < .55f && abs( down ) < Width*.5f+.25f ) someone = true;
			if ( legs.Push.w > .55f && length( new Vector3( legs.DoorHandle.x-Center.x, 0f, legs.DoorHandle.z-Center.z ) ) < Width*1.3f ) someone = true;
			var heading = new Vector3( sin( radians( legs.Yaw ) ), 0f, cos( radians( legs.Yaw ) ) );
			bool beyond = dot( legs.Bound-middle, across )*off < 0f;
			bool coming = beyond && dot( heading, across )*off < -.75f && legs.Stance != legs.Rest && legs.Stance >= 0;
			bool mine = Holder == legs.Person && tick-HolderAt < 4;
			if ( swung || abs( off ) > 1.3f || abs( off ) < .25f || abs( down ) > Width*.5f+.3f || !(coming || mine) ) continue;
			// pulled where the leaf swings to them: then they stand by its free edge, outside its swing
			bool pull = off*OpenSign < 0f;
			float s = off > 0f ? 1f : -1f;
			var spot = Hinge+ClosedRight*(Width*(pull ? .96f : .66f))+across*(s*(pull ? .72f : .6f));
			var handle = Center+Right*(Width*.36f)+across*(s*.03f)+new Vector3( 0f, 1.02f-Height*.5f, 0f );
			legs.AtDoor( new Vector3( spot.x, legs.At.y, spot.z ), handle, pull ? 1 : 0 );
			Holder = legs.Person; HolderAt = tick;
		}
		if ( someone ) { OpenTarget = true; Motor = true; HeldFor = 1; HeldAt = (int)Time.Tick; }
		else if ( HeldFor != 0 && (int)Time.Tick-HeldAt > 90 ) { OpenTarget = false; Motor = true; HeldFor = 0; }
		var walker = Scene.First<FlatWalker>();
		if ( !walker.IsValid() || walker.Mounted != 0 ) return;
		var n = new Vector3( -Right.z, 0f, Right.x );
		var delta = walker.Feet + new Vector3( 0f, .95f, 0f ) - Center;
		float side = dot( delta, n ), along = dot( delta, Right );
		if ( abs( side ) > .5f || abs( along ) > Width*.5f+.12f || abs( delta.y ) > Height*.5f ) return;
		var forward = new Vector3( sin( walker.Yaw ), 0f, cos( walker.Yaw ) );
		var sideways = new Vector3( forward.z, 0f, -forward.x );
		var wish = forward*((sgKeyDown(87)?1f:0f)-(sgKeyDown(83)?1f:0f))
			-sideways*((sgKeyDown(68)?1f:0f)-(sgKeyDown(65)?1f:0f));
		float approach = dot( wish, n );
		if ( approach*side >= -.01f ) return;
		Motor = false;
		OpenTarget = abs( Angle ) > .5f;
		body.ApplyForceAt( Isl.DirToSbox( n*approach*120f )/Isl.Inch,
			Isl.ToSbox( Center + Right*clamp( along, -Width*.4f, Width*.4f ) ) );
	}
	public static float Cast( Vector3 origin, Vector3 direction, float far, out Vector3 normal )
	{
		normal = new Vector3( 0f, 1f, 0f );
		foreach ( var door in Scene.All<PalmDoor>() )
		{
			if ( !door.JointReady ) continue;
			var n = new Vector3( -door.Right.z, 0f, door.Right.x );
			float facing = dot( direction, n );
			if ( abs( facing ) < .00001f ) continue;
			float distance = dot( door.Center-origin, n )/facing;
			if ( distance < 0f || distance >= far ) continue;
			var at = origin+direction*distance-door.Center;
			if ( abs( dot( at, door.Right ) ) > door.Width*.5f || abs( at.y ) > door.Height*.5f ) continue;
			far = distance; normal = facing < 0f ? n : -n;
		}
		return far;
	}
}
