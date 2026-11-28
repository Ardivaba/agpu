using static Sandbox.Gpu.Glsl;
[Order(50)] public sealed class NormalProbe : GpuComponent
{
	[State] public int WorkCount;
	[State] public int Samples;
	[State] public int Analytic;
	[State] public int Fallback;
	[State] public int Invalid;
	[State] public int Failures;
	[State] public int MaxAngleMicroDegrees;
	[State,Size(32)] public int[] Histogram;
	[State] public Vector4 FirstError;
	[Local] int Ticks;
	protected override void OnFixedUpdate() { WorkCount=++Ticks==3?524288:0; }
	[Kernel(Threads=524288,Local=128,Count=nameof(WorkCount))]
	void Compare(uint id)
	{
		var terrain=Scene.First<Terrain>();var trace=CaveShelter.PrepareTrace();
		float z=-10.5f+14.5f*(id%512)/511f,y=.05f+4.7f*((id/512)%512)/511f;
		float x=-4.8f+9.6f*((id*13)%512)/511f,side=(id&1)==0?1f:-1f,offset=((int)(id%7)-3)*.01f;
		var p=new Vector3(CaveShelter.WallX(side,y,z)+offset,y,z);
		if(id%4==1)p=new Vector3(x,CaveShelter.LocalFloor(x,z)+offset,z);
		if(id%4==2)p=new Vector3(x,y,CaveShelter.BackZ(x,y)+offset);
		if(id%4==3){float fy=0f,wx=0f;for(int i=0;i<5;i++){wx=CaveShelter.WallX(side,fy,z);fy=CaveShelter.LocalFloor(wx,z);}p=new Vector3(wx,fy+offset,z);}
		if(id%16==0){p.y=CaveShelter.Shoulder(z)+offset;p.x=CaveShelter.WallX(side,p.y,z);}
		if(trace.Count!=0){var f=trace.Forward;var xz=new Vector2(-f.y,f.x)*(p.x*trace.Dimensions.x/6.9f)+f*((p.z+3.5f)*trace.Dimensions.z/6.9f+trace.Dimensions.w);p=trace.Origin+new Vector3(xz.x,p.y*trace.Dimensions.y/4.05f,xz.y);}
		var actual=terrain.SolidNormal(p);var expected=terrain.ReferenceNormal(p);
		float angle=MathF.Atan2(cross(actual,expected).Length,Math.Clamp(dot(actual,expected),-1f,1f))*57.295779513f;
		if(!(angle>=0f&&angle<=180f))Atomic.Add(ref Invalid,1);
		Atomic.Max(ref MaxAngleMicroDegrees,(int)MathF.Ceiling(angle*1000000f));
		Atomic.Add(ref Histogram[Math.Clamp((int)(angle/.005f),0,31)],1);
		if(angle>.1f&&Atomic.Add(ref Failures,1)==0)FirstError=new Vector4(p,angle);
		if(terrain.UsesAnalytic(p))Atomic.Add(ref Analytic,1);else Atomic.Add(ref Fallback,1);
		Atomic.Add(ref Samples,1);
	}
}
