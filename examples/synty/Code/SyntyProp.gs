using static Sandbox.Gpu.Glsl;

/// <summary>A chart-frame rotation as the engine's (Code/synty_prop.glsl).</summary>
[GlslBuiltins, Include( "synty_prop.glsl" )]
public static class PropGl
{
	public static Rotation spQuatToSbox( Vector4 q ) => default;
}

/// <summary>
/// A thing of a kitchen (SyntyKitchen), one of three sorts:
///
/// The kitchen's thing number Item (a plate, a fish, the sauce, an onion): wherever the kitchen has it, on a counter,
/// on the grill, on its plate, in somebody's hands, on a table; not to be seen while it is nowhere (in the fridge,
/// eaten). What changes is two of these, the one before (When 0: raw, whole) and the one after (When 1: cooked, cut):
/// the one the thing is now is the one seen.
///
/// A plate's garnish (Garnish the plate's thing): on the plate, At from its middle, once the plate is finished and
/// while something to eat lies on it.
///
/// A tool (Tool the seat whose it is, Job the work it is for: 1 chopping, 6 the grill, 7 the stove; 0: always, while
/// their hands are free): lying At (turned Yaw, laid over by Tilt degrees about its own length) until they are at that
/// work, and then in their hand, the right or the Left: where the hand is and turned as the hand is (RagdollFigure
/// says: it is held, not drawn near). A tool is made lying along its own z, its handle at the origin's end, its edge
/// down (-y): in a fist that is the thumb's side forward and the fingers' way down, Handle metres from the middle of
/// the grip to the origin. Flat: it lies on the palm instead (a clipboard), its length the fingers' way.
/// </summary>
[Title( "Synty prop" ), Category( "Synty" ), Icon( "dinner_dining" ), Order( 36 )]
public sealed class SyntyProp : GpuComponent
{
	[Property] public int Item { get; set; } = -1;
	[Property] public int When { get; set; } = -1;
	[Property] public int Garnish { get; set; } = -1;
	[Property] public int Tool { get; set; } = -1;
	[Property] public int Job { get; set; } = 1;
	[Property] public bool Left { get; set; }
	[Property] public bool Flat { get; set; }
	[Property] public float Handle { get; set; } = 0.035f;
	[Property] public Vector3 At { get; set; }
	[Property] public float Yaw { get; set; }
	[Property] public float Tilt { get; set; }
	[Property] public float Turn { get; set; }

	protected override void OnUpdate()
	{
		var kitchen = Scene.First<SyntyKitchen>();
		if ( !kitchen.IsValid() || kitchen.Begun == 0 ) { GameObject.Visible = false; return; }
		var at = At;
		float yaw = Yaw;
		bool shown = true, held = false;
		var spine = new Vector3( 0f, 1f, 0f );
		var along = new Vector3( 0f, 0f, 1f );
		if ( Garnish >= 0 )
		{
			var plate = kitchen.ItemPos[Garnish];
			bool laden = false;
			for ( int i = 0; i < SyntyShift.Items; i++ ) if ( kitchen.ItemAt[i] == 200 + Garnish && SyntyShift.ItemFood[i] != 0 ) laden = true;
			shown = laden && plate.y > -1000f && kitchen.ItemDone[Garnish] != 0;
			float round = radians( plate.w );
			at = new Vector3( plate.x + At.x * cos( round ) + At.z * sin( round ), plate.y + At.y, plate.z - At.x * sin( round ) + At.z * cos( round ) );
			yaw = plate.w + Turn;
		}
		else if ( Item >= 0 )
		{
			var where = kitchen.ItemPos[Item];
			shown = where.y > -1000f && (When < 0 || kitchen.ItemDone[Item] == When);
			at = new Vector3( where.x, where.y, where.z );
			yaw = where.w + Turn;
		}
		else if ( Tool >= 0 )
		{
			bool inHand = Job == 0 ? kitchen.Carry[Tool] == 0 : kitchen.Doing[Tool] == Job;
			foreach ( var figure in Scene.All<RagdollFigure>() )
			{
				if ( !inHand || figure.Handed == 0 || kitchen.Seat( figure.Person ) != Tool ) continue;
				var turned = Left ? figure.HandLRot : figure.HandRRot;
				var wrist = Left ? figure.HandLAt : figure.HandRAt;
				var fingers = RagdollMath.QRot( turned, new Vector3( Left ? 1f : -1f, 0f, 0f ) );
				var palm = RagdollMath.QRot( turned, new Vector3( 0f, 1f, 0f ) );
				var thumb = RagdollMath.QRot( turned, new Vector3( 0f, 0f, -1f ) );
				var grip = wrist + RagdollMath.QRot( turned, new Vector3( Left ? 0.075f : -0.075f, 0.026f, 0f ) );
				held = true;
				if ( Flat ) { spine = palm; along = fingers; at = grip + palm * 0.012f + fingers * Handle; }
				else { spine = -fingers; along = thumb; at = grip + thumb * Handle - fingers * 0.012f; }
			}
			if ( Job == 0 ) shown = held;
		}
		GameObject.Visible = shown;
		if ( !shown ) return;
		WorldPosition = Isl.ToSbox( PlanetSpace.ToWorld( at ) );
		if ( held )
		{
			var wy = normalize( PlanetSpace.DirectionToWorld( at, spine ) );
			var wz = PlanetSpace.DirectionToWorld( at, along );
			wz = normalize( wz - wy * dot( wz, wy ) );
			WorldRotation = PropGl.spQuatToSbox( RagdollMath.QFromBasis( cross( wy, wz ), wy, wz ) );
			return;
		}
		WorldRotation = Rotation.FromAxis( Isl.DirToSbox( new Vector3( 0f, 1f, 0f ) ), yaw ) * Rotation.FromAxis( Isl.DirToSbox( new Vector3( 0f, 0f, 1f ) ), Tilt );
	}
}
