using static Sandbox.Gpu.Glsl;

[GlslBuiltins, Include( "particle_queue_probe.glsl" )]
public static class ParticleQueueProbe
{
	public static Vector4 particleQueueHeader() => Vector4.Zero;
	public static Vector4 particleQueueMap() => Vector4.Zero;
}

[Order( 91 )]
public sealed class NuclearSalvoProbe : GpuComponent
{
	[State] public int Invalid;
	[State] public int MaxFlights;
	[State] public int MaxBlasts;
	[State] public int DetonationOrder;
	[State] public int TotalShots;
	[State] public int TotalDetonations;
	[State] public Vector4 ShotsBySlot;
	[State] public Vector4 DetonationsBySlot;
	[State] public float MinimumBlastDensity = 1f;
	[State] public int FlatBlastTicks;
	[State] public int Ticks;
	[State] public float MaxLiveDebris;
	[State] public uint DroppedParticles;
	[State] public int ValidEmitterTicks;
	[State] public Vector4 QueueHeader;
	[State] public Vector4 QueueMap;
	protected override void OnFixedUpdate()
	{
		Ticks++;
		QueueHeader = ParticleQueueProbe.particleQueueHeader();
		QueueMap = ParticleQueueProbe.particleQueueMap();
		int flights = 0, blasts = 0, shots = 0, detonations = 0;
		float liveDebris = 0f;
		foreach ( var weapon in Scene.All<NuclearWarhead>() )
		{
			if ( weapon.Slot < 0 || weapon.Slot > 3 ) { Invalid++; continue; }
			var p = weapon.FlightPoint;
			if ( p.x != p.x || p.y != p.y || p.z != p.z || p.Length > 1e7f ) Invalid++;
			if ( weapon.Stage == 1 ) flights++;
			if ( weapon.Stage == 2 )
			{
				blasts++;
				MinimumBlastDensity = min( MinimumBlastDensity, weapon.AirDensity );
				if ( PlanetSpace.Radius() == 0f ) FlatBlastTicks++;
			}
			int slot = weapon.Slot;
			float previous = slot == 0 ? DetonationsBySlot.x : slot == 1 ? DetonationsBySlot.y : slot == 2 ? DetonationsBySlot.z : DetonationsBySlot.w;
			if ( weapon.Detonations > (int)previous ) DetonationOrder = DetonationOrder * 10 + slot + 1;
			if ( slot == 0 ) { ShotsBySlot.x = weapon.Shots; DetonationsBySlot.x = weapon.Detonations; }
			else if ( slot == 1 ) { ShotsBySlot.y = weapon.Shots; DetonationsBySlot.y = weapon.Detonations; }
			else if ( slot == 2 ) { ShotsBySlot.z = weapon.Shots; DetonationsBySlot.z = weapon.Detonations; }
			else { ShotsBySlot.w = weapon.Shots; DetonationsBySlot.w = weapon.Detonations; }
			shots += weapon.Shots; detonations += weapon.Detonations;
			liveDebris += Particles.Emitter( weapon.GameObject ).Count;
			if ( Particles.Emitter( weapon.GameObject ).IsValid() ) ValidEmitterTicks++;
		}
		MaxFlights = Math.Max( MaxFlights, flights );
		MaxBlasts = Math.Max( MaxBlasts, blasts );
		TotalShots = shots; TotalDetonations = detonations;
		MaxLiveDebris = max( MaxLiveDebris, liveDebris );
		DroppedParticles = Particles.Dropped;
	}
}
