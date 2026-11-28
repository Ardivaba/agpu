/// <summary>
/// A swarm: the GameObject's ParticleEmitter bursts its creatures once (Lifetime 0: they live until cleared), and
/// OnParticle steers every one of them on the GPU each step: boids (cohesion, alignment, separation from
/// Particles.Flock), a pull back to the centre, and a shy distance from the camera. The wing sound comes from how many
/// fly near the camera and how fast (the emitter's statistics), synthesised in OnAudio.
/// </summary>
[Title( "Flock" ), Category( "Particles" ), Icon( "flutter_dash" )]
public sealed class Flock : GpuComponent
{
	[Property, Range( 0, 400 )] public float Radius { get; set; } = 120;
	[Property] public float Speed { get; set; } = 140;
	[Property] public float Cohesion { get; set; } = 1.2f;
	[Property] public float Alignment { get; set; } = 2.0f;
	[Property] public float Separation { get; set; } = 160;
	[Property] public float Shyness { get; set; } = 90;
	[Property] public Color Glow { get; set; } = new Color( 1f, 0.75f, 0.3f );

	protected override void OnParticle( ref Particle p )
	{
		float dt = Particles.Delta;
		var f = Particles.Flock( p.Position );
		var v = p.Velocity;
		var steer = Vector3.Zero;
		if ( f.Count > 1 )
		{
			steer += (f.Centre - p.Position) * Cohesion;
			steer += (f.Velocity - v) * Alignment;
			steer += f.Away * Separation;
		}
		// stay round the centre, a little flattened
		var home = WorldPosition - p.Position;
		float d = home.Length;
		if ( d > Radius ) steer += home * (d - Radius) / d * 6;
		// swirl round the vertical axis so the cloud keeps moving
		steer += new Vector3( -home.y, home.x, 0 ).Normal * 30;
		// shy away from the camera
		var away = p.Position - Camera.Main.WorldPosition;
		float ad = away.Length;
		if ( ad < Shyness * 2 ) steer += away / MathF.Max( ad, 1 ) * (Shyness * 2 - ad) * 8;
		v += steer * dt;
		float s = v.Length;
		float want = Speed * (0.7f + 0.6f * Random.Float( p.Seed ));
		v = v / MathF.Max( s, 1e-3f ) * MathX.Lerp( s, want, 1 - MathF.Exp( -2 * dt ) );
		p.Velocity = v;
		// wing beat: a flicker per creature
		float beat = 0.55f + 0.45f * MathF.Sin( Time.Now * (18 + 10 * Random.Float( p.Seed + 7 )) + p.Seed % 100 );
		p.Color = Glow * (0.6f + 0.8f * beat);
	}

	protected override Vector2 OnAudio( float t )
	{
		var e = Particles.Emitter( GameObject );
		float near = e.Nearby, speed = e.NearbySpeed;
		if ( near < 0.01f ) return Vector2.Zero;
		// a cloud of wings: noise shaped by a fast flutter, louder and brighter as more fly close and fast
		float flutter = 0.5f + 0.5f * MathF.Sin( MathF.Tau * Audio.Oscillator( 0, 22 + speed * 0.05f ) );
		float hum = MathF.Sin( MathF.Tau * Audio.Oscillator( 1, 140 + speed * 0.4f ) );
		float amp = MathX.Clamp( near / 400, 0, 1 ) * 0.25f;
		float mono = (Audio.Noise() * 0.7f + hum * 0.3f) * flutter * amp;
		return Audio.At( e.Centre, mono, 4000 );
	}
}
