// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium/src/learned.rs: Net, obs / body_obs / walk_obs, drive, zero, MENU, menu,
// step, send_line, standing, walk_sizes, walk_config, drive_walk, tune_walk, start_walk_balance; nm.rs:
// muscle_stiffness_x, task_pose_control; crates/delirium-room/src/main.rs: the learned get-up and learned walk as the
// room runs them), a reconstruction of GTA IV's Euphoria, ported to the GPU. See docs/ragdoll-port.md.

/// <summary>
/// The learned controllers (Delirium's learned.rs): a tanh MLP reads the body and drives the agent. The get-up net
/// poses every joint (task_pose_control) and can pick a behaviour off MENU; the walk net tunes the balancer while it
/// walks. One thread per ragdoll, inside the brain's think.
///
/// ## The weight file (.net, Net::save / Net::load)
/// sizes [4 x u32 LE] = (inputs, hidden, hidden, outputs), then Net::len(sizes) f32 LE weights. Per layer l = 0..kv0-1
/// (kv0 = 3), n = sizes[l], m = sizes[l + 1]: n * m weights row-major (output j, input i at o + j * n + i), then m
/// biases; o advances by n * m + m. a_j = tanh(b_j + sum_i w[o + j * n + i] * a_i). Net::load accepts a file of at least
/// kv54 (16) bytes, a multiple of kv1 (4) past the header, no size 0, the weight count equal to the layer sum, every
/// weight finite (tools/learned-net.mjs checks all of it; here LnLoaded checks the sizes).
///
/// ## The data texture (LearnedGetUp / LearnedWalk; tools/learned-net.mjs writes it)
/// int32 width, int32 height, RGBA32F texels, rows of LnRow (2048) texels: texel t at (t &amp; 2047, t &gt;&gt; 11). Texel 0 is
/// the 4 sizes as floats; weight k (in the .net order) is component k &amp; 3 of texel 1 + (k &gt;&gt; 2).
///
/// ## The input vector (body_obs, in Delirium's axes)
/// Every vector term is a chart vector v turned by inv (the rotation about WorldUp() by minus the facing yaw) and then
/// written in Delirium's axes: (v.x, -v.z, v.y) (Delirium (x, y, z) is chart (x, z, -y)), so a net trained by the
/// reference reads the same numbers. The facing f: get-up, the pelvis link frame's a axis (Delirium's
/// root.rotation * X); walking, Cross(WorldUp(), pos(part kv1 = 4) - pos(part 1)) (Vec3::Z x (R thigh - L thigh)). f
/// without its up part, normalised (chart X when zero); yaw = atan2(-f.z, f.x) (Delirium's f.y.atan2(f.x)). Heights are
/// Dot(p, WorldUp()) minus the ragdoll's floor (LearnedState2.y, 0 by default: Delirium's floor is z = 0).
///   [0]          pelvis height
///   [1..3]       inv * pelvis link frame c (root.rotation * Z)
///   [4 + 9k ..]  per part k = 0..20: inv * (pos k - pos 0) (3), inv * (vel k - vel 0) * kv60 (3), inv * link frame c of k (3)
///   [193..195]   inv * vel 0 * kv60
///   [196..235]   MENU one-hot: 1 at the entry running (Pick.on; the walk net always sees 1, "balance")
///   walk only: [236] sin(phase * 2 pi), [237] cos(phase * 2 pi)
/// A net reads the first sizes[0] inputs (forward's a[..n]): the shipped getup.net has 196 (no MENU), walk.net 238.
/// Positions are the parts' centres (Delirium's frames().translation); kv60 = 0.2.
///
/// ## The output vector
/// get-up: act[3 (i - 1) .. +2] for part i = 1..20, a scaled axis (axis x angle) * kv136 in part i's link frame:
/// rot[i] = rot[parent] * zero[i] * from_scaled_axis(act * kv136) (rot[0] = the pelvis now). act[60]: body stiffness
/// kv65 + kv84 * act[60] (damping 1, "fb"); act[61] (when present): muscle stiffness x kv84^act[61]. When the net has
/// 62 + 40 + 3 outputs: act[62 + k] scores MENU entry k (the best scoring entry with on = true wins, ties to the lower
/// index, entry 0 "muscles" first); act[102], act[103]: the lean direction (x, y) in the facing frame, Delirium's axes;
/// act[104]: amount = 0.5 + 0.5 * act[104]. Every kv189 (15) steps a pick that changes sends stopAllBehaviours and the
/// entry's messages. While entry 0 ("muscles") runs, the pose drive above is on.
/// walk: act[0] leg stiffness kv21 + kv84 * act[0], act[1] step height kv78 * kv84^act[1], act[2] step clamp scale
/// 2^act[2], act[3] muscle stiffness x 2^act[3] (walk_config, tune_walk).
///
/// ## Frames
/// Our part frames are not Delirium's raw ones. Wherever the reference reads a part's frame axes (root.rotation * X,
/// t.rotation * Z, the scaled axis of drive) the port reads the part's link frame, PartOf(r, k).m, which matches GTA's
/// bone frame. Delirium's raw body frame is that link frame turned by link(k)^-1 (Build::new; the links are game data
/// we don't ship), so weights trained by the reference see the link frames' axes here.
///
/// ## The step
/// The reference's step ends with a.doll.kick(ZERO) and a.step(1 / kv103): the solver keeps a driven agent awake on its
/// own (DriveOn, zero sleep tolerances), and the brain's think is the step. send_line is the message transport: the
/// extras' outbox lines are queue entries already (RagdollXMsg.gs). Menu messages go through the ragdoll's queue and
/// apply at the next think's drain (msg::send applied them at once).
/// </summary>
public sealed partial class RagdollBrain
{
	/// <summary>The learned get-up net (getup.net as a data texture, tools/learned-net.mjs).</summary>
	[Property] public DataTexture LearnedGetUp { get; set; } = "ragdoll/learned-getup.bin";
	/// <summary>The learned walk net (walk.net as a data texture).</summary>
	[Property] public DataTexture LearnedWalk { get; set; } = "ragdoll/learned-walk.bin";

	// ---- learned.rs constants -----------------------------------------------------------------------------------------
	const int LnHead = Ki55, LnChest = Ki104, LnSteps = Ki187, LnHidden = Ki188, LnPickEvery = Ki189, LnWalkStepBudget = Ki61;
	const int LnLayers = Ki0;
	const int LnMenu = 40;
	const int LnRow = 2048;
	/// <summary>The widest layer the GPU forward holds (the citizen's obs is 236 / 238, hidden kv188 = 64).</summary>
	const int LnMaxWidth = 256;
	const int LnBodyObsLen = 1 + 3 + Parts * 9 + 3 + LnMenu;
	const int LnNetGetUp = 0, LnNetWalk = 1, LnNetTrain = 2;
	const float LnTau = 6.28318531f;

	/// <summary>MENU's on flags (entries 36..39 are the four ("", false)).</summary>
	static readonly int[] LnMenuOn = { 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0 };
	/// <summary>The message of the MENU entries sent as "name start=true" alone (0: the entry has its own parameters or
	/// none): pedal 26, writhe 24, rollup 23, highfall 11, stairs 12, foetal 22, then the extras electrocute 31, teeter 34,
	/// stumble 35, staggerFall 36, smartFall 37, balancerCollisionsReaction 38, injuredOnGround 39, learnedCrawl 40,
	/// yanked 41, dragged 42, dangle 43, carried 44, buoyancy 45, animPose 46, armsWindmill 25, spineTwist 47, wave 48.</summary>
	static readonly int[] LnMenuMsg = { 0, 0, 0, 0, 26, 24, 23, 0, 11, 12, 0, 0, 0, 0, 0, 0, 0, 22, 0, 31, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 25, 47, 48, 0, 0, 0, 0 };

	// ---- per ragdoll state ------------------------------------------------------------------------------------------
	/// <summary>x mode (0 off, 1 the get-up net, 2 the walk net), y Pick.on, z Pick.n, w the walk phase.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] LearnedState;
	/// <summary>x the walk clip's duration, y the floor height (chart Y of Delirium's z = 0), z 1 when the ragdoll is a
	/// training candidate (the net is the training weights), w unused.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] LearnedState2;
	/// <summary>The input vector of the next forward, per ragdoll.</summary>
	[Buffer( MaxRagdolls * LnMaxWidth )] public float[] LnObs;
	/// <summary>The last forward's output, per ragdoll.</summary>
	[Buffer( MaxRagdolls * LnMaxWidth )] public float[] LnAct;

	// ---- the net (Net) ----------------------------------------------------------------------------------------------
	Vector4 LnTexel( int net, int t ) => net == LnNetGetUp ? LearnedGetUp.Load( t & (LnRow - 1), t >> 11 ) : LearnedWalk.Load( t & (LnRow - 1), t >> 11 );
	static float LnComp( Vector4 v, int c ) => c == 0 ? v.x : (c == 1 ? v.y : (c == 2 ? v.z : v.w));
	static int LnSizeAt( Vector4 s, int l ) => (int)MathF.Round( LnComp( s, l ) );
	/// <summary>Net.sizes of a net (the training net's from the training state).</summary>
	Vector4 LnSizesOf( int net ) => net == LnNetTrain ? LnTrainSizes() : LnTexel( net, 0 );
	/// <summary>Weights 4t .. 4t + 3 of a net (for the training net, the weights ragdoll r's candidate runs).</summary>
	Vector4 LnW4( int net, int r, int t ) => net == LnNetTrain ? LnTrainW4( r, t ) : LnTexel( net, 1 + t );
	float LnWeightAt( int net, int r, int k ) => LnComp( LnW4( net, r, k >> 2 ), k & 3 );
	/// <summary>Net::len.</summary>
	static int LnLen( Vector4 s )
	{
		int n = 0;
		for ( int l = 0; l < LnLayers; l++ ) n += LnSizeAt( s, l ) * LnSizeAt( s, l + 1 ) + LnSizeAt( s, l + 1 );
		return n;
	}
	/// <summary>Net::load's size checks (no size 0), plus the GPU's own bound: no layer wider than LnMaxWidth. The byte
	/// count and finiteness checks run in tools/learned-net.mjs, where the file is.</summary>
	bool LnLoaded( int net )
	{
		var s = LnSizesOf( net );
		for ( int l = 0; l <= LnLayers; l++ )
		{
			int v = LnSizeAt( s, l );
			if ( v < 1 || v > LnMaxWidth ) return false;
		}
		return true;
	}
	/// <summary>f32::tanh.</summary>
	static float LnTanh( float x )
	{
		float c = Clamp( x, -15f, 15f );
		float e = MathF.Exp( 2f * c );
		return (e - 1f) / (e + 1f);
	}
	/// <summary>Net::forward(w, x): x is LnObs[r], the result goes to LnAct[r]; returns its length (sizes[3]). Net::frozen
	/// computes the same values from a transposed copy of the weights (a CPU cache for vectorised sums, summing each
	/// output over the inputs in the same order); on the GPU the row-major weights are read in place, so frozen is this
	/// function (LnFrozen).</summary>
	int LnForward( int net, int r )
	{
		var s4 = LnSizesOf( net );
		float[] a = new float[256];
		float[] b = new float[256];
		int o0 = r * LnMaxWidth;
		for ( int i = 0; i < LnMaxWidth; i++ ) a[i] = LnObs[o0 + i];
		int o = 0;
		int width = 0;
		for ( int l = 0; l < LnLayers; l++ )
		{
			int n = LnSizeAt( s4, l ), m = LnSizeAt( s4, l + 1 );
			for ( int j = 0; j < LnMaxWidth; j++ )
			{
				if ( j >= m ) break;
				float sum = 0f;
				int q0 = o + j * n;
				int tc = -1;
				Vector4 t = new Vector4( 0f, 0f, 0f, 0f );
				for ( int i = 0; i < LnMaxWidth; i++ )
				{
					if ( i >= n ) break;
					int q = q0 + i;
					if ( (q >> 2) != tc ) { tc = q >> 2; t = LnW4( net, r, tc ); }
					sum += LnComp( t, q & 3 ) * a[i];
				}
				b[j] = LnTanh( LnWeightAt( net, r, o + n * m + j ) + sum );
			}
			for ( int k = 0; k < LnMaxWidth; k++ ) a[k] = k < m ? b[k] : 0f;
			o += n * m + m;
			width = m;
		}
		for ( int k = 0; k < LnMaxWidth; k++ ) LnAct[o0 + k] = k < width ? a[k] : 0f;
		return width;
	}
	int LnFrozen( int net, int r ) => LnForward( net, r );
	float LnA( int r, int k ) => LnAct[r * LnMaxWidth + k];

	// ---- observations ------------------------------------------------------------------------------------------------
	/// <summary>A chart vector in Delirium's axes ((x, y, z) Delirium = (x, z, -y) chart).</summary>
	static Vector3 LnDel( Vector3 v ) => new Vector3( v.x, -v.z, v.y );
	/// <summary>A Delirium vector in the chart.</summary>
	static Vector3 LnChart( Vector3 d ) => new Vector3( d.x, d.z, -d.y );
	/// <summary>The height of a chart point above the ragdoll's floor (Delirium's .z).</summary>
	float LnZ( int r, Vector3 p ) => Vector3.Dot( p, WorldUp() ) - LearnedState2[r].y;
	/// <summary>The facing yaw of a chart direction: f without its up part, normalised (X when zero), as Delirium's
	/// f.y.atan2(f.x).</summary>
	static float LnYaw( Vector3 f )
	{
		var h = Shz( f, WorldUp() );
		var d = Vector3.Dot( h, h ) > 0f ? VNorm( h ) : new Vector3( 1f, 0f, 0f );
		return MathF.Atan2( -d.z, d.x );
	}
	int LnPut3( int o, int c, Vector3 v )
	{
		var d = LnDel( v );
		LnObs[o + c] = d.x; LnObs[o + c + 1] = d.y; LnObs[o + c + 2] = d.z;
		return c + 3;
	}
	/// <summary>learned::body_obs(d, on, walking) into LnObs[r]; returns its length.</summary>
	int LnBodyObs( int r, int on, bool walking )
	{
		int o = r * LnMaxWidth;
		var up = WorldUp();
		var root = PartOf( r, 0 ).m;   // the pelvis link frame (GTA's bone frame): Delirium's root.rotation
		var f = walking ? Vector3.Cross( up, PPos( r, Ki1 ) - PPos( r, 1 ) ) : root.a;
		var inv = QAxis( up, -LnYaw( f ) );
		int c = 0;
		LnObs[o] = LnZ( r, PPos( r, 0 ) ); c = 1;
		c = LnPut3( o, c, QRot( inv, root.c ) );
		var v0 = PVel( r, 0 );
		for ( int k = 0; k < Parts; k++ )
		{
			c = LnPut3( o, c, QRot( inv, PPos( r, k ) - PPos( r, 0 ) ) );
			c = LnPut3( o, c, QRot( inv, PVel( r, k ) - v0 ) * Kv60 );
			c = LnPut3( o, c, QRot( inv, PartOf( r, k ).m.c ) );
		}
		c = LnPut3( o, c, QRot( inv, v0 ) * Kv60 );
		for ( int k = 0; k < LnMenu; k++ ) LnObs[o + c + k] = k == on ? 1f : 0f;
		c += LnMenu;
		for ( int k = c; k < LnMaxWidth; k++ ) LnObs[o + k] = 0f;
		return c;
	}
	/// <summary>learned::obs.</summary>
	int LnObsOf( int r, int on ) => LnBodyObs( r, on, false );
	/// <summary>learned::walk_obs: body_obs(d, 1, true), then sin and cos of the phase.</summary>
	int LnWalkObs( int r, float phase )
	{
		int c = LnBodyObs( r, 1, true );
		int o = r * LnMaxWidth;
		LnObs[o + c] = MathF.Sin( phase * LnTau ); LnObs[o + c + 1] = MathF.Cos( phase * LnTau );
		return c + 2;
	}
	/// <summary>learned::walk_sizes: [walk_obs len, HIDDEN, HIDDEN, kv1].</summary>
	static Vector4 LnWalkSizes() => new Vector4( (float)(LnBodyObsLen + 2), (float)LnHidden, (float)LnHidden, (float)Ki1 );
	/// <summary>learned::standing: head above kv179, pelvis above kv20.</summary>
	bool LnStanding( int r ) => LnZ( r, PPos( r, LnHead ) ) > Kv179 && LnZ( r, PPos( r, 0 ) ) > Kv20;

	// ---- the drive (learned::drive, zero, nm::task_pose_control) ------------------------------------------------------
	/// <summary>The bind link frame of part k (its link frame at the zero pose).</summary>
	Vector4 LnBindLink( int k ) => QNorm( QMul( BindRotation( k ), LinkLocal( k ) ) );
	/// <summary>learned::zero(build, frames) of the build's spawn frames (the room passes self.frames, the standing
	/// spawn pose, and training passes its start frames): part i's rotation relative to its parent at the bind pose, in
	/// link frames (zero[0] is the pelvis's own, unused by drive).</summary>
	Vector4 LnZero( int i ) => i == 0 ? LnBindLink( 0 ) : QNorm( QMul( QConj( LnBindLink( JointParent( i - 1 ) ) ), LnBindLink( i ) ) );
	/// <summary>Agent::muscle_stiffness_x(k): every effector's muscle stiffness is its joint's default times k.</summary>
	void LnMuscleStiffnessX( int r, float k )
	{
		for ( int j = 0; j < Joints; j++ ) SetMuscleStiffness( r, j, DefMuscle( j ) * k );
	}
	/// <summary>learned::drive(a, act, zero, build): the pose per part, the body stiffness and muscle stiffness from the
	/// outputs, then task_pose_control (a.incoming = the pose, active_pose(None)).</summary>
	void LnDrive( int r, int nAct )
	{
		Vector4[] rot = new Vector4[21];
		rot[0] = QNorm( QMul( PRot( r, 0 ), LinkLocal( 0 ) ) );   // root.rotation (the pelvis now, as a link frame)
		for ( int i = 1; i < Parts; i++ )
		{
			int p = JointParent( i - 1 );
			int b = Ki0 * (i - 1);
			var axis = new Vector3( LnA( r, b ), LnA( r, b + 1 ), LnA( r, b + 2 ) ) * Kv136;
			rot[i] = QNorm( QMul( QMul( rot[p], LnZero( i ) ), RotvecQuat( axis ) ) );
		}
		int n = Ki0 * (Parts - 1);
		AgentSetStiffness( r, Kv65 + Kv84 * LnA( r, n ), 1f, MaskFb );
		LnMuscleStiffnessX( r, nAct > n + 1 ? MathF.Pow( Kv84, LnA( r, n + 1 ) ) : 1f );
		// task_pose_control: the pose becomes the incoming pose (per joint, child part relative to parent part, in
		// the solver's part frames), then active_pose(None)
		XIncomingOwn( r, true );
		for ( int j = 0; j < Joints; j++ )
		{
			int pc = JointChild( j ), pp = JointParent( j );
			var qp = QMul( rot[pp], QConj( LinkLocal( pp ) ) );
			var qc = QMul( rot[pc], QConj( LinkLocal( pc ) ) );
			XSetIncomingRel( r, j, QNorm( QMul( QConj( qp ), qc ) ) );
		}
		AgentActivePose( r, -1 );
	}

	// ---- MENU and its messages (learned::menu) ------------------------------------------------------------------------
	void LnBodyBalanceStart( int r ) { XBalanceBegin( r ); XBalancePost( r, XUnset ); }
	/// <summary>learned::menu(slot, a, dir, amt): entry slot's messages, posted to the ragdoll's queue.</summary>
	void LnMenuSend( int r, int slot, Vector3 dir, float amt )
	{
		var head = PPos( r, LnHead ); var chest = PPos( r, LnChest );
		var left = Vector3.Cross( WorldUp(), dir );
		if ( slot == 1 ) LnBodyBalanceStart( r );                                  // balance
		else if ( slot == 2 )                                                      // drunk
		{
			XMsgBegin( r ); XMsgSet( r, 34, Kv190 ); XBalancePost( r, XUnset );       // armsOutOnPushTimeout kv190
			XLean( r, dir, Kv60 );
		}
		else if ( slot == 3 ) { LnBodyBalanceStart( r ); XPostStart( r, MsgArmsWindmillAdaptive, true ); }   // windmill
		else if ( slot == 7 ) XCatchFallStart( r );                                // catchfall
		else if ( slot == 10 )                                                     // flinch: pos = head + dir * 2
		{
			XMsgBegin( r ); XMsgSetV( r, 3, head + dir * 2f ); XMsgPost( r, MsgUpperBodyFlinch, 1f );
		}
		else if ( slot == 11 )                                                     // brace: pos, look = chest + dir
		{
			XMsgBegin( r ); XMsgSetV( r, 1, chest + dir ); XMsgSetV( r, 8, chest + dir ); XMsgPost( r, MsgBraceForImpact, 1f );
		}
		else if ( slot == 12 ) XHeadLook( r, head + dir * 2f, XUnset, XUnset, 1f );  // look: alwaysLook, pos = head + dir * 2
		else if ( slot == 13 )                                                     // point: target = chest + dir * 2
		{
			XMsgBegin( r ); XMsgSetV( r, 0, chest + dir * 2f ); XMsgPost( r, MsgPointArm, 1f );
		}
		else if ( slot == 14 ) { LnBodyBalanceStart( r ); XLean( r, dir, Kv116 * amt ); }   // lean
		// relax: bodyRelax start=true with msg::State's BodyRelax default (relaxation kv79, no damping, all, no hold)
		else if ( slot == 15 ) XQueue( r, MsgBodyRelax, new Vector4( Kv79, -1f, (float)MaskFb, 0f ), new Vector4( 0f, 0f, 0f, 0f ) );
		// stayup: stayUpright start=true stiffness=kv5 (dampingScale's default 0.5)
		else if ( slot == 16 ) XQueue( r, MsgStayUpright, new Vector4( 1f, Kv5, 0.5f, 0f ), new Vector4( 0f, 0f, 0f, 0f ) );
		else if ( slot == 18 )                                                     // grab: both hands on a line across chest + dir * kv10
		{
			var at = chest + dir * Kv10;
			XMsgBegin( r );
			XMsgSet( r, 1, 1f ); XMsgSet( r, 3, 1f ); XMsgSet( r, 4, 1f ); XMsgSet( r, 5, 1f );
			XMsgSetV( r, 6, at + left * 0.5f ); XMsgSetV( r, 9, at - left * 0.5f );
			XMsgPost( r, MsgGrab, 1f );
		}
		else if ( LnMenuMsg[slot] > 0 && LnMenuOn[slot] != 0 ) XPostStart( r, LnMenuMsg[slot], true );   // x if !x.is_empty() && x != "muscles"
	}

	// ---- the step (learned::step) -------------------------------------------------------------------------------------
	/// <summary>learned::step for ragdoll r: the get-up net reads the body, every kv189 steps it may pick a MENU entry
	/// (stopAllBehaviours, then the entry's messages), and while "muscles" runs it drives the pose. The brain calls it
	/// every think (the think is the step); a training candidate scores the step before it (RagdollXLearnTrain.gs).</summary>
	void LearnedStep( int r, float dt )
	{
		var st = LearnedState[r];
		if ( (int)MathF.Round( st.x ) != 1 ) return;
		bool train = LearnedState2[r].z > 0.5f;
		if ( train && !LnEpisodeScore( r ) ) return;
		int net = train ? LnNetTrain : LnNetGetUp;
		if ( !LnLoaded( net ) ) return;
		int on = (int)MathF.Round( st.y ), pn = (int)MathF.Round( st.z );
		// the room's learned_done, once STEPS steps (each with its physics step) have run
		if ( !train && pn >= LnSteps ) { LnGetUpDone( r ); return; }
		LnObsOf( r, on );
		int nAct = LnForward( net, r );
		int n = Ki0 * (Parts - 1) + 2;
		if ( pn % LnPickEvery == 0 && nAct >= n + LnMenu + Ki0 )
		{
			int pick = 0;
			for ( int k = 0; k < LnMenu; k++ ) if ( LnMenuOn[k] != 0 && LnA( r, n + k ) > LnA( r, n + pick ) ) pick = k;
			if ( pick != on )
			{
				var f = PartOf( r, 0 ).m.a;   // (root.rotation * X), its yaw
				float lx = LnA( r, n + LnMenu ), ly = LnA( r, n + LnMenu + 1 );
				float ll = MathF.Sqrt( lx * lx + ly * ly );
				var l = ll > 0f ? new Vector3( lx / ll, ly / ll, 0f ) : new Vector3( 1f, 0f, 0f );   // l.normalize_or(Vec2::X)
				var dir = QRot( QAxis( WorldUp(), LnYaw( f ) ), LnChart( l ) );
				float amt = 0.5f + 0.5f * LnA( r, n + LnMenu + 2 );
				XStopAll( r );
				LnMenuSend( r, pick, dir, amt );
				on = pick;
			}
		}
		pn += 1;
		st.y = (float)on; st.z = (float)pn;
		LearnedState[r] = st;
		if ( train ) LnEpisodeAfterStep( r, on, pn );
		if ( on == 0 ) LnDrive( r, nAct );
		// a.doll.kick(ZERO) and a.step: see the summary (the solver keeps the agent awake; the think is the step)
	}

	/// <summary>The room's learned_done: after STEPS steps the controller ends, a fresh agent takes over and starts
	/// bodyBalance when he is standing.</summary>
	void LnGetUpDone( int r )
	{
		bool up = LnStanding( r );
		LearnedState[r] = new Vector4( 0f, 0f, 0f, 0f );
		XIncomingOwn( r, false );
		AgentNew( r );
		if ( up ) LnBodyBalanceStart( r );
	}

	// ---- the walk (walk_config, tune_walk, drive_walk) ----------------------------------------------------------------
	/// <summary>learned::tune_walk(a, act): configure_balance(walk_config(act)) and muscle stiffness x 2^act[3].</summary>
	void LnTuneWalk( int r )
	{
		float legStiffness = Kv21 + Kv84 * LnA( r, 0 );
		float stepHeight = Kv78 * MathF.Pow( Kv84, LnA( r, 1 ) );
		float stepClamp = MathF.Pow( 2f, LnA( r, 2 ) );
		AgentConfigureBalance( r, stepHeight, legStiffness, Kv119, stepClamp, true );   // ..Default: abort ABORT_TILT, taper
		LnMuscleStiffnessX( r, MathF.Pow( 2f, LnA( r, Ki0 ) ) );
	}
	/// <summary>The room's stop_walk_learned: the default ConfigureBalance and muscle stiffness x 1.</summary>
	void LnStopWalk( int r )
	{
		AgentConfigureBalance( r, Kv78, Kv21, Kv119, 1f, true );
		LnMuscleStiffnessX( r, 1f );
	}
	/// <summary>learned::start_walk_balance: bodyBalance maxSteps=WALK_STEP_BUDGET (kv61) start=true.</summary>
	void LnStartWalkBalance( int r ) { XBalanceBegin( r ); XMsgSet( r, 35, (float)LnWalkStepBudget ); XBalancePost( r, XUnset ); }
	/// <summary>learned::drive_walk (and the room's walk_learned frame: off when the head drops below 0.8 m). The phase
	/// advances by 1 / (kv103 * duration) a step, as the reference's fixed 60 Hz step does.</summary>
	void LearnedWalkStep( int r, float dt )
	{
		var st = LearnedState[r];
		if ( (int)MathF.Round( st.x ) != 2 ) return;
		bool train = LearnedState2[r].z > 0.5f;
		if ( train && !LnWalkEpisodeScore( r ) ) return;
		int net = train ? LnNetTrain : LnNetWalk;
		if ( !LnLoaded( net ) ) return;
		float duration = LearnedState2[r].x;
		LnWalkObs( r, st.w );
		LnForward( net, r );
		LnTuneWalk( r );
		float ph = st.w + 1f / (Kv103 * duration);
		st.w = ph - MathF.Floor( ph );   // rem_euclid(1.0)
		st.z += 1f;
		LearnedState[r] = st;
		if ( train ) return;
		float h = LnZ( r, PPos( r, LnHead ) );
		if ( !(MathF.Abs( h ) < 3.0e38f) || h < 0.8f )
		{
			LnStopWalk( r );
			LearnedState[r] = new Vector4( 0f, 0f, 0f, 0f );
		}
	}

	// ---- the controller message (MsgLearned = 88) ---------------------------------------------------------------------
	/// <summary>MsgLearned: slot 0 the mode (0 off, 1 the get-up net, 2 the walk net), slot 1 the walk clip's duration
	/// (s), slot 2 the floor height (chart Y; default 0). Mode 1 is the room's get-up "learned": a fresh agent on the
	/// body as it lies (learn::agent(build, now)), Pick::default. Mode 2 is start_walk_learned: the walk net must have
	/// walk_sizes, the duration must be valid (Walk::new), a fresh agent (walk_agent) with bodyBalance maxSteps kv61,
	/// phase 0. The room's walk_agent also puts the body back on its standing spawn frames; here he walks from where he
	/// stands. Leaving walk resets the balance config and muscles (stop_walk_learned).</summary>
	void LearnedMessage( int r )
	{
		int mode = InI( r, 0, 0 );
		float duration = In( r, 1, 0f );
		var st2 = LearnedState2[r];
		st2.y = In( r, 2, 0f );
		st2.z = 0f;
		int was = (int)MathF.Round( LearnedState[r].x );
		if ( was == 2 && mode != 2 ) LnStopWalk( r );
		if ( was == 1 && mode != 1 ) XIncomingOwn( r, false );
		if ( mode == 1 )
		{
			if ( !LnLoaded( LnNetGetUp ) ) return;   // "no getup.net yet"
			AgentNew( r );
			LearnedState[r] = new Vector4( 1f, 0f, 0f, 0f );
			LearnedState2[r] = st2;
			return;
		}
		if ( mode == 2 )
		{
			var s = LnTexel( LnNetWalk, 0 ); var w = LnWalkSizes();
			bool fits = LnLoaded( LnNetWalk ) && MathF.Round( s.x ) == w.x && MathF.Round( s.y ) == w.y && MathF.Round( s.z ) == w.z && MathF.Round( s.w ) == w.w;
			if ( !fits || !(duration > 0f) || !(duration < 3.0e38f) ) return;   // "no compatible walk.net" / Walk::new's Err
			AgentNew( r );
			LnStartWalkBalance( r );
			st2.x = duration;
			LearnedState[r] = new Vector4( 2f, 0f, 0f, 0f );
			LearnedState2[r] = st2;
			return;
		}
		LearnedState[r] = new Vector4( 0f, 0f, 0f, 0f );
		LearnedState2[r] = st2;
	}
}
