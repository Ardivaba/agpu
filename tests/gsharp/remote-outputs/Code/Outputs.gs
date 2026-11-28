using static Sandbox.Gpu.Glsl;

public sealed class OutputDonor : GpuComponent
{
	[Property] public float Seed { get; set; } = 4f;

	public float Produce( float input, out float scalar, out Vector3 vector )
	{
		scalar = Seed * 2f + input;
		vector = new Vector3( input, Seed, input + Seed );
		return scalar + vector.z;
	}

	public float Change( ref float scalar, ref Vector3 vector )
	{
		scalar = scalar * Seed + 3f;
		vector += new Vector3( Seed, Seed * 2f, Seed * 3f );
		return scalar + vector.z;
	}
}

public sealed class OutputProbe : GpuComponent
{
	[State] public bool PresentValid;
	[State] public bool AbsentValid;
	[State] public float PresentOutReturn;
	[State] public float PresentOutScalar;
	[State] public Vector3 PresentOutVector;
	[State] public float PresentRefReturn;
	[State] public float PresentRefScalar;
	[State] public Vector3 PresentRefVector;
	[State] public float AbsentOutReturn;
	[State] public float AbsentOutScalar;
	[State] public Vector3 AbsentOutVector;
	[State] public float AbsentRefReturn;
	[State] public float AbsentRefScalar;
	[State] public Vector3 AbsentRefVector;

	protected override void OnFixedUpdate()
	{
		var donor = Scene.First<OutputDonor>();
		var missing = GameObject.Get<OutputDonor>();
		PresentValid = donor.IsValid();
		AbsentValid = missing.IsValid();

		float value = -101f;
		var vector = new Vector3( -1f, -2f, -3f );
		PresentOutReturn = donor.Produce( 5f, out value, out vector );
		PresentOutScalar = value;
		PresentOutVector = vector;

		value = 5f;
		vector = new Vector3( 1f, 2f, 3f );
		PresentRefReturn = donor.Change( ref value, ref vector );
		PresentRefScalar = value;
		PresentRefVector = vector;

		value = -101f;
		vector = new Vector3( -1f, -2f, -3f );
		AbsentOutReturn = missing.Produce( 5f, out value, out vector );
		AbsentOutScalar = value;
		AbsentOutVector = vector;

		value = 5f;
		vector = new Vector3( 1f, 2f, 3f );
		AbsentRefReturn = missing.Change( ref value, ref vector );
		AbsentRefScalar = value;
		AbsentRefVector = vector;
	}
}
