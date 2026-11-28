using static Sandbox.Gpu.Glsl;

// @FRAME_STRUCT@
public static class Isl
{
    public const float Inch = 0.0254f;
    // @ISL_HELPERS@
}
public static class PlanetSpace
{
    // @FRAME_HELPERS@
    public static PlanetFrame Frame()
    {
        var camera = Scene.First<HudCamera>();
        var frame = new PlanetFrame();
        frame.ObserverBodyId = 99; frame.OriginCenter = camera.FrameCenter;
        frame.TangentRight = camera.FrameRight; frame.TangentUp = camera.FrameUp;
        frame.TangentForward = camera.FrameForward;
        frame.PhysicalRadius = 1300f; frame.CurvatureRadius = camera.Flat ? 0f : 1300f;
        return frame;
    }
}

// Controlled bodies have fixed canonical poses. The actual HUD owns all of its selection/fade state.
[Order(-200)] public sealed class PlanetBody : GpuComponent
{
    [Property] public bool Active {get;set;} = true;
    [Property] public Vector3 Center {get;set;}
    [Property] public float Radius {get;set;} = 100f;
    [Property] public int OrbitIndex {get;set;} = 4;
    public int BodyId => (int)GameObject.Id;
    public float SafeRadius() => max(Radius, .1f);
    protected override bool OnRenderPixel(in Ray ray, ref float distance, ref Vector3 color)
    {
        if (!Active) return false;
        var world = PlanetSpace.CanonicalToWorldRigidIn(PlanetSpace.Frame(), Center);
        var hit = Intersect.Sphere(ray.Position, ray.Forward, Isl.ToSbox(world), Radius / Isl.Inch);
        if (!hit.Hit || hit.Near <= 0f || hit.Near >= distance) return false;
        distance = hit.Near; color = new Vector3(.025f, .045f, .09f); return true;
    }
}

[Order(-100)] public sealed class HudCamera : GpuComponent
{
    [Property] public bool Sequence {get;set;}
    [Property] public bool Flat {get;set;}
    [Property] public Vector3 FrameCenter {get;set;} = new Vector3(0f,-1300f,0f);
    [Property] public Vector3 FrameRight {get;set;} = new Vector3(1f,0f,0f);
    [Property] public Vector3 FrameUp {get;set;} = new Vector3(0f,1f,0f);
    [Property] public Vector3 FrameForward {get;set;} = new Vector3(0f,0f,1f);
    [Property] public Vector3 Eye {get;set;}
    [State] public int Frames;
    protected override void OnUpdate()
    {
        Frames++;
        float angle = Sequence ? Frames <= 8 ? -.025f : Frames <= 16 ? .002f : Frames <= 24 ? .055f : 3.14159265f : 0f;
        var forward = new Vector3(sin(angle),0f,cos(angle));
        Camera.Set(Isl.ToSbox(Eye), PlanetSpace.CameraRotation(forward,new Vector3(0f,1f,0f)),60f,.5f,4e10f);
    }
}

[Order(200)] public sealed class HudProbe : GpuComponent
{
    [Property] public bool Sequence {get;set;}
    [Property] public int ExpectedBody {get;set;} = 101;
    [Property] public int ExpectedOrbit {get;set;} = 4;
    [Property] public float ExpectedRange {get;set;} = 900f;
    [Property] public Vector2 ExpectedScreen {get;set;}
    [Property] public bool CheckOverview {get;set;}
    [Property] public int HoldStart {get;set;} = 1;
    [Property] public int HoldEnd {get;set;} = 10000;
    [Property] public int ExpectedCandidates {get;set;}
    [Property] public int ExpectedLabels {get;set;}
    [Property] public int ExpectedOccluded {get;set;}
    [Property] public int ExpectedOverflow {get;set;}
    [Property] public int RequiredOverviewId {get;set;} = -1;
    [Property] public int RequiredDimId {get;set;} = -1;
    [State] public int Samples;
    [State] public int Failures;
    [State] public int Invalid;
    [State] public float MaximumRangeError;
    [State] public float MaximumScreenError;
    [State] public float AcquiredAlpha;
    [State] public float HeldAlpha;
    [State] public float SwitchedAlpha;
    [State] public float BeforeFadeAlpha;
    [State] public float FadedAlpha;
    [State] public int AcquiredBody;
    [State] public int HeldBody;
    [State] public int SwitchedBody;
    [State] public int FadeBody;
    [State] public int FinalBody;
    [State] public float PreviousAlpha;
    [State] public int HeldSamples;
    [State] public int ReleasedSamples;
    [State] public int MaximumLabels;
    [State] public int MaximumRecords;
    [State] public bool ReleaseRestoredAim;
    [State] public Vector4 RequiredPanel;
    [State] public Vector4 DimPanel;
    [State] public Vector4 RequiredAnchor;
    [State] public int RangeUnitsChecked;
    void Check(bool condition) { if(!condition) Failures++; }
    protected override void OnUpdate()
    {
        var hud = Scene.First<WorldNavigationHud>(); var camera = Scene.First<HudCamera>();
        int frame = camera.Frames; Samples++;
        if(isnan(hud.FocusAlpha)||isinf(hud.FocusAlpha)||isnan(hud.FocusRange)||isinf(hud.FocusRange)) Invalid++;
        if(!Sequence)
        {
            Check(hud.FocusBodyId == ExpectedBody);
            if(ExpectedBody >= 0)
            {
                Check(hud.FocusOrbitIndex == ExpectedOrbit);
                MaximumRangeError = max(MaximumRangeError,abs(hud.FocusRange-ExpectedRange));
                MaximumScreenError = max(MaximumScreenError,(hud.FocusScreen-ExpectedScreen).Length);
                if(frame > 1) Check(hud.FocusAlpha >= PreviousAlpha && hud.FocusAlpha <= 1f);
            }
            else Check(hud.FocusAlpha == 0f && hud.VisibleCandidates == 0);
        }
        else
        {
            // Explicit angular poses: acquire A, hold A when B is only marginally nearer the nose,
            // choose B after a decisive turn, then turn backwards and let the existing label fade away.
            if(frame <= 16) Check(hud.FocusBodyId == 101);
            if(frame >= 17 && frame <= 24) Check(hud.FocusBodyId == 102);
            if(frame == 8) { AcquiredBody=hud.FocusBodyId; AcquiredAlpha=hud.FocusAlpha; }
            if(frame == 16) { HeldBody=hud.FocusBodyId; HeldAlpha=hud.FocusAlpha; }
            if(frame == 17) { SwitchedBody=hud.FocusBodyId; SwitchedAlpha=hud.FocusAlpha; }
            if(frame == 24) BeforeFadeAlpha=hud.FocusAlpha;
            if(frame == 32) { FadeBody=hud.FocusBodyId; FadedAlpha=hud.FocusAlpha; }
            if(frame > 25) Check(hud.FocusAlpha <= PreviousAlpha);
            if(frame >= 68) Check(hud.FocusBodyId == -1 && hud.FocusAlpha == 0f);
        }
        PreviousAlpha=hud.FocusAlpha; FinalBody=hud.FocusBodyId;
        if(CheckOverview) CheckOverviewState(hud,frame);
    }

    void CheckOverviewState(WorldNavigationHud hud, int frame)
    {
        bool held = frame >= HoldStart && frame <= HoldEnd;
        Check(hud.Overview == held);
        if(!held)
        {
            Check(hud.OverviewLabels == 0 && hud.OverviewRecords == 0 && hud.OverviewCandidates == 0 && hud.OverviewOverflow == 0);
            if(frame > HoldEnd) { ReleasedSamples++; ReleaseRestoredAim = hud.FocusBodyId == ExpectedBody && hud.FocusAlpha > 0f; }
            return;
        }
        HeldSamples++;
        Check(hud.OverviewCandidates == ExpectedCandidates && hud.OverviewLabels == ExpectedLabels);
        Check(hud.OverviewOccluded == ExpectedOccluded && hud.OverviewOverflow == ExpectedOverflow);
        Check(hud.OverviewRecords <= WorldNavigationHud.OverviewRecordBudget);
        MaximumLabels=max(MaximumLabels,hud.OverviewLabels); MaximumRecords=max(MaximumRecords,hud.OverviewRecords);
        bool required = RequiredOverviewId < 0, dim = RequiredDimId < 0;
        float width = 1080f * iResolution.x / iResolution.y;
        for(int i=0;i<hud.OverviewLabels;i++)
        {
            var panel=hud.OverviewPanels[i]; var anchor=hud.OverviewAnchors[i]; var identity=hud.OverviewIdentity[i];
            Check(panel.x>=0f && panel.y>=0f && panel.x+panel.z<=width+.01f && panel.y+panel.w<=1080f);
            Check(anchor.x>=0f && anchor.x<=width && anchor.y>=0f && anchor.y<=1080f && anchor.z>=0f);
            if(isnan(anchor.x)||isinf(anchor.x)||isnan(anchor.z)||isinf(anchor.z)) Invalid++;
            if(identity.x==RequiredOverviewId) { required=true; RequiredPanel=panel; RequiredAnchor=anchor; }
            if(identity.x==RequiredDimId) { dim=identity.z==1; DimPanel=panel; }
            for(int j=0;j<i;j++)
            {
                var other=hud.OverviewPanels[j];
                Check(identity.x!=hud.OverviewIdentity[j].x);
                Check(panel.x>=other.x+other.z || other.x>=panel.x+panel.z || panel.y>=other.y+other.w || other.y>=panel.y+panel.w);
            }
        }
        Check(required && dim);
        Check(RinggateRaster.RangeUnit(999f)==0 && RinggateRaster.RangeUnit(1000f)==1);
        Check(RinggateRaster.RangeUnit(999999f)==1 && RinggateRaster.RangeUnit(1000000f)==2);
        Check(RinggateRaster.RangeUnit(1e9f)==3 && RinggateRaster.RangeUnit(1e12f)==4);
        RangeUnitsChecked+=6;
    }
}
