// SPDX-License-Identifier: GPL-3.0-only
// Derived from Delirium Physics (crates/delirium-room/src/learn.rs: Rng, stage, STAGE, KEYS, local, mimic, Walk,
// walk_reward, episode, episode_walk, hurt, starts, train, train_walk, train_mode), a reconstruction of GTA IV's
// Euphoria, ported to the GPU. See docs/ragdoll-port.md and the format notes in RagdollXLearned.gs.

/// <summary>
/// Training the learned controllers on the GPU: learn.rs's evolution strategy (antithetic Gaussian pairs, centred ranks,
/// Adam with weight decay), with the ragdolls themselves as the population: every (pair, sign, try) is one ragdoll
/// running one episode, so the reference's 64 pairs x 2 signs x 2 tries are 256 ragdolls stepping side by side (fewer
/// ragdolls run the episodes in rounds).
///
/// What runs where (all of it on the GPU, inside RagdollBrain):
/// - LnTrainControl (one thread a tick): train_mode's sequence. The xorshift64* Rng (in two 32-bit halves), the 32
///   lying starts' random kicks and stiffnesses, the initial weights (rng.n() * 0.05; the walk net's last layer zero;
///   or the DataTexture's weights grown to the output count when they fit, Net::load(path).map(grown)), every
///   generation's pair seeds and start picks, the jobs handed to the ragdolls, the centred ranks, the statistics.
/// - LnTrainNoise (one thread per pair): noise(seed): a fresh Rng(seed) per pair, np normals in order.
/// - LnTrainUpdate (one thread per weight): the gradient sum over the pairs and the Adam step.
/// - LnTrainJobs (one thread per ragdoll, after Think): a job's start: the body put on its start frames (agent(build,
///   start): a fresh Agent on Ragdoll::new(start), plus the start's kick), the episode's first step, and the 240-step
///   count of a lying start.
/// - Think, through LearnedStep / LearnedWalkStep: every later step of an episode, its reward (episode's per-step
///   terms, walk_reward) scored on the frames the step left, and the episode's end.
/// The phases hand over with a stamp (LnTI[3] = the controller's clock when it entered the phase): a worker kernel runs
/// its phase once whichever side of the controller it is dispatched, and the controller leaves a phase the tick after.
/// LnTrainJobs must run after Think (declaration order: RagdollBrain.gs before this file), because Think's physics drive
/// clears the one-shot set_body teleports a job start writes.
///
/// What the GPU doesn't do (the reference's CPU-side IO, ported as data, not as calls):
/// - net.save(path) every 10 generations and the .live replay file (save_live): the weights stay in LnTW (sizes in
///   LnTI[10..13]); a readback writes them out with tools/learned-net.mjs's .net layout (Net::save). The println lines
///   are LearnedTrainStats.
/// - mimic(frames): the MIMIC file (an env var path read on the CPU). LnMimic holds its steps when someone fills it
///   (LearnedReference kind 0: 11 key points per step, chart coordinates, floor at 0, already scaled by head height /
///   the clip's top as mimic() does); with none the reward is the plain one (refm = None), as without MIMIC.
/// - Walk::new(clips): the game's walk clip sampled at 60 Hz into the 11 KEYS points (local()). LnWalkRef holds them
///   when filled (LearnedReference kind 1, chart-local points; LearnedReferenceInfo gives the count, duration and
///   speed); without them walk training stops in its first phase, as Walk::new's Err does.
/// - walk_input (episode_walk's WASD input every second step: playerctl::control and shottask::apply) has no G# port
///   yet, so the walk episodes run the balancer and the net without the steering input.
/// - The diagnostics that only print (each menu entry's msg::send check, the walk baselines) are not run.
/// Ragdolls used for training need room round them (each runs at its own home, the spot it had when training began)
/// and flat ground (Delirium's floor; heights are measured from each home's floor).
/// </summary>
public sealed partial class RagdollBrain
{
	/// <summary>Train while on (learn.rs train / train_walk), on the first ragdolls the solver holds.</summary>
	[Property] public bool LearnedTrain { get; set; } = false;
	/// <summary>Train the walk net (train_walk) instead of the get-up net (train).</summary>
	[Property] public bool LearnedTrainWalk { get; set; } = false;
	/// <summary>gens.</summary>
	[Property] public int LearnedTrainGenerations { get; set; } = 1000;

	// ---- learn.rs constants -------------------------------------------------------------------------------------------
	const int LnPairs = 64;
	const float LnSigma = 0.04f, LnLr = 0.02f;
	const int LnTries = 2, LnLive = 8;
	const int LnHurtEvery = 3;
	const float LnHurtAmount = 0.5f;
	const int LnPoolMax = 32, LnStartSteps = 240, LnEvalStarts = 8;
	/// <summary>The largest net the training buffers hold (the get-up net with MENU: 26153 weights).</summary>
	const int LnMaxW = 32768;
	const int LnMaxJobs = LnPairs * 2 * LnTries;
	const int LnMaxMimic = 4096, LnMaxWalkRef = 2048, LnKeyN = 11;
	static readonly int[] LnKeys = { 1, 4, 14, 18, 12, 16, 20, 2, 5, 3, 6 };
	static readonly float[] LnStage = { 0f, 0.3f, 1f, 2f, 4f };

	// ---- phases and jobs ----------------------------------------------------------------------------------------------
	const int LpIdle = 0, LpInit = 1, LpStarts = 2, LpWeights = 3, LpGen = 4, LpNoise = 5, LpEpisodes = 6, LpUpdate = 7, LpEval = 8, LpDone = 9, LpError = 10;
	const int LjStart = 0, LjEpisode = 1, LjEval = 2, LjEvalWalk = 3;
	/// <summary>0 phase, 1 generation g, 2 clock, 3 stamp, 4 walk, 5 np, 6 tries_per_pair, 7 pool size, 8 round,
	/// 9 job kind, 10..13 sizes, 14 job count, 15 ragdolls R, 16 gens, 17 error (1 no walk clip, 2 incompatible walk
	/// net, 3 no ragdolls or no joint model, 4 the net is larger than LnMaxW).</summary>
	[Buffer( 32 )] public int[] LnTI;
	/// <summary>The Rng (lo, hi).</summary>
	[Buffer( 4 )] public uint[] LnTU;
	/// <summary>Each pair's seed (lo, hi): rng.u() | 1.</summary>
	[Buffer( LnPairs * 2 )] public uint[] LnSeed;
	/// <summary>tries[k][n]: the pool start of pair k's try n.</summary>
	[Buffer( LnPairs * LnTries )] public int[] LnTryPool;
	/// <summary>net.w, Adam's m1 and m2.</summary>
	[Buffer( LnMaxW )] public float[] LnTW;
	[Buffer( LnMaxW )] public float[] LnM1;
	[Buffer( LnMaxW )] public float[] LnM2;
	/// <summary>noise(seeds[k]) per pair.</summary>
	[Buffer( LnPairs * LnMaxW )] public float[] LnNoise;
	/// <summary>Per job: the episode's score, its distance, its steps.</summary>
	[Buffer( LnMaxJobs )] public float[] LnJobScore;
	[Buffer( LnMaxJobs )] public float[] LnJobDist;
	[Buffer( LnMaxJobs )] public float[] LnJobSteps;
	/// <summary>ret[k][s] (index 2k + s), its rank, distances[k][s].</summary>
	[Buffer( LnPairs * 2 )] public float[] LnRet;
	[Buffer( LnPairs * 2 )] public float[] LnRank;
	[Buffer( LnPairs * 2 )] public float[] LnDistance;
	/// <summary>The start pool: per start, per part: position relative to the home (xyz), then the rotation.</summary>
	[Buffer( LnPoolMax * Parts * 2 )] public Vector4[] LnPool;
	/// <summary>Each lying start's draw: x the kick's direction angle, y its speed, z the body stiffness.</summary>
	[Buffer( LnPoolMax )] public Vector4[] LnStartParam;
	/// <summary>Each ragdoll's home: the floor point it trains at (xyz).</summary>
	[Buffer( MaxRagdolls )] public Vector4[] LnHome;
	/// <summary>Each ragdoll's job: x state (0 none, 1 to start, 2 running, 3 done), y kind, z the job index.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] LnJob;
	/// <summary>The episode: x reward, y best stage, z the mimic's at, w the distance walked.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] LnEp;
	/// <summary>x ticks since a lying start's kick; walk episodes: the origin (xyz) in LnEpOrigin, forward in LnEpFwd.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] LnEp2;
	[Buffer( MaxRagdolls )] public Vector4[] LnEpOrigin;
	[Buffer( MaxRagdolls )] public Vector4[] LnEpFwd;
	/// <summary>The evaluation's pick counts per job and MENU entry (on[p.on] += i % PICK_EVERY == 0).</summary>
	[Buffer( LnEvalStarts * LnMenu )] public int[] LnEvalPicks;
	/// <summary>0 generation, 1 mean, 2 best, 3 distance mean, 4 distance best, 5 eval: standing of 8, 6 eval walk score,
	/// 7 eval distance, 8 eval survived (s), 9 np, 10 pool size, 11 flat starts, 12 error, 13 phase, 14..53 eval picks.</summary>
	[Buffer( 64 )] public float[] LearnedTrainStats;
	/// <summary>The mimic's steps (11 key points each, chart, floor 0) and the walk clip's points (chart-local).</summary>
	[Buffer( LnMaxMimic * LnKeyN )] public Vector4[] LnMimic;
	[Buffer( LnMaxWalkRef * LnKeyN )] public Vector4[] LnWalkRef;
	/// <summary>0 mimic steps, 1 walk points, 2 walk duration, 3 walk speed.</summary>
	[Buffer( 4 )] public float[] LnRefInfo;

	/// <summary>One reference key point: kind 0 the mimic (step, key), kind 1 the walk clip (point, key).</summary>
	[Message]
	public void LearnedReference( int kind, int sample, int key, Vector3 p )
	{
		if ( key < 0 || key >= LnKeyN || sample < 0 ) return;
		if ( kind == 0 && sample < LnMaxMimic ) LnMimic[sample * LnKeyN + key] = new Vector4( p, 0f );
		if ( kind == 1 && sample < LnMaxWalkRef ) LnWalkRef[sample * LnKeyN + key] = new Vector4( p, 0f );
	}
	/// <summary>The reference's size: kind 0 the mimic's steps, kind 1 the walk clip's points, duration and root speed.</summary>
	[Message]
	public void LearnedReferenceInfo( int kind, int count, float duration, float speed )
	{
		if ( kind == 0 ) LnRefInfo[0] = (float)Math.Clamp( count, 0, LnMaxMimic );
		if ( kind == 1 ) { LnRefInfo[1] = (float)Math.Clamp( count, 0, LnMaxWalkRef ); LnRefInfo[2] = duration; LnRefInfo[3] = speed; }
	}

	// ---- the Rng (learn.rs Rng: xorshift64*, as two 32-bit halves) ----------------------------------------------------
	/// <summary>Rng::u: the state's xorshift (12, 25, 27), the output times 0x2545F4914F6CDD1D.</summary>
	static void LnRngU( ref uint lo, ref uint hi, out uint rlo, out uint rhi )
	{
		uint a = lo ^ ((lo >> 12) | (hi << 20)), b = hi ^ (hi >> 12);
		uint b2 = b ^ ((b << 25) | (a >> 7)), a2 = a ^ (a << 25);
		uint a3 = a2 ^ ((a2 >> 27) | (b2 << 5)), b3 = b2 ^ (b2 >> 27);
		lo = a3; hi = b3;
		uint pl, ph;
		Mul64( a3, 0x4F6CDD1Du, 0u, out pl, out ph );
		rlo = pl;
		rhi = ph + a3 * 0x2545F491u + b3 * 0x4F6CDD1Du;
	}
	/// <summary>Rng::f: the top 24 bits over 2^24.</summary>
	static float LnRngF( ref uint lo, ref uint hi )
	{
		uint rl, rh;
		LnRngU( ref lo, ref hi, out rl, out rh );
		return (float)(rh >> 8) / 16777216f;
	}
	/// <summary>Rng::n: Box-Muller.</summary>
	static float LnRngN( ref uint lo, ref uint hi )
	{
		float a = MathF.Max( LnRngF( ref lo, ref hi ), 1e-7f );
		float b = LnRngF( ref lo, ref hi );
		return MathF.Sqrt( -2f * MathF.Log( a ) ) * MathF.Cos( LnTau * b );
	}
	/// <summary>A 64-bit value mod a small n.</summary>
	static int LnMod64( uint lo, uint hi, int n )
	{
		uint un = (uint)Math.Max( n, 1 );
		uint p32 = (0xFFFFFFFFu % un + 1u) % un;
		return (int)(((hi % un) * p32 % un + lo % un) % un);
	}
	/// <summary>learn.rs hurt(seed, n): (seed &gt;&gt; (16 n + 8)) % (4 HURT_EVERY) below 4 picks ul / ur / ll / lr (-1 none).</summary>
	int LnHurtMask( int k, int n )
	{
		uint lo = LnSeed[k * 2], hi = LnSeed[k * 2 + 1];
		int s = 16 * n + 8;
		uint slo = s >= 32 ? hi >> (s - 32) : ((lo >> s) | (hi << (32 - s)));
		uint shi = s >= 32 ? 0u : hi >> s;
		int v = LnMod64( slo, shi, 4 * LnHurtEvery );
		if ( v >= 4 ) return -1;
		return v == 0 ? MaskUl : (v == 1 ? MaskUr : (v == 2 ? MaskLl : MaskLr));
	}

	// ---- the training net (read by LnForward through LnTrainSizes / LnTrainW4) ---------------------------------------
	Vector4 LnTrainSizes() => new Vector4( (float)LnTI[10], (float)LnTI[11], (float)LnTI[12], (float)LnTI[13] );
	float LnTWAt( int i ) => i < LnMaxW ? LnTW[i] : 0f;
	float LnNoiseAt( int k, int i ) => i < LnMaxW ? LnNoise[k * LnMaxW + i] : 0f;
	/// <summary>The weights 4t .. 4t + 3 ragdoll r runs: net.w + sign * SIGMA * noise(seeds[k]) for an episode's
	/// candidate (pair k, sign s), net.w itself for the evaluations.</summary>
	Vector4 LnTrainW4( int r, int t )
	{
		int i = t * 4;
		var w = new Vector4( LnTWAt( i ), LnTWAt( i + 1 ), LnTWAt( i + 2 ), LnTWAt( i + 3 ) );
		var job = LnJob[r];
		if ( (int)MathF.Round( job.y ) != LjEpisode ) return w;
		int c = (int)MathF.Round( job.z ), tpp = Math.Max( LnTI[6], 1 );
		int k = c / (2 * tpp);
		float sign = ((c / tpp) % 2) == 0 ? 1f : -1f;
		var e = new Vector4( LnNoiseAt( k, i ), LnNoiseAt( k, i + 1 ), LnNoiseAt( k, i + 2 ), LnNoiseAt( k, i + 3 ) );
		return w + e * (sign * LnSigma);
	}

	// ---- rewards ------------------------------------------------------------------------------------------------------
	/// <summary>learn.rs stage(h, p).</summary>
	static int LnStageOf( float h, float p )
	{
		if ( h > 1.4f && p > 0.8f ) return 4;
		if ( h > 1.1f && p > 0.6f ) return 3;
		if ( h > 0.8f && p > 0.35f ) return 2;
		if ( h > 0.5f && p > 0f ) return 1;
		return 0;
	}
	static bool LnFinite( float x ) => MathF.Abs( x ) < 3.0e38f;
	/// <summary>learn.rs local(k)'s frame: mid = the hips' midpoint on the floor, inv = minus the yaw of the right
	/// direction (k1 - k0, flat; X when zero).</summary>
	static void LnLocalFrame( Vector3 k0, Vector3 k1, float floor, out Vector3 mid, out Vector4 inv )
	{
		var up = WorldUp();
		mid = Shz( (k0 + k1) * 0.5f, up ) + up * floor;
		inv = QAxis( up, -LnYaw( k1 - k0 ) );
	}
	/// <summary>Key k of local(KEYS.map(fr[k].translation)) for ragdoll r.</summary>
	Vector3 LnLocalKey( int r, int k, Vector3 mid, Vector4 inv ) => QRot( inv, PPos( r, LnKeys[k] ) - mid );
	/// <summary>Walk::reference(phase): the clip's points at the phase, lerped between neighbours.</summary>
	Vector3 LnWalkReference( float phase, int k )
	{
		int n = Math.Max( (int)LnRefInfo[1], 1 );
		float x = (phase - MathF.Floor( phase )) * (float)n;
		int i = ((int)MathF.Floor( x )) % n;
		float t = x - MathF.Floor( x );
		var a = LnWalkRef[i * LnKeyN + k].xyz; var b = LnWalkRef[((i + 1) % n) * LnKeyN + k].xyz;
		return a + (b - a) * t;
	}

	/// <summary>learn.rs episode's per-step reward, called by LearnedStep for a training job before the next step: the
	/// frames the last step left. False when the episode ended (the job's score is written).</summary>
	bool LnEpisodeScore( int r )
	{
		var job = LnJob[r];
		if ( (int)MathF.Round( job.x ) != 2 ) return false;
		int pn = (int)MathF.Round( LearnedState[r].z );
		if ( pn == 0 ) return true;
		int kind = (int)MathF.Round( job.y );
		float h = LnZ( r, PPos( r, LnHead ) ), p = LnZ( r, PPos( r, 0 ) );
		if ( !LnFinite( h ) ) { LnJobEnd( r, -100f, 0f, (float)pn ); return false; }
		var ep = LnEp[r];
		int now = LnStageOf( h, p );
		Vector3 com, comVel;
		ComOf( r, out com, out comVel );
		float own = LnStage[now] + 0.2f * MathF.Min( h, 1.6f ) / 1.6f + (LnStanding( r ) && comVel.Length < 0.5f ? 2f : 0f);
		int best = (int)MathF.Round( ep.y );
		if ( now > best ) { ep.x += 30f * (LnStage[now] - LnStage[best]); best = now; }
		int mn = (int)LnRefInfo[0];
		if ( mn > 0 )
		{
			// the mimic: the nearest of the next 30 reference steps, the progress through it
			float floor = LearnedState2[r].y;
			Vector3 mid; Vector4 inv;
			LnLocalFrame( PPos( r, LnKeys[0] ), PPos( r, LnKeys[1] ), floor, out mid, out inv );
			int at = (int)MathF.Round( ep.z );
			int bj = at;
			float be = 3.0e38f;
			for ( int d = 0; d < 30; d++ )
			{
				int jj = at + d;
				if ( jj >= mn ) break;
				Vector3 rmid; Vector4 rinv;
				LnLocalFrame( LnMimic[jj * LnKeyN].xyz, LnMimic[jj * LnKeyN + 1].xyz, 0f, out rmid, out rinv );
				float e = 0f;
				for ( int k = 0; k < LnKeyN; k++ )
				{
					var dv = LnLocalKey( r, k, mid, inv ) - QRot( rinv, LnMimic[jj * LnKeyN + k].xyz - rmid );
					e += Vector3.Dot( dv, dv );
				}
				e /= 11f;
				if ( e < be ) { be = e; bj = jj; }
			}
			float moved = (float)(bj - at) / (float)mn;
			ep.z = (float)bj;
			ep.x += 3f * MathF.Exp( -4f * be ) + 30f * moved + own;
		}
		else ep.x += own;
		if ( p < 0.5f ) ep.x -= 3f * MathF.Min( XHLen( PVel( r, 0 ) ), 1f );
		ep.y = (float)best;
		LnEp[r] = ep;
		if ( pn >= LnSteps )
		{
			if ( kind == LjEval ) LnJobEnd( r, LnStanding( r ) ? 1f : 0f, 0f, (float)pn );
			else LnJobEnd( r, ep.x / (float)LnSteps, 0f, (float)pn );
			return false;
		}
		return true;
	}
	/// <summary>After a training step: the evaluation's pick count (on[p.on] += i % PICK_EVERY == 0, i the step).</summary>
	void LnEpisodeAfterStep( int r, int on, int pn )
	{
		var job = LnJob[r];
		if ( (int)MathF.Round( job.y ) != LjEval ) return;
		int j = (int)MathF.Round( job.z );
		if ( j < LnEvalStarts && (pn - 1) % LnPickEvery == 0 ) LnEvalPicks[j * LnMenu + on] += 1;
	}

	/// <summary>learn.rs walk_reward on the frames the last step left, and episode_walk's bookkeeping (the distance
	/// along forward, -10 and the end when the reward is None, the end after STEPS). False when the episode ended.</summary>
	bool LnWalkEpisodeScore( int r )
	{
		var job = LnJob[r];
		if ( (int)MathF.Round( job.x ) != 2 ) return false;
		int steps = (int)MathF.Round( LearnedState[r].z );
		if ( steps == 0 ) return true;
		var ep = LnEp[r];
		var fwd = LnEpFwd[r].xyz;
		var p0 = PPos( r, 0 );
		if ( LnFinite( p0.x ) && LnFinite( p0.y ) && LnFinite( p0.z ) ) ep.w = Vector3.Dot( p0 - LnEpOrigin[r].xyz, fwd );
		float speed = LnRefInfo[3];
		float h = LnZ( r, PPos( r, LnHead ) );
		var v = PVel( r, 0 );
		bool some = LnFinite( h ) && h >= 0.8f && LnFinite( v.x ) && LnFinite( v.y ) && LnFinite( v.z );
		float rw = 0f;
		if ( some )
		{
			Vector3 mid; Vector4 inv;
			LnLocalFrame( PPos( r, LnKeys[0] ), PPos( r, LnKeys[1] ), LearnedState2[r].y, out mid, out inv );
			float phase = LearnedState[r].w;
			float err = 0f;
			for ( int k = 0; k < LnKeyN; k++ )
			{
				var dv = LnLocalKey( r, k, mid, inv ) - LnWalkReference( phase, k );
				err += Vector3.Dot( dv, dv );
			}
			var dvel = v - fwd * speed;
			rw = MathF.Exp( -2f * err ) + MathF.Exp( -0.1f * Vector3.Dot( dvel, dvel ) ) + 0.5f * Clamp( Vector3.Dot( v, fwd ), -speed, speed ) + (h > 1.2f ? 1f : 0f);
			some = LnFinite( rw );
		}
		if ( !some )
		{
			ep.x -= 10f;
			LnEp[r] = ep;
			LnJobEnd( r, ep.x / (float)LnSteps, ep.w, (float)steps );
			return false;
		}
		ep.x += rw;
		LnEp[r] = ep;
		if ( steps >= LnSteps ) { LnJobEnd( r, ep.x / (float)LnSteps, ep.w, (float)steps ); return false; }
		return true;
	}

	/// <summary>A job's end: its results, the controller off, and stopAllBehaviours queued so the next job's fresh agent
	/// starts with no behaviour running (Agent::new has none).</summary>
	void LnJobEnd( int r, float score, float distance, float steps )
	{
		var job = LnJob[r];
		int j = (int)MathF.Round( job.z );
		if ( j >= 0 && j < LnMaxJobs ) { LnJobScore[j] = score; LnJobDist[j] = distance; LnJobSteps[j] = steps; }
		job.x = 3f;
		LnJob[r] = job;
		if ( (int)MathF.Round( LearnedState[r].x ) == 2 ) LnStopWalk( r );
		LearnedState[r] = new Vector4( 0f, 0f, 0f, 0f );
		var s2 = LearnedState2[r]; s2.z = 0f; LearnedState2[r] = s2;
		XIncomingOwn( r, false );
		XStopAll( r );
	}

	// ---- the controller (train_mode) ----------------------------------------------------------------------------------
	void LnEnter( int phase ) { LnTI[0] = phase; LnTI[3] = LnTI[2]; LearnedTrainStats[13] = (float)phase; }
	void LnFail( int code ) { LnTI[17] = code; LearnedTrainStats[12] = (float)code; LnEnter( LpError ); }
	/// <summary>Hand jobs [round * R, (round + 1) * R) of the current kind to the ragdolls.</summary>
	void LnAssignRound()
	{
		int rr = LnTI[15], round = LnTI[8], kind = LnTI[9], count = LnTI[14];
		for ( int r = 0; r < MaxRagdolls; r++ )
		{
			if ( r >= rr ) break;
			int j = round * rr + r;
			LnJob[r] = j < count ? new Vector4( 1f, (float)kind, (float)j, 0f ) : new Vector4( 0f, 0f, 0f, 0f );
		}
	}
	/// <summary>True when every ragdoll's job of this round is done.</summary>
	bool LnRoundDone( int rr )
	{
		for ( int r = 0; r < MaxRagdolls; r++ )
		{
			if ( r >= rr ) break;
			int s = (int)MathF.Round( LnJob[r].x );
			if ( s == 1 || s == 2 ) return false;
		}
		return true;
	}
	void LnStartJobs( int kind, int count, int phase )
	{
		LnTI[9] = kind; LnTI[14] = count; LnTI[8] = 0;
		LnAssignRound();
		LnEnter( phase );
	}
	/// <summary>Next round of the jobs, or false when they're all done (it takes R so the generator doesn't cache it
	/// as a parameterless value).</summary>
	bool LnNextRound( int ragdolls )
	{
		if ( !LnRoundDone( ragdolls ) ) return true;
		int rr = Math.Max( ragdolls, 1 );
		if ( (LnTI[8] + 1) * rr >= LnTI[14] ) return false;
		LnTI[8] += 1;
		LnAssignRound();
		return true;
	}
	void LnStopAllJobs()
	{
		for ( int r = 0; r < MaxRagdolls; r++ )
		{
			if ( (int)MathF.Round( LnJob[r].x ) == 2 )
			{
				LearnedState[r] = new Vector4( 0f, 0f, 0f, 0f );
				var s2 = LearnedState2[r]; s2.z = 0f; LearnedState2[r] = s2;
			}
			LnJob[r] = new Vector4( 0f, 0f, 0f, 0f );
		}
	}

	/// <summary>train_mode: the phases, one step a tick.</summary>
	[Kernel( Threads = 64 )]
	void LnTrainControl( uint id )
	{ if ( !TrainingBuild ) return;
		if ( id != 0u ) return;
		LnTI[2] += 1;
		int phase = LnTI[0];
		if ( !LearnedTrain )
		{
			if ( phase != LpIdle ) { LnStopAllJobs(); LnEnter( LpIdle ); }
			return;
		}
		if ( phase == LpIdle ) { LnEnter( LpInit ); return; }
		if ( phase == LpDone || phase == LpError ) return;
		var solver = Scene.First<Ragdoll>();
		if ( phase == LpInit )
		{
			int rr = solver.IsValid() ? Math.Min( solver.Count, MaxRagdolls ) : 0;
			if ( rr < 1 || !JointModelLoaded() ) { LnFail( 3 ); return; }
			LnTI[15] = rr;
			bool walk = LearnedTrainWalk;
			LnTI[4] = walk ? 1 : 0;
			LnTI[1] = 0;
			LnTI[16] = Math.Max( LearnedTrainGenerations, 0 );
			LnTI[6] = walk ? 1 : LnTries;
			if ( walk )
			{
				// Walk::new: a clip with a valid duration and root motion; an existing walk net must have walk_sizes
				if ( !(LnRefInfo[1] >= 1f) || !(LnRefInfo[2] > 0f) || !(LnRefInfo[3] > 0f) ) { LnFail( 1 ); return; }
				if ( LnLoaded( LnNetWalk ) )
				{
					var s = LnTexel( LnNetWalk, 0 ); var w = LnWalkSizes();
					if ( MathF.Round( s.x ) != w.x || MathF.Round( s.y ) != w.y || MathF.Round( s.z ) != w.z || MathF.Round( s.w ) != w.w ) { LnFail( 2 ); return; }
				}
			}
			// every ragdoll's home: under its pelvis, its floor where its lowest part rests (the bind pose's lowest
			// part centre above the build's floor)
			float bindLow = 3.0e38f;
			for ( int k = 0; k < Parts; k++ ) bindLow = MathF.Min( bindLow, Vector3.Dot( BindCentre( k ), WorldUp() ) );
			for ( int r = 0; r < MaxRagdolls; r++ )
			{
				if ( r >= rr ) break;
				float low = 3.0e38f;
				for ( int k = 0; k < Parts; k++ ) low = MathF.Min( low, Vector3.Dot( PPos( r, k ), WorldUp() ) );
				var hp = Shz( PPos( r, 0 ) - BindCentre( 0 ), WorldUp() );
				LnHome[r] = new Vector4( hp + WorldUp() * (low - bindLow), 0f );
				LnJob[r] = new Vector4( 0f, 0f, 0f, 0f );
			}
			// let mut rng = Rng(0x9E3779B97F4A7C15)
			uint lo = 0x7F4A7C15u, hi = 0x9E3779B9u;
			if ( walk )
			{
				// pool = [frames]: the standing spawn pose
				for ( int k = 0; k < Parts; k++ )
				{
					LnPool[k * 2] = new Vector4( BindCentre( k ), 0f );
					LnPool[k * 2 + 1] = BindRotation( k );
				}
				LnTI[7] = 1;
				LnTU[0] = lo; LnTU[1] = hi;
				LnEnter( LpWeights );
				return;
			}
			// starts(build, world, frames, 32, rng): each start's kick direction, speed and stiffness
			for ( int t = 0; t < LnPoolMax; t++ )
			{
				float ang = LnRngF( ref lo, ref hi ) * LnTau;
				float kick = 1.5f + 2.5f * LnRngF( ref lo, ref hi );
				float stiff = 2f + 3f * LnRngF( ref lo, ref hi );
				LnStartParam[t] = new Vector4( ang, kick, stiff, 0f );
			}
			LnTU[0] = lo; LnTU[1] = hi;
			LnTI[7] = LnPoolMax;
			LnStartJobs( LjStart, LnPoolMax, LpStarts );
			return;
		}
		if ( phase == LpStarts )
		{
			if ( LnNextRound( LnTI[15] ) ) return;
			int fallen = 0;
			for ( int t = 0; t < LnPoolMax; t++ ) if ( Vector3.Dot( LnPool[(t * Parts + LnHead) * 2].xyz, WorldUp() ) < 0.5f ) fallen++;
			LearnedTrainStats[11] = (float)fallen;
			LnEnter( LpWeights );
			return;
		}
		if ( phase == LpWeights )
		{
			bool walk = LnTI[4] != 0;
			// sizes: walk_sizes, or [obs len, HIDDEN, HIDDEN, 3 (parts - 1) + 2 + MENU + 3]
			var sizes = walk ? LnWalkSizes() : new Vector4( (float)LnBodyObsLen, (float)LnHidden, (float)LnHidden, (float)(Ki0 * (Parts - 1) + 2 + LnMenu + Ki0) );
			LnTI[10] = (int)sizes.x; LnTI[11] = (int)sizes.y; LnTI[12] = (int)sizes.z; LnTI[13] = (int)sizes.w;
			int np = LnLen( sizes );
			if ( np > LnMaxW ) { LnFail( 4 ); return; }
			LnTI[5] = np;
			LearnedTrainStats[9] = (float)np; LearnedTrainStats[10] = (float)LnTI[7];
			// Net::load(path).map(|n| n.grown(sizes[3])).filter(|n| n.sizes == sizes): the DataTexture's weights
			int src = walk ? LnNetWalk : LnNetGetUp;
			bool fits = false;
			if ( LnLoaded( src ) )
			{
				var s = LnTexel( src, 0 );
				int out0 = LnSizeAt( s, 3 );
				int grownOut = Math.Max( out0, LnSizeAt( sizes, 3 ) );
				fits = LnSizeAt( s, 0 ) == LnSizeAt( sizes, 0 ) && LnSizeAt( s, 1 ) == LnSizeAt( sizes, 1 ) && LnSizeAt( s, 2 ) == LnSizeAt( sizes, 2 ) && grownOut == LnSizeAt( sizes, 3 );
				if ( fits )
				{
					// grown: the last layer's rows past the file's outputs, and their biases, are zero
					int n2 = LnSizeAt( s, 2 );
					int lastOld = LnLen( s ) - (n2 * out0 + out0);
					for ( int i = 0; i < LnMaxW; i++ )
					{
						if ( i >= np ) break;
						float v = 0f;
						if ( i < lastOld ) v = LnWeightAt( src, 0, i );
						else
						{
							int q = i - lastOld;
							int outN = LnSizeAt( sizes, 3 );
							if ( q < n2 * outN ) { int jr = q / n2; if ( jr < out0 ) v = LnWeightAt( src, 0, lastOld + q ); }
							else { int jb = q - n2 * outN; if ( jb < out0 ) v = LnWeightAt( src, 0, lastOld + n2 * out0 + jb ); }
						}
						LnTW[i] = v;
					}
				}
			}
			if ( !fits )
			{
				uint lo = LnTU[0], hi = LnTU[1];
				for ( int i = 0; i < LnMaxW; i++ )
				{
					if ( i >= np ) break;
					LnTW[i] = LnRngN( ref lo, ref hi ) * 0.05f;
				}
				LnTU[0] = lo; LnTU[1] = hi;
				if ( walk )
				{
					int last = np - (LnSizeAt( sizes, 2 ) + 1) * LnSizeAt( sizes, 3 );
					for ( int i = 0; i < LnMaxW; i++ ) { if ( i >= np ) break; if ( i >= last ) LnTW[i] = 0f; }
				}
			}
			for ( int i = 0; i < LnMaxW; i++ ) { LnM1[i] = 0f; LnM2[i] = 0f; }
			LnEnter( LpGen );
			return;
		}
		if ( phase == LpGen )
		{
			if ( LnTI[1] >= LnTI[16] ) { LnEnter( LpDone ); return; }
			uint lo = LnTU[0], hi = LnTU[1];
			// seeds: rng.u() | 1 per pair; tries: rng.u() % pool.len() per pair and try
			for ( int k = 0; k < LnPairs; k++ )
			{
				uint ul, uh;
				LnRngU( ref lo, ref hi, out ul, out uh );
				LnSeed[k * 2] = ul | 1u; LnSeed[k * 2 + 1] = uh;
			}
			int tpp = LnTI[6];
			for ( int k = 0; k < LnPairs; k++ )
				for ( int n = 0; n < LnTries; n++ )
				{
					if ( n >= tpp ) break;
					uint ul, uh;
					LnRngU( ref lo, ref hi, out ul, out uh );
					LnTryPool[k * LnTries + n] = LnMod64( ul, uh, LnTI[7] );
				}
			LnTU[0] = lo; LnTU[1] = hi;
			LnEnter( LpNoise );
			return;
		}
		if ( phase == LpNoise )
		{
			if ( LnTI[2] <= LnTI[3] ) return;
			LnStartJobs( LjEpisode, LnPairs * 2 * LnTI[6], LpEpisodes );
			return;
		}
		if ( phase == LpEpisodes )
		{
			if ( LnNextRound( LnTI[15] ) ) return;
			int tpp = LnTI[6];
			int total = LnPairs * 2;
			float mean = 0f, best = -3.0e38f, dmean = 0f, dbest = -3.0e38f;
			for ( int q = 0; q < total; q++ )
			{
				float sc = 0f, ds = 0f;
				for ( int n = 0; n < LnTries; n++ ) { if ( n >= tpp ) break; sc += LnJobScore[q * tpp + n]; ds += LnJobDist[q * tpp + n] / (float)tpp; }
				LnRet[q] = sc / (float)tpp;
				LnDistance[q] = ds;
				mean += LnRet[q]; best = MathF.Max( best, LnRet[q] );
				dmean += ds; dbest = MathF.Max( dbest, ds );
			}
			// the centred ranks: a stable sort by score, rank = position / (N - 1) - 0.5
			for ( int q = 0; q < total; q++ )
			{
				int pos = 0;
				for ( int o = 0; o < total; o++ ) if ( LnRet[o] < LnRet[q] || (LnRet[o] == LnRet[q] && o < q) ) pos++;
				LnRank[q] = (float)pos / (float)(total - 1) - 0.5f;
			}
			LearnedTrainStats[0] = (float)LnTI[1];
			LearnedTrainStats[1] = mean / (float)total; LearnedTrainStats[2] = best;
			LearnedTrainStats[3] = dmean / (float)total; LearnedTrainStats[4] = dbest;
			LnEnter( LpUpdate );
			return;
		}
		if ( phase == LpUpdate )
		{
			if ( LnTI[2] <= LnTI[3] ) return;
			int g = LnTI[1];
			if ( g % 10 == 9 || g + 1 == LnTI[16] )
			{
				// the evaluation (and net.save(path): the weights stay in LnTW)
				if ( LnTI[4] != 0 ) LnStartJobs( LjEvalWalk, 1, LpEval );
				else
				{
					for ( int q = 0; q < LnEvalStarts * LnMenu; q++ ) LnEvalPicks[q] = 0;
					LnStartJobs( LjEval, Math.Min( LnEvalStarts, LnTI[7] ), LpEval );
				}
				return;
			}
			LnTI[1] = g + 1;
			LnEnter( LpGen );
			return;
		}
		if ( phase == LpEval )
		{
			if ( LnNextRound( LnTI[15] ) ) return;
			if ( LnTI[4] != 0 )
			{
				LearnedTrainStats[6] = LnJobScore[0]; LearnedTrainStats[7] = LnJobDist[0]; LearnedTrainStats[8] = LnJobSteps[0] / 60f;
			}
			else
			{
				float up = 0f;
				for ( int j = 0; j < LnEvalStarts; j++ ) if ( j < LnTI[14] ) up += LnJobScore[j];
				LearnedTrainStats[5] = up;
				for ( int k = 0; k < LnMenu; k++ )
				{
					int c = 0;
					for ( int j = 0; j < LnEvalStarts; j++ ) c += LnEvalPicks[j * LnMenu + k];
					LearnedTrainStats[14 + k] = (float)c;
				}
			}
			LnTI[1] += 1;
			LnEnter( LpGen );
			return;
		}
	}

	/// <summary>noise(seeds[k]): pair k's np normals from a fresh Rng(seed), once per generation.</summary>
	// the three worker kernels dispatch nothing while no training runs (LnTrainControl keeps the phases)
	[Local] public int LnNoiseCount;
	[Local] public int LnUpdateCount;
	[Local] public int LnJobCount;
	[Kernel( Threads = LnPairs, Count = nameof( LnNoiseCount ) )]
	void LnTrainNoise( uint id )
	{ if ( !TrainingBuild ) return;
		if ( LnTI[0] != LpNoise || LnTI[2] != LnTI[3] ) return;
		int k = (int)id;
		uint lo = LnSeed[k * 2], hi = LnSeed[k * 2 + 1];
		int np = LnTI[5];
		for ( int i = 0; i < LnMaxW; i++ )
		{
			if ( i >= np ) break;
			LnNoise[k * LnMaxW + i] = LnRngN( ref lo, ref hi );
		}
	}

	/// <summary>The update: grad_i = sum_k (rank[2k] - rank[2k + 1]) e_k,i / (2 PAIRS SIGMA), then Adam (t = g + 1) on
	/// grad_i - 0.005 w_i.</summary>
	[Kernel( Threads = LnMaxW, Local = 256, Count = nameof( LnUpdateCount ) )]
	void LnTrainUpdate( uint id )
	{ if ( !TrainingBuild ) return;
		if ( LnTI[0] != LpUpdate || LnTI[2] != LnTI[3] ) return;
		int i = (int)id;
		if ( i >= LnTI[5] ) return;
		float grad = 0f;
		for ( int k = 0; k < LnPairs; k++ )
		{
			float d = LnRank[2 * k] - LnRank[2 * k + 1];
			grad += d * LnNoise[k * LnMaxW + i] / (2f * (float)LnPairs * LnSigma);
		}
		int t = LnTI[1] + 1;
		float gi = grad - 0.005f * LnTW[i];
		float m1 = 0.9f * LnM1[i] + 0.1f * gi;
		float m2 = 0.999f * LnM2[i] + 0.001f * gi * gi;
		LnM1[i] = m1; LnM2[i] = m2;
		LnTW[i] += LnLr * (m1 / (1f - MathF.Pow( 0.9f, (float)t ))) / (MathF.Sqrt( m2 / (1f - MathF.Pow( 0.999f, (float)t )) ) + 1e-8f);
	}

	// ---- the jobs (after Think) ---------------------------------------------------------------------------------------
	/// <summary>Every ragdoll's job: a job to start is started; a lying start counts its 240 steps and is recorded.</summary>
	[Kernel( Threads = MaxRagdolls, Count = nameof( LnJobCount ) )]
	void LnTrainJobs( uint id )
	{ if ( !TrainingBuild ) return;
		int r = (int)id;
		if ( r >= LnTI[15] || LnTI[0] == LpIdle ) return;
		var solver = Scene.First<Ragdoll>();
		if ( !solver.IsValid() || r >= solver.Count || solver.Alive[r] == 0 ) return;
		var job = LnJob[r];
		int state = (int)MathF.Round( job.x ), kind = (int)MathF.Round( job.y ), j = (int)MathF.Round( job.z );
		if ( state == 1 ) return;   // started by the read stage (LnJobStartIfDue)
		if ( state == 2 && kind == LjStart )
		{
			var e2 = LnEp2[r]; e2.x += 1f; LnEp2[r] = e2;
			if ( e2.x < (float)LnStartSteps ) return;
			// a.doll.frames().collect(): the start's frames, relative to the home
			var home = LnHome[r].xyz;
			for ( int k = 0; k < Parts; k++ )
			{
				LnPool[(j * Parts + k) * 2] = new Vector4( PPos( r, k ) - home, 0f );
				LnPool[(j * Parts + k) * 2 + 1] = PRot( r, k );
			}
			job.x = 3f; LnJob[r] = job;
			XStopAll( r );
		}
	}

	/// <summary>The read stage's job start: a job due on this ragdoll starts on its start frames now, so this tick's
	/// think stages are the job's (Agent::new replaces the agent, as the reference's re-think after its think does).</summary>
	/// <summary>Training compiled in (the trainer kernels, the job start): off, this build carries the learned data only; the
	/// trainer's programs cost minutes of driver compile (the job start alone 385 s) and training is a separate session.</summary>
	public const bool TrainingBuild = false;
	void LnJobStartIfDue( int r )
	{
		if ( r >= LnTI[15] || LnTI[0] == LpIdle ) return;
		var job = LnJob[r];
		if ( (int)MathF.Round( job.x ) != 1 ) return;
		LnJobStart( r, (int)MathF.Round( job.y ), (int)MathF.Round( job.z ) );
	}
	/// <summary>The teleport onto a job's start frames with its kick, after this tick's physics drive (ThinkDrive).</summary>
	void LnTeleportIfPending( int r )
	{
		if ( LnRethink[r].w < 0.5f ) return;
		var kickV = LnRethink[r].xyz;
		for ( int k = 0; k < Parts; k++ ) DollSetBody( r, k, PPos( r, k ), PRot( r, k ), kickV, new Vector3( 0f, 0f, 0f ) );
		LnRethink[r] = new Vector4( 0f, 0f, 0f, 0f );
	}
	/// <summary>A job start's pending teleport onto its start frames: xyz the kick velocity, w 1 while pending.</summary>
	[Buffer( MaxRagdolls )] public Vector4[] LnRethink;
	/// <summary>Apply ragdoll r's queued messages now (msg::send's immediate effect).</summary>
	void LnDrainNow( int r )
	{
		int n = Math.Min( QueueCount[r], QueueLength );
		for ( int q = 0; q < Loop.Rolled( QueueLength ) && q < n; q++ )
		{
			if ( !ApplyMessageA( r, QueueMsg[r * QueueLength + q], QueueParam[r * QueueLength + q], QueuePos[r * QueueLength + q] ) )
				ApplyMessageB( r, QueueMsg[r * QueueLength + q], QueueParam[r * QueueLength + q], QueuePos[r * QueueLength + q] );
		}
		QueueCount[r] = 0;
	}

	/// <summary>A job's start: agent(build, start) (Ragdoll::new on the start frames, Agent::new), the start's kick and
	/// stiffness, or the episode's injury / walk balance and its first step, then the rest of this step's think
	/// (behave, the physics drive, rigid) and the teleport onto the start frames.</summary>
	void LnJobStart( int r, int kind, int j )
	{
		if ( QueueCount[r] != 0 ) return;   // the last job's stopAllBehaviours is still on its way
		var home = LnHome[r].xyz;
		var up = WorldUp();
		int t = 0;
		var kickV = new Vector3( 0f, 0f, 0f );
		bool standing = false;
		if ( kind == LjStart )
		{
			standing = true;
			var sp = LnStartParam[j];
			kickV = QRot( QAxis( up, sp.x ), new Vector3( 1f, 0f, 0f ) ) * sp.y;   // Quat::from_rotation_z(f TAU) * X, times the speed
		}
		else if ( kind == LjEpisode )
		{
			int tpp = Math.Max( LnTI[6], 1 );
			t = LnTryPool[(j / (2 * tpp)) * LnTries + j % tpp];
		}
		else if ( kind == LjEval ) t = j;
		// the brain's view of the body on the start frames (Ragdoll::new(build, start, v): still, but for the kick)
		for ( int k = 0; k < Parts; k++ )
		{
			int i = r * Parts + k;
			var pos = standing ? home + BindCentre( k ) : home + LnPool[(t * Parts + k) * 2].xyz;
			var rot = standing ? BindRotation( k ) : LnPool[(t * Parts + k) * 2 + 1];
			BPos[i] = new Vector4( pos, 0f );
			BRot[i] = QNorm( rot );
			BVel[i] = new Vector4( kickV, 0f );
			BAng[i] = new Vector4( 0f, 0f, 0f, 0f );
			BTouch[i] = 0;
			PartTorque[i] = new Vector4( 0f, 0f, 0f, 0f );
			PartForce[i] = new Vector4( 0f, 0f, 0f, 0f );
			PartImpulse[i] = new Vector4( 0f, 0f, 0f, 0f );
		}
		CacheBody( r );   // the body view is now the start frames
		for ( int jj = 0; jj < Joints; jj++ ) EffActual[EI( r, jj )] = new Vector4( AngleAt( jj, PRot( r, JointParent( jj ) ), PRot( r, JointChild( jj ) ) ), 0f );
		AgentNew( r );
		Feedback[r] = 0;
		float dt = MathF.Max( Time.Delta, 1e-4f );
		var s2 = new Vector4( LnRefInfo[2], Vector3.Dot( home, up ), kind == LjStart ? 0f : 1f, 0f );
		LearnedState2[r] = s2;
		LnEp[r] = new Vector4( 0f, 0f, 0f, 0f );
		LnEp2[r] = new Vector4( 0f, 0f, 0f, 0f );
		if ( kind == LjStart )
		{
			AgentSetStiffness( r, LnStartParam[j].z, 1f, MaskFb );   // a.set_stiffness(2 + 3 f, 1)
			LearnedState[r] = new Vector4( 0f, 0f, 0f, 0f );
		}
		else if ( LnTI[4] != 0 )
		{
			// walk_agent: bodyBalance maxSteps kv61 start=true, now; origin and forward from the start frames
			LnStartWalkBalance( r );
			LnDrainNow( r );
			LnEpOrigin[r] = new Vector4( PPos( r, 0 ), 0f );
			var f = Shz( Vector3.Cross( up, PPos( r, Ki1 ) - PPos( r, 1 ) ), up );
			LnEpFwd[r] = new Vector4( Vector3.Dot( f, f ) > 0f ? VNorm( f ) : new Vector3( 1f, 0f, 0f ), 0f );
			LearnedState[r] = new Vector4( 2f, 0f, 0f, 0f );
			LnJob[r] = new Vector4( 2f, (float)kind, (float)j, 0f );
			LearnedWalkStep( r, dt );
		}
		else
		{
			// episode: the injury of hurt(seeds[k], n), now (a.extras.send); then the first step
			if ( kind == LjEpisode )
			{
				int tpp = Math.Max( LnTI[6], 1 );
				int mask = LnHurtMask( j / (2 * tpp), j % tpp );
				if ( mask >= 0 )
				{
					XMsgBegin( r ); XMsgSet( r, 1, (float)mask ); XMsgSet( r, 2, LnHurtAmount ); XMsgPost( r, MsgInjury, XUnset );
					LnDrainNow( r );
				}
			}
			LearnedState[r] = new Vector4( 1f, 0f, 0f, 0f );
			LnJob[r] = new Vector4( 2f, (float)kind, (float)j, 0f );
			LearnedStep( r, dt );
		}
		LnJob[r] = new Vector4( 2f, (float)kind, (float)j, 0f );
		// the rest of this step's think, then the teleport (after the physics drive cleared the last set_body): the
		// think stages after the read stage run them for this ragdoll, ThinkDrive teleports
		LnRethink[r] = new Vector4( kickV, 1f );
	}
}
