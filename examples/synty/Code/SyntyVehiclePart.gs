using static Sandbox.Gpu.Glsl;

/// <summary>
/// A part of a vehicle: the hull, a wheel (it spins with its hub, steers on the front axle and rides its suspension)
/// or the handlebars (they turn with the steering). The part's GameObject carries the mesh, converted about its own
/// pivot; every frame it takes its place and rotation from its craft (the SyntyVehicle, SyntyJetSki, SyntyBoat or SyntyBike whose
/// Id is Vehicle, by Craft), from the one pose the craft snapshots in its tick, so the hull, the wheels and the bars never
/// move against each other.
/// </summary>
[Title( "Synty vehicle part" ), Category( "Synty" ), Icon( "settings" ), Order( 25 )]
public sealed class SyntyVehiclePart : GpuComponent
{
	/// <summary>0..3 the wheels (front left, front right, rear left, rear right), 4 the handlebars, 5 the hull, 12 the wreck (shown dead, the rest hidden).</summary>
	[Property] public int Part { get; set; }
	/// <summary>The craft's Id.</summary>
	[Property] public int Vehicle { get; set; } = 1;
	/// <summary>0 a SyntyVehicle (the quad, the car), 1 a SyntyJetSki, 2 a SyntyBoat, 3 a SyntyBike, 4 a SyntyHeli, 5 a SyntyPlane, 6 a SyntyTank, 7 a SyntyJet.</summary>
	[Property] public int Craft { get; set; } = 0;

	protected override void OnUpdate()
	{
		if ( Craft == 0 )
		{
			foreach ( var v in Scene.All<SyntyVehicle>() )
			{
				if ( v.Id != Vehicle ) continue;
				if ( v.PartsReady == 0 ) return;
				if ( v.Wreck ) GameObject.Visible = (Part == 12) == (v.Dead != 0);
				// the part's place in the hull's frame (model metres from the body's centre)
				var local = Vector3.Zero;
				if ( Part < 4 )
				{
					float sx = (Part & 1) == 0 ? 1f : -1f;
					local = new Vector3( sx * v.TrackHalf, v.HubAt( Part ) - v.BodyCenter.y - v.WheelDrop[Part], Part < 2 ? v.FrontAxle : -v.RearAxle );
				}
				else if ( Part == 4 ) local = v.BarsPivot - v.BodyCenter;
				else if ( Part >= 6 ) local = v.PartLocal( Part );   // an inner wheel (6..9), the turret (10), the gun (11)
				else local = -v.BodyCenter;   // the hull mesh's origin is on the ground under the tyres
				// the pose as drawn this frame: the tick's snapshot interpolated from the previous one
				var at = v.DrawPos() + v.DrawX() * local.x + v.DrawY() * local.y + v.DrawZ() * local.z;
				WorldPosition = Isl.ToSbox( at );
				WorldRotation = v.PartRotation( Part );
				return;
			}
			return;
		}
		if ( Craft == 1 )
		{
			foreach ( var j in Scene.All<SyntyJetSki>() )
			{
				if ( j.Id != Vehicle ) continue;
				if ( j.PartsReady == 0 ) return;
				var local = Part == 4 ? j.BarsPivot - j.BodyCenter : -j.BodyCenter;
				var at = j.DrawPos() + j.DrawX() * local.x + j.DrawY() * local.y + j.DrawZ() * local.z;
				WorldPosition = Isl.ToSbox( at );
				WorldRotation = j.PartRotation( Part );
				return;
			}
			return;
		}
		if ( Craft == 3 )
		{
			// a bike (SyntyBike): the body (5), the front wheel swung with the steering (0), the rear wheel (1), the bars and fork (4)
			foreach ( var bk in Scene.All<SyntyBike>() )
			{
				if ( bk.Id != Vehicle ) continue;
				if ( bk.PartsReady == 0 ) return;
				var local = bk.PartLocal( Part );
				var at = bk.DrawPos() + bk.DrawX() * local.x + bk.DrawY() * local.y + bk.DrawZ() * local.z;
				WorldPosition = Isl.ToSbox( at );
				WorldRotation = bk.PartRotation( Part );
				return;
			}
			return;
		}
		if ( Craft == 4 )
		{
			// a helicopter (SyntyHeli): the body (5), the main rotor (6), the tail rotor (7)
			foreach ( var h in Scene.All<SyntyHeli>() )
			{
				if ( h.Id != Vehicle ) continue;
				if ( h.PartsReady == 0 ) return;
				var local = h.PartLocal( Part );
				var at = h.DrawPos() + h.DrawX() * local.x + h.DrawY() * local.y + h.DrawZ() * local.z;
				WorldPosition = Isl.ToSbox( at );
				WorldRotation = h.PartRotation( Part );
				return;
			}
			return;
		}
		if ( Craft == 6 )
		{
			// a tank (SyntyTank): the hull (5), the road wheels (20..33), the idlers (34, 35), the sprockets (36, 37), the turret (10), the gun (11)
			foreach ( var tk in Scene.All<SyntyTank>() )
			{
				if ( tk.Id != Vehicle ) continue;
				if ( tk.PartsReady == 0 ) return;
				if ( tk.Wreck ) GameObject.Visible = (Part == 12) == (tk.Dead != 0);
				var local = tk.PartLocal( Part );
				var at = tk.DrawPos() + tk.DrawX() * local.x + tk.DrawY() * local.y + tk.DrawZ() * local.z;
				WorldPosition = Isl.ToSbox( at );
				WorldRotation = tk.PartRotation( Part );
				return;
			}
			return;
		}
		if ( Craft == 7 )
		{
			foreach ( var jt in Scene.All<SyntyJet>() )
			{
				if ( jt.Id != Vehicle ) continue;
				if ( jt.PartsReady == 0 ) return;
				if ( jt.Wreck ) GameObject.Visible = (Part == 12) == (jt.Dead != 0);
				var local = jt.PartLocal( Part );
				var at = jt.DrawPos() + jt.DrawX() * local.x + jt.DrawY() * local.y + jt.DrawZ() * local.z;
				WorldPosition = Isl.ToSbox( at );
				WorldRotation = jt.PartRotation( Part );
				return;
			}
			return;
		}
		if ( Craft == 5 )
		{
			// a floatplane (SyntyPlane): the body (5), the propeller (6), the rudder (7), the ailerons (8, 9), the elevators (11, 12), the yokes (4, 10)
			foreach ( var pl in Scene.All<SyntyPlane>() )
			{
				if ( pl.Id != Vehicle ) continue;
				if ( pl.PartsReady == 0 ) return;
				var local = pl.PartLocal( Part );
				var at = pl.DrawPos() + pl.DrawX() * local.x + pl.DrawY() * local.y + pl.DrawZ() * local.z;
				WorldPosition = Isl.ToSbox( at );
				WorldRotation = pl.PartRotation( Part );
				return;
			}
			return;
		}
		// a boat (SyntyBoat): the hull (5), the wheel (4), an outboard motor (6) and its propeller (7)
		foreach ( var b in Scene.All<SyntyBoat>() )
		{
			if ( b.Id != Vehicle ) continue;
			if ( b.PartsReady == 0 ) return;
			var local = b.PartLocal( Part );
			var at = b.DrawPos() + b.DrawX() * local.x + b.DrawY() * local.y + b.DrawZ() * local.z;
			WorldPosition = Isl.ToSbox( at );
			WorldRotation = b.PartRotation( Part );
			return;
		}
	}
}
