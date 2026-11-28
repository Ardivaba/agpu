using static Sandbox.Gpu.Glsl;

/// <summary>
/// Somebody who walks about: the legs of any figure placed by hand (RagdollFigure with Person = this Person). It goes
/// from where it stands to a spot it picks within Roam of Home, by the ground SyntyNav has mapped (its own field of
/// steps over the grid, followed down a few cells ahead), stands there a while, and picks another. The walker in its
/// way stops it: it waits, turned to them. A shot sends it running from the walker by the walker's own field (to
/// wherever is furthest by the ways there are) and down there, until it has been quiet a while. Asked over for a word
/// (SyntyChat), it goes there and stands turned to whom it speaks with while it lasts.
///
/// A shut door in its way (a scene's door says so: AtDoor, every tick while it is): it goes to where it is told to
/// stand, turns to the handle, puts its right hand to it (Push: RagdollSkin bends the arm there; flat on the leaf to
/// push it, closed on the handle to pull) and waits there until the door has swung, which the door does for the hand.
/// Four seconds at one door and it goes on regardless, so that nobody is kept at one for good.
///
/// What it shows is Synty's: Stance is the stand, walk, run or crouch of SyntyActs, and Pace is how fast the walk or
/// run plays so that the feet keep with the ground (the clips' own speeds are SyntyActs.WalkSpeed and RunSpeed).
/// RagdollFigure stands where At is, turned to Yaw; RagdollSkin plays the stance.
/// </summary>
[Title( "Synty stroll" ), Category( "Synty" ), Icon( "directions_walk" ), Order( 29 )]
public sealed class SyntyStroll : GpuComponent
{
	const int Far = 9999;
	[Property] public int Person { get; set; } = 0;
	/// <summary>Where it starts and keeps near (chart metres; y the floor's height), the way it faces at first (degrees),
	/// and how far it wanders.</summary>
	[Property] public Vector3 Home { get; set; }
	[Property] public float HomeYaw { get; set; }
	[Property] public float Roam { get; set; } = 5f;
	[Property] public float Walks { get; set; } = 1.25f;
	[Property] public float Runs { get; set; } = 3f;
	/// <summary>Seconds it stands between walks (least, most), how near the walker stops it, and the quiet it wants after shots.</summary>
	[Property] public Vector2 Stands { get; set; } = new Vector2( 3f, 9f );
	[Property] public float Yields { get; set; } = 1.4f;
	[Property] public float Quiet { get; set; } = 12f;
	/// <summary>The stance it stands in (SyntyActs).</summary>
	[Property] public int Rest { get; set; } = 0;

	[Buffer( SyntyNav.Cells )] public int[] Steps;
	[Local] public Vector3 At;
	[Local] public float Yaw;
	[Local] public int Stance;
	[Local] public float Pace = 1f;
	/// <summary>0 standing, 1 walking to Goal, 2 running from the walker, 3 down, 4 asked over (SyntyChat.Meet): to MeetAt, and there, 5 a guard's (SyntyGuard), 6 off to a machine or at it (SyntyGambler), 7 off for a word with somebody (SyntyVisit), 8 a kitchen's (SyntyKitchen), 9 a roamer's (SyntyRoamer): to the next thing they do, and onto its seat.</summary>
	[Local] public int Mode;
	[Local] public int Goal = -1;
	[Local] public int Field = -1;
	[Local] public int FieldAt;
	[Local] public int Until;
	[Local] public int Begun;
	[Local] public int SeenShot;
	[Local] public int LastShot = -100000;
	[Local] public int Picks;
	[Local] public Vector3 Step;
	[Local] public int StepUntil;
	[Local] public float Speed;
	/// <summary>Among a kitchen's crew: for how many ticks somebody has been in the way, and until when they are
	/// walked through all the same (so that nobody is kept from where they are going for good).</summary>
	[Local] public int Crowded;
	[Local] public int ThroughUntil;
	/// <summary>At a door: where to stand, where its handle is and whether it is pulled; the tick that was last said,
	/// since when they have been at it, and until when doors are passed regardless.</summary>
	[Local] public Vector3 DoorSpot;
	[Local] public Vector3 DoorHandle;
	[Local] public int DoorPull;
	[Local] public int DoorTick = -1000;
	[Local] public int DoorSince;
	[Local] public int DoorPast;
	/// <summary>The hand put to a door: where the right palm is wanted (their own frame: x to their left, y up from
	/// the feet, z ahead; w how much), the way its fingers go (w how far they close) and the way the palm faces.</summary>
	[Local] public Vector4 Push;
	[Local] public Vector4 PushAim;
	[Local] public Vector3 PushPalm;
	/// <summary>Where an errand is taking them (here, with none): a door opens only for somebody bound beyond it.</summary>
	[Local] public Vector3 Bound;

	/// <summary>A shut door stands in their way (said by the door, every tick while it does). Of the two leaves of a
	/// pair the one that spoke first is kept to.</summary>
	[Message]
	public void AtDoor( Vector3 spot, Vector3 handle, int pull )
	{
		int tick = (int)Time.Tick;
		if ( tick - DoorTick <= 2 && length( handle - DoorHandle ) > 0.5f ) return;
		DoorSpot = spot; DoorHandle = handle; DoorPull = pull; DoorTick = tick;
	}

	/// <summary>Where to step to next on the way somewhere by the baked ground (SyntyGround): downhill a few cells ahead,
	/// to the walker or to one of the scene's goals; the last of it straight to the place itself. Here, with no way.</summary>
	Vector3 Downhill( bool toWalker, int goal, Vector3 place )
	{
		// (a floor has its own ground: the one at these feet's height)
		foreach ( var ground in Scene.All<SyntyGround>() )
		{
			if ( ground.Begun == 0 || abs( ground.Origin.y - At.y ) > 1.5f ) continue;
			// a step once chosen is kept to until it is made (or a third of a second is up): no dithering in a doorway
			int tick = (int)Time.Tick;
			if ( tick < StepUntil && length( new Vector3( Step.x - At.x, 0f, Step.z - At.z ) ) > 0.08f ) return new Vector3( Step.x, At.y, Step.z );
			int here = ground.Nearest( At );
			float left = here < 0 ? 1e6f : toWalker ? ground.ToWalker( here ) : ground.Way( goal, here );
			if ( left < 0.6f ) return new Vector3( place.x, At.y, place.z );
			if ( left > 1e5f ) return At;
			int cell = here;
			float low = left;
			for ( int hop = 0; hop < 3; hop++ )
			{
				int better = cell;
				for ( int side = 0; side < 8; side++ )
				{
					int next = ground.Beside( cell, side );
					if ( next < 0 ) continue;
					float there = toWalker ? ground.ToWalker( next ) : ground.Way( goal, next );
					if ( there < low ) { low = there; better = next; }
				}
				cell = better;
			}
			if ( cell == here ) return At;
			var m = ground.Middle( cell );
			Step = m; StepUntil = tick + 20;
			return new Vector3( m.x, At.y, m.z );
		}
		return At;
	}

	/// <summary>Whether somebody can stand there, by the ground of this floor.</summary>
	bool Walkable( Vector3 p )
	{
		foreach ( var ground in Scene.All<SyntyGround>() )
		{
			if ( ground.Begun == 0 || abs( ground.Origin.y - At.y ) > 1.5f ) continue;
			int cell = ground.CellAt( p );
			return cell >= 0 && ground.Ground[cell] != 0;
		}
		return false;
	}

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (knocked down or shot: nothing more is done here)
		var gone = Scene.First<RagdollPlay>();
		if ( gone.IsValid() && gone.Gone( Person ) ) return;
		if ( Begun == 0 ) { Begun = 1; At = Home; Yaw = HomeYaw; Stance = Rest; Goal = -1; Field = -1; Until = tick + (int)(2f / dt); }
		// a shut door in the way: up to it, a hand to it, and there until it has swung
		bool held = tick - DoorTick <= 2 && tick >= DoorPast;
		if ( !held ) DoorSince = 0;
		else if ( DoorSince == 0 ) DoorSince = tick;
		if ( held && tick - DoorSince > (int)(4f / dt) ) { DoorPast = tick + (int)(4f / dt); held = false; }
		float reaching = 0f;
		if ( held )
		{
			var stand = new Vector3( DoorSpot.x - At.x, 0f, DoorSpot.z - At.z );
			float apart = length( stand );
			if ( apart > 0.06f ) At += stand / apart * min( Walks * dt, apart );
			var face = new Vector3( DoorHandle.x - At.x, 0f, DoorHandle.z - At.z );
			float swing = degrees( atan( face.x, face.z ) ) - Yaw;
			swing -= 360f * floor( (swing + 180f) / 360f );
			Yaw += swing * min( dt * 7f, 1f );
			Stance = apart > 0.06f ? SyntyActs.Walk : Rest;
			Pace = Walks / SyntyActs.WalkSpeed;
			Speed = 0f;
			if ( apart < 0.3f )
			{
				reaching = 1f;
				float facing = radians( Yaw );
				var off = DoorHandle - At;
				var there = new Vector3( off.x * cos( facing ) - off.z * sin( facing ), clamp( off.y, 0.8f, 1.5f ), off.x * sin( facing ) + off.z * cos( facing ) );
				var shoulder = new Vector3( -0.18f, 1.38f, 0.02f );
				var arm = there - shoulder;
				float long2 = length( arm );
				if ( long2 > 0.6f ) there = shoulder + arm / long2 * 0.6f;
				var was = new Vector3( Push.x, Push.y, Push.z );
				var palm = Push.w < 0.05f ? there : was + (there - was) * min( dt * 14f, 1f );
				Push = new Vector4( palm.x, palm.y, palm.z, Push.w );
				PushAim = DoorPull != 0 ? new Vector4( 0.1f, -0.1f, 0.99f, 0.85f ) : new Vector4( 0f, 0.78f, 0.62f, 0.08f );
				PushPalm = DoorPull != 0 ? new Vector3( 1f, 0f, 0f ) : new Vector3( 0f, -0.2f, 1f );
			}
		}
		Push = new Vector4( Push.x, Push.y, Push.z, Push.w + (reaching - Push.w) * min( dt * (reaching > 0.5f ? 7f : 5f), 1f ) );
		if ( held ) return;
		// somebody who keeps a line (SyntyGuard) has these legs: to where they say, at a walk or a run, and turned as they say
		foreach ( var guard in Scene.All<SyntyGuard>() )
		{
			if ( guard.Person != Person || guard.Begun == 0 ) continue;
			Mode = 5;
			Bound = guard.Seek != 0 ? guard.Target : At;
			var aim = guard.Seek != 0 ? Downhill( guard.Seek == 1, guard.Way, guard.Target ) : At;
			var way = new Vector3( aim.x - At.x, 0f, aim.z - At.z );
			float go = length( way );
			bool going = guard.Seek != 0 && go > 0.05f;
			// the speed is come up to and let go of, and the walk becomes a run (and a run a walk) by it, with some give
			// between the two, so a step is never broken off for another
			float fast = going ? (guard.Hurry != 0 ? Runs : Walks * 1.25f) : 0f;
			Speed += clamp( fast - Speed, -12f * dt, 4.5f * dt );
			if ( going ) At += way / go * min( Speed * dt, go );
			bool runs = Stance == SyntyActs.Run ? Speed > 2.1f : Speed > 2.7f;
			float heading = (going && go > 0.3f ? degrees( atan( way.x, way.z ) ) : guard.Face) - Yaw;
			heading -= 360f * floor( (heading + 180f) / 360f );
			Yaw += heading * min( dt * 6f, 1f );
			Stance = Speed < 0.2f ? Rest : runs ? SyntyActs.Run : SyntyActs.Walk;
			Pace = max( Speed / (runs ? SyntyActs.RunSpeed : SyntyActs.WalkSpeed), 0.55f );
			return;
		}
		var nav = Scene.First<SyntyNav>();
		if ( !nav.IsValid() || nav.Mapped == 0 ) return;
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var gun = Scene.First<SyntyGun>();
		bool shot = gun.IsValid() && gun.LoudSeq != SeenShot;
		if ( gun.IsValid() ) SeenShot = gun.LoudSeq;
		if ( shot && length( eye - At ) < 45f ) { LastShot = tick; if ( Mode < 2 ) { Mode = 2; Field = -1; } }
		// Errands by the baked ground (SyntyGround), one at a time: a word with somebody at a machine (SyntyVisit), asked
		// over to the counter from where SyntyNav's own ground does not reach (SyntyChat with a Way), off to a machine and
		// onto its stool (SyntyGambler; down beside it at a shot).
		int errand = 0, goal = -1;
		var crowd = new Vector3( 0f, 0f, 0f );
		bool taken = false;
		var place = At;
		var seatAt = At;
		float faces = Yaw;
		bool sits = false;
		foreach ( var visit in Scene.All<SyntyVisit>() )
			if ( visit.Guest == Person && visit.Going != 0 ) { errand = 7; goal = visit.Way; place = visit.StandAt; faces = visit.StandYaw; }
		var asker = Scene.First<SyntyChat>();
		if ( errand == 0 && asker.IsValid() && asker.Guest == Person && asker.Meet != 0 && asker.Way >= 0 ) { errand = 4; goal = asker.Way; place = asker.MeetAt; faces = asker.MeetYaw; }
		// a kitchen's crew go where the shift sends them (SyntyKitchen), turned as the station has it or to whom they speak with
		foreach ( var kitchen in Scene.All<SyntyKitchen>() )
		{
			int seat = kitchen.Seat( Person );
			if ( seat < 0 || errand != 0 || kitchen.Begun == 0 ) continue;
			var to = kitchen.Place( kitchen.Sent[seat] );
			errand = 8; goal = kitchen.WayFirst + kitchen.Sent[seat]; place = new Vector3( to.x, to.y, to.z ); faces = to.w;
			if ( tick < kitchen.TurnUntil[seat] ) { var hand = kitchen.TurnAt[seat]; if ( length( new Vector3( hand.x - At.x, 0f, hand.z - At.z ) ) > 0.2f ) faces = degrees( atan( hand.x - At.x, hand.z - At.z ) ); }
			else if ( kitchen.FaceTo[seat] > 0 ) { var them = kitchen.Feet[kitchen.FaceTo[seat] - 1]; faces = degrees( atan( them.x - At.x, them.z - At.z ) ); }
			// Nobody stands in anybody. Whoever is too near is stepped away from, slowly, and a little round them (two
			// meeting in an aisle pass on the left); of two after one place the first there has it and the other
			// stands by. And should that keep somebody from where they are going for long, they go through after all.
			float reached = length( new Vector3( place.x - At.x, 0f, place.z - At.z ) );
			for ( int other = 0; other < SyntyKitchen.Crew; other++ )
			{
				if ( other == seat ) continue;
				var theirs = kitchen.Feet[other];
				var apart = new Vector3( At.x - theirs.x, 0f, At.z - theirs.z );
				float gap = length( apart );
				if ( length( new Vector3( place.x - theirs.x, 0f, place.z - theirs.z ) ) < 0.4f && reached < 0.85f ) taken = true;
				if ( gap > 0.52f || abs( theirs.y - At.y ) > 1f ) continue;
				var away = gap > 0.01f ? apart / gap : new Vector3( sin( (float)seat * 2.4f ), 0f, cos( (float)seat * 2.4f ) );
				bool theyStand = length( new Vector3( kitchen.Place( kitchen.Sent[other] ).x - theirs.x, 0f, kitchen.Place( kitchen.Sent[other] ).z - theirs.z ) ) < 0.15f;
				float gives = theyStand ? 1f : reached < 0.1f ? 0f : 0.5f;
				crowd += (away + new Vector3( -away.z, 0f, away.x ) * 0.45f) * (0.52f - gap) * gives;
			}
		}
		foreach ( var player in Scene.All<SyntyGambler>() )
			if ( errand == 0 && player.Person == Person && player.Arrives && player.Phase != 0 ) { errand = 6; goal = player.WayFirst + player.Chosen; place = player.StandAt; faces = player.SeatYaw; sits = player.Phase == 2; seatAt = player.SeatAt; }
		foreach ( var roamer in Scene.All<SyntyRoamer>() )
			if ( errand == 0 && roamer.Person == Person && roamer.Begun != 0 ) { errand = 9; goal = roamer.WayFirst + roamer.Stop; place = roamer.StandAt; faces = roamer.StandYaw; sits = roamer.Sits != 0 && roamer.Phase == 1; seatAt = roamer.SeatAt; }
		if ( errand == 0 && (Mode == 6 || Mode == 7 || Mode == 8 || Mode == 9) ) { Mode = 0; Until = tick + (int)(2f / dt); }
		if ( errand != 0 && (Mode < 2 || Mode >= 4) )
		{
			Mode = errand;
			Bound = place;
			bool scared = errand == 6 && tick - LastShot < (int)(Quiet / dt);
			float squared = faces - Yaw;
			squared -= 360f * floor( (squared + 180f) / 360f );
			if ( sits )
			{
				var seat = scared ? place : seatAt;
				At += (seat - At) * min( dt * 6f, 1f );
				Yaw += squared * min( dt * 6f, 1f );
				Stance = scared ? SyntyActs.Crouch : -1;
				Pace = 1f;
				return;
			}
			if ( length( crowd ) > 0.002f && tick >= ThroughUntil )
			{
				var stepped = At + crowd * min( dt * 5f, 1f );
				if ( Walkable( stepped ) ) At = stepped;
				Crowded++;
				if ( Crowded > (int)(5f / dt) ) { Crowded = 0; ThroughUntil = tick + (int)(4f / dt); }
			}
			else Crowded = max( Crowded - 2, 0 );
			var spot = Downhill( false, goal, place );
			var off = new Vector3( spot.x - At.x, 0f, spot.z - At.z );
			float still = length( off );
			bool walks = !scared && still > 0.05f && !(taken && tick >= ThroughUntil);
			if ( walks )
			{
				At += off / still * min( Walks * dt, still );
				Pace = Walks / SyntyActs.WalkSpeed;
				float turned = degrees( atan( off.x, off.z ) ) - Yaw;
				turned -= 360f * floor( (turned + 180f) / 360f );
				Yaw += turned * min( dt * 5f, 1f );
			}
			else if ( !scared ) Yaw += squared * min( dt * 5f, 1f );
			Stance = scared ? SyntyActs.Crouch : walks ? SyntyActs.Walk : Rest;
			return;
		}
		if ( Mode >= 2 && tick - LastShot > (int)(Quiet / dt) ) { Mode = 0; Until = tick + (int)(2f / dt); }

		// where to: a spot near home now and then; from the walker, the walker's own cell
		if ( Mode == 0 && tick >= Until )
		{
			Picks++;
			uint dice = (uint)(Person * 7919 + Picks * 104729) * 2654435761u;
			float turn = (float)(dice >> 8 & 4095u) / 4096f * 6.2831853f, far = Roam * (0.35f + 0.65f * (float)(dice >> 20 & 255u) / 255f);
			int cell = nav.Nearest( Home + new Vector3( sin( turn ), 0f, cos( turn ) ) * far );
			if ( cell >= 0 && cell != nav.Nearest( At ) ) { Goal = cell; Mode = 1; }
			else Until = tick + (int)(1f / dt);
		}
		// asked over for a word: there, and stay while it lasts
		var chat = Scene.First<SyntyChat>();
		bool asked = chat.IsValid() && chat.Guest == Person && chat.Meet != 0;
		if ( asked && Mode < 2 ) Mode = 4;
		if ( !asked && Mode == 4 ) { Mode = 0; Until = tick + (int)(1.5f / dt); }
		int toward = Mode == 1 ? Goal : Mode == 2 ? nav.Nearest( eye ) : Mode == 4 ? nav.Nearest( chat.MeetAt ) : -1;
		bool moving = false;
		if ( toward >= 0 )
		{
			if ( toward != Field && (Field < 0 || tick - FieldAt > 20) )
			{
				Field = toward;
				FieldAt = tick;
				for ( int c = 0; c < SyntyNav.Cells; c++ ) Steps[c] = Far;
			}
			if ( Field >= 0 )
			{
				Steps[Field] = 0;
				for ( int pass = 0; pass < 2; pass++ )
					for ( int k = 0; k < SyntyNav.Cells; k++ )
					{
						int c = pass == 0 ? k : SyntyNav.Cells - 1 - k;
						if ( nav.Ground[c] == 0 ) continue;
						int u = c % SyntyNav.Along;
						int best = Steps[c];
						if ( pass == 0 ) { if ( u > 0 ) best = min( best, Steps[c - 1] + 1 ); if ( c >= SyntyNav.Along ) best = min( best, Steps[c - SyntyNav.Along] + 1 ); }
						else { if ( u < SyntyNav.Along - 1 ) best = min( best, Steps[c + 1] + 1 ); if ( c < SyntyNav.Cells - SyntyNav.Along ) best = min( best, Steps[c + SyntyNav.Along] + 1 ); }
						Steps[c] = best;
					}
			}
			int here = nav.Nearest( At );
			bool fleeing = Mode == 2;
			var aim = At;
			if ( here >= 0 && Field >= 0 && Steps[here] < Far )
			{
				int cell = here;
				for ( int hop = 0; hop < 3; hop++ )
				{
					int better = cell;
					for ( int way = 0; way < 4; way++ )
					{
						int next = SyntyNav.Next( cell, way );
						if ( next < 0 || nav.Ground[next] == 0 || Steps[next] >= Far ) continue;
						if ( fleeing ? Steps[next] > Steps[better] : Steps[next] < Steps[better] ) better = next;
					}
					cell = better;
				}
				if ( cell != here ) { var m = nav.Middle( cell ); aim = new Vector3( m.x, At.y, m.z ); }
				else if ( tick - FieldAt > 30 )
				{
					// arrived (or nowhere further from the walker): stand a while, or stay down
					if ( fleeing ) Mode = 3;
					else if ( Mode == 4 )
					{
						float square = chat.MeetYaw - Yaw;
						square -= 360f * floor( (square + 180f) / 360f );
						Yaw += square * min( dt * 5f, 1f );
					}
					else { Mode = 0; Until = tick + (int)((Stands.x + (Stands.y - Stands.x) * fract( (float)Picks * 0.618f )) / dt); }
				}
			}
			var to = new Vector3( aim.x - At.x, 0f, aim.z - At.z );
			float left = length( to );
			// the walker in the way of a walk: wait, turned to them
			var them = new Vector3( eye.x - At.x, 0f, eye.z - At.z );
			bool blocked = !fleeing && length( them ) < Yields;
			if ( blocked ) to = them;
			if ( left > 0.03f || blocked )
			{
				float speed = fleeing ? Runs : Walks;
				if ( !blocked ) { At += to / left * min( speed * dt, left ); moving = true; Pace = speed / (fleeing ? SyntyActs.RunSpeed : SyntyActs.WalkSpeed); }
				float want = degrees( atan( to.x, to.z ) ), turnBy = want - Yaw;
				turnBy -= 360f * floor( (turnBy + 180f) / 360f );
				Yaw += turnBy * min( dt * (fleeing ? 9f : 5f), 1f );
			}
		}
		Stance = moving ? (Mode == 2 ? SyntyActs.Run : SyntyActs.Walk) : Mode == 3 ? SyntyActs.Crouch : Rest;
	}
}
