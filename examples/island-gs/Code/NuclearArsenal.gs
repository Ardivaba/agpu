using static Sandbox.Gpu.Glsl;

/// <summary>One input owner assigns reusable warhead slots before their parallel simulation dispatch.</summary>
[Title( "Warhead Arsenal" ), Category( "Island" ), Icon( "rocket_launch" ), Order( 70 )]
public sealed class NuclearArsenal : GpuComponent
{
	[Property] public float FireInterval { get; set; } = 0f;
	[Property] public bool ShowControls { get; set; } = true;
	[State] public float CooldownRemaining;
	[State] public int SelectedSlot = -1;
	[State] public int FireTick = -1;
	[State] public int DetonateSlot = -1;
	[State] public int DetonateTick = -1;
	[State] public int Fired;
	[State] public int RejectedCooldown;
	[State] public int RejectedFull;
	[State] public int ActiveBlasts;
	[State] public int ActiveProjectiles;
	[State] public int FreeSlots;

	void CountSlots()
	{
		ActiveBlasts = 0; ActiveProjectiles = 0; FreeSlots = 0;
		foreach ( var weapon in Scene.All<NuclearWarhead>() )
		{
			if ( !weapon.Active || weapon.Slot < 0 || weapon.Slot > 3 ) continue;
			if ( weapon.Stage == 0 ) FreeSlots++;
			else if ( weapon.Stage == 1 ) ActiveProjectiles++;
			else if ( weapon.Stage == 2 ) ActiveBlasts++;
		}
	}
	protected override void OnFixedUpdate()
	{
		CooldownRemaining = max( CooldownRemaining - Time.Delta, 0f );
		FireTick = -1; SelectedSlot = -1; DetonateTick = -1; DetonateSlot = -1;
		CountSlots();
		var ship = Scene.First<IslandShip>();
		if ( !ship.IsValid() || !ship.Piloting ) return;
		if ( sgKeyPressed( Keys.MouseLeft ) > 0.5f )
		{
			if ( CooldownRemaining > 0.0001f ) RejectedCooldown++;
			else
			{
				int choice = 4;
				foreach ( var weapon in Scene.All<NuclearWarhead>() )
					if ( weapon.Active && weapon.Stage == 0 && weapon.Slot >= 0 && weapon.Slot < choice ) choice = weapon.Slot;
				if ( choice < 4 )
				{
					SelectedSlot = choice; FireTick = Time.Tick; Fired++;
					CooldownRemaining = max( FireInterval, 0f );
				}
				else RejectedFull++;
			}
		}
		if ( sgKeyPressed( 82 ) > 0.5f )
		{
			int newest = -1;
			foreach ( var weapon in Scene.All<NuclearWarhead>() )
			{
				if ( !weapon.Active || weapon.Stage != 1 || weapon.LaunchSequence <= newest ) continue;
				newest = weapon.LaunchSequence; DetonateSlot = weapon.Slot;
			}
			if ( DetonateSlot >= 0 ) DetonateTick = Time.Tick;
		}
	}
	protected override void OnUpdate()
	{
		// Detonations happen after the arsenal's fixed callback. Refresh before fragment lighting consumes this gate.
		CountSlots();
		var ship = Scene.First<IslandShip>();
		if ( !ShowControls || !ship.IsValid() || !ship.Piloting ) return;
		Ui.Begin();
		var style = UiStyle.Text with { FontSize = 17f, FontColor = new Color( 1f, 0.78f, 0.42f ), TextAlign = TextAlign.MiddleCenter };
		var screen = Ui.Screen;
		string status = FreeSlots == 0 ? "ALL FOUR WARHEADS ACTIVE" : CooldownRemaining > 0.01f ? $"RELOAD {CooldownRemaining:0.0}s" : $"READY {FreeSlots}/4";
		Ui.Text( new Rect( 20f, screen.Height - 101f, screen.Width - 40f, 24f ), $"THERMONUCLEAR   {status}   Left mouse launch   R detonate latest in flight", style );
		Ui.End();
	}
}
