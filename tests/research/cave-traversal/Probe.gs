using static Sandbox.Gpu.Glsl;
[Order(50)] public sealed class TraversalProbe : GpuComponent
{
	[Property] public bool FineReference { get; set; } = true;
	[Property] public int TotalRays { get; set; } = 8192;
	[State] public int WorkCount;
	[State] public int Samples;
	[State] public int ReferenceExhausted;
	[State] public int InteriorEligible;
	[State] public int CoordinateWork;
	[State] public int CoordinateSamples;
	[State] public int CoordinateFailures;
	[State] public int SignificantCoordinateSignChanges;
	[State] public int MaxCoordinateErrorMicrometres;
	[State, Size(4)] public int[] Missed;
	[State, Size(4)] public int[] Spurious;
	[State, Size(4)] public int[] LargeErrors;
	[State, Size(4)] public int[] MaxErrorMicrometres;
	[State, Size(4)] public int[] ChangedHitClass;
	[State, Size(4)] public Vector4[] FirstError;
	[Local] int Ticks;
	protected override void OnFixedUpdate() { Ticks++; WorkCount=Ticks>=3&&(Ticks-3)*256<TotalRays?256:0; CoordinateWork=Ticks==3?1048576:0; }
	[Kernel(Threads=1048576,Local=128,Count=nameof(CoordinateWork))]
	void CompareCoordinates(uint id)
	{
		var trace=CaveShelter.PrepareTrace();
		if(trace.Count!=1||trace.HasProfile)return;
		var forward=trace.Forward;
		var target=new Vector3(-5.7f+11.4f*(id%128)/127f,-.1f+5f*((id/128)%128)/127f,-10.5f+14.62f*(id/16384)/63f);
		var xz=new Vector2(-forward.y,forward.x)*(target.x*trace.Dimensions.x/6.9f)+forward*((target.z+3.5f)*trace.Dimensions.z/6.9f+trace.Dimensions.w);
		var world=trace.Origin+new Vector3(xz.x,target.y*trace.Dimensions.y/4.05f,xz.y);
		var ro=trace.Origin+new Vector3(-320f+640f*(id%101)/100f,4f+70f*(id%113)/112f,-320f+640f*(id%127)/126f);
		var offset=world-ro;var rd=offset.Normal;float t=offset.Length;
		float expected=CaveShelter.TraceDistance(trace,ro+rd*t);
		float actual=CaveShelter.CanonicalDistance(trace,CaveShelter.CanonicalOrigin(trace,ro)+CaveShelter.CanonicalDirection(trace,rd)*t);
		float error=MathF.Abs(actual-expected);
		// Positive distances outside the conservative box deliberately use a cheaper bound.
		// Only negative air distances control marching; include either negative side to cover surface sign changes.
		if(actual<0f||expected<0f){
			Atomic.Max(ref MaxCoordinateErrorMicrometres,(int)MathF.Ceiling(error*1000000f));
			if(error>.0002f)Atomic.Add(ref CoordinateFailures,1);
		}
		if((actual<0f)!=(expected<0f)&&MathF.Abs(expected)>.0002f)Atomic.Add(ref SignificantCoordinateSignChanges,1);
		Atomic.Add(ref CoordinateSamples,1);
	}
	void Observe(int variant,float actual,float baseline,float fine,Vector3 ro)
	{
		if((actual<0f)!=(baseline<0f))Atomic.Add(ref ChangedHitClass[variant],1);
		if(actual<0f&&fine>=0f)Atomic.Add(ref Missed[variant],1);
		if(actual>=0f&&fine<0f)Atomic.Add(ref Spurious[variant],1);
		if(actual>=0f&&fine>=0f){
			float error=MathF.Abs(actual-fine);
			Atomic.Max(ref MaxErrorMicrometres[variant],(int)MathF.Ceiling(error*1000000f));
			if(error>.003f&&Atomic.Add(ref LargeErrors[variant],1)==0)FirstError[variant]=new Vector4(ro,error);
		}
	}
	[Kernel(Threads=256,Local=64,Count=nameof(WorkCount))]
	void Compare(uint lane)
	{
		uint id=(uint)(Ticks-3)*256+lane;
		if(id>=(uint)TotalRays)return;
		var terrain=Scene.First<Terrain>();var trace=CaveShelter.PrepareTrace();
		float u=(id%128)/127f,v=((id/128)%64)/63f;
		var ro=new Vector3(19f,11.85f,42f);
		var target=new Vector3(12.5f+11f*u,9.8f+6.4f*v,28f);
		var rd=(target-ro).Normal;
		if(id%8==1){ro=new Vector3(18f,11.85f,32f);float a=u*6.283185307f,h=-.98f+1.96f*v;rd=new Vector3(MathF.Cos(a)*MathF.Sqrt(1f-h*h),h,MathF.Sin(a)*MathF.Sqrt(1f-h*h));}
		if(id%8==2){ro=new Vector3(18f,10.23f,35f);target=new Vector3(14f+8f*u,10.18f+.04f*v,27.8f);rd=(target-ro).Normal;}
		if(id%8==3){ro=new Vector3(13f+10f*u,11.4f+2f*v,43f);target=new Vector3(14f+8f*u,11.4f+2f*v,29f);rd=(target-ro).Normal;}
		if(id%8==4){ro=new Vector3(18f,18f,31f);rd=new Vector3(-.8f+1.6f*u,-1f,-.8f+1.6f*v).Normal;}
		if(id%8>=5){
			float z=-9.8f+12.5f*u,y=.12f+3.7f*v,side=id%2==0?1f:-1f;
			float x=CaveShelter.WallX(side,y,z);
			var p=new Vector3(18f+x,10.2f+y,31f-z);
			var n=terrain.SolidNormal(p);
			ro=p+n*.001f;
			var tangent=cross(n,new Vector3(0f,1f,0f));
			if(tangent.Length<.01f)tangent=cross(n,new Vector3(1f,0f,0f));
			rd=(tangent.Normal+n*((int)(id%3)-1)*.0002f).Normal;
		}
		float baseline=terrain.ReferenceMarch(Scene.First<Grass>(),ro,rd,.00005f,40f,0f);
		float fine=FineReference?terrain.FineMarch(ro,rd,.00005f,40f):baseline;
		if(fine==-2f){Atomic.Add(ref ReferenceExhausted,1);return;}
		Observe(0,baseline,baseline,fine,ro);
		Observe(1,terrain.StepMarch(Scene.First<Grass>(),ro,rd,.00005f,40f,0f),baseline,fine,ro);
		Observe(2,terrain.RayMarch(Scene.First<Grass>(),ro,rd,.00005f,40f,0f),baseline,fine,ro);
		Observe(3,terrain.March(Scene.First<Grass>(),ro,rd,.00005f,40f,0f),baseline,fine,ro);
		if(trace.Count==1&&!trace.HasProfile&&trace.Extent.x>=-10.5f)Atomic.Add(ref InteriorEligible,1);
		Atomic.Add(ref Samples,1);
	}
}
