using static Sandbox.Gpu.Glsl;

public sealed class ProjectionProbe : GpuComponent
{
	[State] public float RoundTripError;
	[State] public float DirectionError;
	[State] public float NormalError;
	[State] public float TangentError;
	[State] public float CameraError;
	[State] public int Samples;
	[State] public Vector4 Worst;
	[State] public Vector3 Expected;
	[State] public Vector3 Actual;
	[State] public float AntipodeError;
	[State] public int FrameSamples;
	[State] public int LastBodyId;
	[State] public float FramePointError;
	[State] public float FrameDirectionError;
	[State] public float FrameNormalError;
	[State] public float FrameTangentError;
	[State] public float FrameVelocityError;
	[State] public float FrameVelocityDerivativeError;
	[State] public float FrameHandednessError;
	[State] public float FrameTransportReturnError;
	[State] public float FrameTransportJump;
	[State] public int TransportSamples;
	[State] public float BodyFrameError;
	[State] public int BodyFrameSamples;
	protected override void OnFixedUpdate()
	{
		if ( Samples > 0 ) return;
		var antipode = new Vector3( 0f, -2600f, 0f );
		var poleChart = PlanetSpace.ToLocalAt( antipode, 1300f );
		AntipodeError = max( length( PlanetSpace.ToWorldAt( poleChart, 1300f ) - antipode ), abs( poleChart.x - 4084.07045f ) );
		for ( int ri = 0; ri < 4; ri++ )
		{
			float radius = ri == 0 ? 0f : ri == 1 ? 1300f : ri == 2 ? 8000f : 1000000f;
			for ( int i = 0; i < 80; i++ )
			{
				float angle = i * 2.399963f;
				float distance = i < 40 ? i * 0.37f : (i - 39) * 8f;
				var p = new Vector3( cos( angle ) * distance, (i % 7 - 2) * 1.13f, sin( angle ) * distance );
				var world = PlanetSpace.ToWorldAt( p, radius );
				float error = length( PlanetSpace.ToLocalAt( world, radius ) - p );
				if ( error > RoundTripError ) { Worst = new Vector4( radius, i, world.x, world.z ); Expected = p; Actual = PlanetSpace.ToLocalAt( world, radius ); }
				RoundTripError = max( RoundTripError, error );
				var n = normalize( new Vector3( 0.3f, 1f, -0.17f ) );
				var v = normalize( new Vector3( 0.7f, -0.2f, 1f ) );
				DirectionError = max( DirectionError, length( PlanetSpace.DirectionToLocalAt( p, PlanetSpace.DirectionToWorldAt( p, v, radius ), radius ) - v ) );
				var wn = PlanetSpace.NormalToWorld( p, n );
				NormalError = max( NormalError, length( PlanetSpace.NormalToLocal( p, wn ) - n ) );
				var tangent = normalize( cross( n, new Vector3( 0, 0, 1 ) ) );
				var dt = normalize( PlanetSpace.ToWorld( p + tangent * 0.1f ) - PlanetSpace.ToWorld( p - tangent * 0.1f ) );
				TangentError = max( TangentError, abs( dot( wn, dt ) ) );
				var up = PlanetSpace.DirectionToWorld( p, new Vector3( 0, 1, 0 ) );
				var forward = PlanetSpace.DirectionToWorld( p, new Vector3( 0, 0, 1 ) );
				var q = PlanetSpace.CameraRotation( forward, up );
				CameraError = max( CameraError, max( length( Isl.DirFromSbox( q.Forward ) - forward ), length( Isl.DirFromSbox( q.Up ) - up ) ) );
				Samples++;
			}
		}
		var frame = new PlanetFrame();
		frame.ObserverBodyId = 100;
		frame.OriginCenter = new Vector3( 6200f, 1100f, -8400f );
		frame.PhysicalRadius = 1300f;
		frame.TangentUp = new Vector3( 0.4f, 0.8f, 0.3f ).Normal;
		frame.TangentRight = cross( frame.TangentUp, new Vector3( 0f, 0f, 1f ) ).Normal;
		frame.TangentForward = cross( frame.TangentRight, frame.TangentUp ).Normal;
		for ( int ri = 0; ri < 5; ri++ )
		{
			frame.CurvatureRadius = ri == 0 ? 0f : ri == 1 ? 1300f : ri == 2 ? 8000f : ri == 3 ? 1000000f : 130000000f;
			var foreign = frame.OriginCenter + new Vector3( 6200f, 1900f, -8400f );
			var otherFrame = PlanetSpace.FrameForBody( frame, 211 );
			var projected = PlanetSpace.CanonicalToWorldIn( otherFrame, foreign );
			var rigid = PlanetSpace.FrameVector( frame, foreign - frame.OriginCenter ) - new Vector3( 0f, frame.PhysicalRadius, 0f );
			BodyFrameError = max( BodyFrameError, (projected - rigid).Length );
			BodyFrameError = max( BodyFrameError, (PlanetSpace.WorldToCanonicalIn( otherFrame, projected ) - foreign).Length );
			BodyFrameError = max( BodyFrameError, abs( PlanetSpace.FrameForBody( frame, frame.ObserverBodyId ).CurvatureRadius - frame.CurvatureRadius ) );
			BodyFrameSamples++;
			for ( int i = 0; i < 64; i++ )
			{
				float angle = i * 2.399963f;
				float arc = i * 43f;
				var chart = new Vector3( cos( angle ) * arc, (i % 9 - 2) * 29f, sin( angle ) * arc );
				var canonical = frame.OriginCenter + PlanetSpace.CanonicalVector( frame, PlanetSpace.ToWorldAt( chart, frame.PhysicalRadius ) + new Vector3( 0f, frame.PhysicalRadius, 0f ) );
				var world = PlanetSpace.CanonicalToWorldIn( frame, canonical );
				FramePointError = max( FramePointError, (PlanetSpace.WorldToCanonicalIn( frame, world ) - canonical).Length );
				var v = new Vector3( 0.7f, -0.2f, 1f ).Normal;
				var n = new Vector3( 0.3f, 1f, -0.17f ).Normal;
				var direction = PlanetSpace.CanonicalDirectionToWorldIn( frame, canonical, v );
				FrameDirectionError = max( FrameDirectionError, (PlanetSpace.WorldDirectionToCanonicalIn( frame, world, direction ) - v).Length );
				var normal = PlanetSpace.CanonicalNormalToWorldIn( frame, canonical, n );
				FrameNormalError = max( FrameNormalError, (PlanetSpace.WorldNormalToCanonicalIn( frame, world, normal ) - n).Length );
				var tangent = cross( n, new Vector3( 0f, 0f, 1f ) ).Normal;
				var finiteTangent = (PlanetSpace.CanonicalToWorldIn( frame, canonical + tangent * 0.1f ) - PlanetSpace.CanonicalToWorldIn( frame, canonical - tangent * 0.1f )).Normal;
				FrameTangentError = max( FrameTangentError, abs( dot( normal, finiteTangent ) ) );
				var velocity = PlanetSpace.CanonicalVelocityToWorldIn( frame, canonical, v );
				FrameVelocityError = max( FrameVelocityError, (PlanetSpace.WorldVelocityToCanonicalIn( frame, world, velocity ) - v).Length );
				var finiteVelocity = (PlanetSpace.CanonicalToWorldIn( frame, canonical + v * 0.1f ) - PlanetSpace.CanonicalToWorldIn( frame, canonical - v * 0.1f )) * 5f;
				FrameVelocityDerivativeError = max( FrameVelocityDerivativeError, (finiteVelocity - velocity).Length );
				FrameSamples++;
			}
		}
		frame.CurvatureRadius = frame.PhysicalRadius;
		var opposite = frame.OriginCenter - frame.TangentUp * (frame.PhysicalRadius + 40f);
		FramePointError = max( FramePointError, (PlanetSpace.WorldToCanonicalIn( frame, PlanetSpace.CanonicalToWorldIn( frame, opposite ) ) - opposite).Length );
		var transportUp = new Vector3( 0f, 1f, 0f );
		var transportRight = new Vector3( 1f, 0f, 0f );
		var heading = new Vector3( 0.7f, 0f, 0.3f ).Normal;
		float turn = 8f * 3.14159265f / 1024f;
		for ( int i = 0; i < 1024; i++ )
		{
			var nextUp = (transportUp * cos( turn ) + heading * sin( turn )).Normal;
			heading = (heading * cos( turn ) - transportUp * sin( turn )).Normal;
			var axis = cross( transportUp, nextUp );
			var nextRight = transportRight + cross( axis, transportRight ) + cross( axis, cross( axis, transportRight ) ) / (1f + dot( transportUp, nextUp ));
			nextRight = (nextRight - nextUp * dot( nextRight, nextUp )).Normal;
			FrameTransportJump = max( FrameTransportJump, (nextRight - transportRight).Length );
			var nextForward = cross( nextRight, nextUp ).Normal;
			FrameHandednessError = max( FrameHandednessError, abs( dot( cross( nextRight, nextUp ), nextForward ) - 1f ) );
			transportUp = nextUp;
			transportRight = nextRight;
			TransportSamples++;
		}
		FrameTransportReturnError = max( (transportUp - new Vector3( 0f, 1f, 0f )).Length, (transportRight - new Vector3( 1f, 0f, 0f )).Length );
		var last = PlanetSpace.NearestBody( new Vector3( 5200000f, 0f, 0f ) );
		LastBodyId = last.IsValid() ? last.BodyId : -1;
	}
}
