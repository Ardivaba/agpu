/// <summary>
/// A loose thing in the town with a dynamic body: a can, a bottle, a crate, a barrel, a tyre, a box, a chair, a ball.
/// It sounds when it hits something, by what it is made of and how hard; the walker's legs nudge it when they brush
/// it (Kick); it can start rolling on its own (Push, after Delay); a machine starting can rattle it (ShakeOnSwitch).
/// </summary>
[Title( "Town Prop" ), Category( "Audio Town" ), Icon( "category" )]
public sealed class Prop : GpuComponent
{
	/// <summary>What it is made of (acoustic material index): metal rings, glass clinks, wood knocks, soft thuds.</summary>
	[Property] public int Acoustic { get; set; } = 7;
	/// <summary>1: the walker nudges it when brushing past.</summary>
	[Property] public int Kick { get; set; } = 1;
	/// <summary>How close the walker's feet must come to nudge it, inches (about its radius plus a leg).</summary>
	[Property] public float KickReach { get; set; } = 22;
	/// <summary>A velocity it is given once, after Delay seconds (inches a second): a barrel set rolling.</summary>
	[Property] public Vector3 Push { get; set; }
	[Property] public float Delay { get; set; } = 0;
	/// <summary>With this (inches) the Push waits for the walker instead: given once they come this close, after
	/// Delay seconds more (a crate stack toppling just after you pass, a barrel rolling off as you arrive).</summary>
	[Property] public float PushWhenNear { get; set; } = 0;
	/// <summary>A switch whose working rattles it (a generator starting under a shelf), -1 none.</summary>
	[Property] public int ShakeOnSwitch { get; set; } = -1;
	[Property, Range( 0, 2 )] public float Loudness { get; set; } = 1;

	[State] public float Age;
	[State] public int Pushed;
	[State] public float NearAt;
	[State] public float LastSound;
	[State] public float LastKick;
	[State] public int SeenUses;
	[State] public int Started;

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		Age += dt;
		if ( !Rigidbody.IsValid() ) return;
		var town = Scene.First<Town>();
		if ( Pushed == 0 && Push.Length > 0 )
		{
			if ( PushWhenNear > 0 )
			{
				if ( NearAt <= 0 && town.IsValid() && ( WorldPosition - town.Feet ).WithZ( 0 ).Length < PushWhenNear ) NearAt = Age;
				if ( NearAt > 0 && Age - NearAt >= Delay ) { Pushed = 1; Rigidbody.Wake(); Rigidbody.SetVelocity( Push, new Vector3( 0.5f, 1.2f, 0.3f ) ); }
			}
			else if ( Age >= Delay ) { Pushed = 1; Rigidbody.Wake(); Rigidbody.SetVelocity( Push, Vector3.Zero ); }
		}

		if ( Kick != 0 && town.IsValid() && Age - LastKick > 0.4f )
		{
			var d = ( WorldPosition - town.Feet );
			var moving = town.Motion.WithZ( 0 );
			if ( d.WithZ( 0 ).Length < KickReach && d.z > -10 && d.z < 40 && moving.Length > 20 )
			{
				// a nudge along the walker's way, a little sideways off the leg, a little up
				var away = d.WithZ( 0 ).Normal;
				var v = moving * 0.9f + away * 40 + Vector3.Up * 35;
				Rigidbody.Wake();
				Rigidbody.ApplyImpulse( v * Rigidbody.Mass );
				LastKick = Age;
			}
		}
		if ( ShakeOnSwitch >= 0 )
		{
			// rattles while the machine catches and roars up (and once more when it is worked)
			foreach ( var s in Scene.All<Switch>() )
			{
				if ( s.Index != ShakeOnSwitch ) continue;
				if ( Started == 0 ) { SeenUses = s.Uses; Started = 1; }
				bool kick = s.Uses != SeenUses;
				bool roaring = s.IsOn != 0 && s.Fade > 0.02f && s.Fade < 0.7f;
				int beat = (int)MathF.Floor( Age / 0.22f );
				if ( kick || ( roaring && beat != (int)MathF.Floor( ( Age - dt ) / 0.22f ) ) )
				{
					uint roll = Random.Hash( (uint)beat, (uint)ComponentIndex + 19u );
					var jolt = new Vector3( Random.Float( roll ) - 0.5f, Random.Float( Random.Hash( roll, 1u ) ) - 0.5f, 0.5f + 0.5f * Random.Float( Random.Hash( roll, 2u ) ) ) * ( kick ? 40 : 28 );
					Rigidbody.Wake();
					Rigidbody.ApplyImpulse( jolt * Rigidbody.Mass );
				}
				SeenUses = s.Uses;
			}
		}
	}

	protected override void OnCollisionStart( Collision c )
	{
		float speed = c.Contact.NormalSpeed;
		if ( speed < 30 || Age - LastSound < 0.12f ) return;
		LastSound = Age;
		// what it is decides the sound; a soft floor dulls a hard thing a little
		int k = Town.Kind( Acoustic );
		int first = Sfx.BallHard, count = Sfx.BallHardCount;
		if ( k == 1 ) { first = Sfx.BallWood; count = Sfx.BallWoodCount; }
		if ( k == 2 || k == 5 || k == 7 ) { first = Sfx.BallSoft; count = Sfx.BallSoftCount; }
		if ( k == 3 ) { first = Sfx.BallGlass; count = Sfx.BallGlassCount; }
		if ( k == 4 ) { first = Sfx.BallMetal; count = Sfx.BallMetalCount; }
		var other = c.Other.GameObject.Get<Surface>();
		float damp = other.IsValid() && Town.Kind( other.Acoustic ) == 2 ? 0.5f : 1;
		uint roll = Random.Hash( (uint)ComponentIndex, (uint)Time.Tick );
		Sound.PlayAt( first + (int)( roll % (uint)count ), c.Contact.Point, MathX.Clamp( speed / 420, 0.12f, 0.9f ) * Loudness * damp,
			0.9f + 0.2f * Random.Float( Random.Hash( roll, 1u ) ), 2800 );
	}
}
