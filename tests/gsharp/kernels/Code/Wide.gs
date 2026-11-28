/// <summary>A type with more than the old limit of 64 fields (100 here, 60 of them inherited) runs.</summary>
public abstract class WideShow : GpuComponent
{
	[State] public int S0;
	[State] public int S1;
	[State] public int S2;
	[State] public int S3;
	[State] public int S4;
	[State] public int S5;
	[State] public int S6;
	[State] public int S7;
	[State] public int S8;
	[State] public int S9;
	[State] public int S10;
	[State] public int S11;
	[State] public int S12;
	[State] public int S13;
	[State] public int S14;
	[State] public int S15;
	[State] public int S16;
	[State] public int S17;
	[State] public int S18;
	[State] public int S19;
	[State] public int S20;
	[State] public int S21;
	[State] public int S22;
	[State] public int S23;
	[State] public int S24;
	[State] public int S25;
	[State] public int S26;
	[State] public int S27;
	[State] public int S28;
	[State] public int S29;
	[State] public int S30;
	[State] public int S31;
	[State] public int S32;
	[State] public int S33;
	[State] public int S34;
	[State] public int S35;
	[State] public int S36;
	[State] public int S37;
	[State] public int S38;
	[State] public int S39;
	[State] public int S40;
	[State] public int S41;
	[State] public int S42;
	[State] public int S43;
	[State] public int S44;
	[State] public int S45;
	[State] public int S46;
	[State] public int S47;
	[State] public int S48;
	[State] public int S49;
	[State] public int S50;
	[State] public int S51;
	[State] public int S52;
	[State] public int S53;
	[State] public int S54;
	[State] public int S55;
	[State] public int S56;
	[State] public int S57;
	[State] public int S58;
	[State] public int S59;
}

public sealed class Wide : WideShow
{
	[State] public int W0;
	[State] public int W1;
	[State] public int W2;
	[State] public int W3;
	[State] public int W4;
	[State] public int W5;
	[State] public int W6;
	[State] public int W7;
	[State] public int W8;
	[State] public int W9;
	[State] public int W10;
	[State] public int W11;
	[State] public int W12;
	[State] public int W13;
	[State] public int W14;
	[State] public int W15;
	[State] public int W16;
	[State] public int W17;
	[State] public int W18;
	[State] public int W19;
	[State] public int W20;
	[State] public int W21;
	[State] public int W22;
	[State] public int W23;
	[State] public int W24;
	[State] public int W25;
	[State] public int W26;
	[State] public int W27;
	[State] public int W28;
	[State] public int W29;
	[State] public int W30;
	[State] public int W31;
	[State] public int W32;
	[State] public int W33;
	[State] public int W34;
	[State] public int W35;
	[State] public int W36;
	[State] public int W37;
	[State] public int W38;
	[State] public int W39;

	protected override void OnFixedUpdate()
	{
		S0 = 1;
		S59 = 59;
		W0 = 100;
		W39 = 139;
	}
}
