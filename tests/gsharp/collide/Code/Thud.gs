// tests/gsharp/collide: OnCollisionStart / OnCollisionStop and Physics.Contacts (the Cube's thuds, Terryball's pin clacks)
public sealed class Thud : GpuComponent
{
	[State] public int Starts;
	[State] public int Stops;
	[State] public float FirstSpeed;      // impact speed of the first start (in/s)
	[State] public Vector3 FirstNormal;   // from this body towards the other
	[State] public Vector3 FirstPoint;
	[State] public float FirstImpulse;
	[State] public uint FirstOther;       // the other GameObject's id
	[State] public bool OtherIsThud;      // Collision.Other.GameObject.Get<Thud>() works
	[State] public int Touching;          // Physics.Contacts( Rigidbody ) in OnFixedUpdate
	[State] public int TouchCount;        // Physics.ContactCount
	[State] public float LoudestClack;

	protected override void OnCollisionStart( Collision c )
	{
		if ( Starts == 0 )
		{
			FirstSpeed = c.Contact.NormalSpeed;
			FirstNormal = c.Contact.Normal;
			FirstPoint = c.Contact.Point;
			FirstImpulse = c.Contact.Impulse;
			FirstOther = c.Other.GameObject.Id;
			OtherIsThud = c.Other.GameObject.Get<Thud>().IsValid();
		}
		LoudestClack = MathF.Max( LoudestClack, c.Contact.NormalSpeed );
		Starts++;
	}

	protected override void OnCollisionStop( Collision c ) { Stops++; }

	protected override void OnFixedUpdate()
	{
		int n = 0;
		foreach ( var c in Physics.Contacts( Rigidbody ) )
			if ( c.Self.Body.IsValid() && c.Other.Body.IsValid() ) n++;
		Touching = n;
		TouchCount = Physics.ContactCount( Rigidbody );
	}
}

public sealed class Floor : GpuComponent
{
	[State] public int Starts;
	[State] public Vector3 BallNormal;   // the floor's view of the ball's landing: from the floor towards the ball

	protected override void OnCollisionStart( Collision c )
	{
		Starts++;
		if ( c.Other.GameObject.Id == 2 ) BallNormal = c.Contact.Normal;
	}
}
