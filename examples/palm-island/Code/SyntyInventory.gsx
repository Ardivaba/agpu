using static Sandbox.Gpu.Glsl;

/// <summary>
/// The inventory: Tab opens a backpack, the loadout and the crate the walker stands at (SyntyStash), in GSX. Items
/// take cells of a grid and are moved by dragging (R turns the one being dragged a quarter round, if it is longer one
/// way than the other); stacks merge and split; rounds dragged onto a magazine are pressed
/// in one by one; a magazine goes into the weapon that takes it. The walker stands still while it is open (FlatWalker
/// reads Open). The weapon in the hands is the one SyntyGun fires: every shot takes a round out of the fitted
/// magazine, a reload swaps it for the fullest one of the backpack.
///
/// A shop is a container too (Shop: the column on the right while trading). What it sells lies in it with a price
/// (Price: for one of it, in dollars; dollars themselves are sold for chips). Money let go on something for sale buys
/// as much of it as it pays for and there is: the goods appear beside the stock, to be dragged over; the money goes
/// into the shop's own. E in front of somebody at their post (SyntyHost) opens the backpack at their shop.
/// </summary>
[Title( "Synty inventory" ), Category( "Synty" ), Icon( "backpack" ), Order( 61 )]
public sealed class SyntyInventory : GpuComponent
{
	[Property] public Texture Icons { get; set; } = "textures/items.png";
	/// <summary>Seconds to press one round into a magazine.</summary>
	[Property] public float LoadSeconds { get; set; } = 0.28f;
	/// <summary>Casino chips the walker has from the start, besides what the backpack begins with.</summary>
	[Property] public int StartChips { get; set; }

	const int Items = 96;
	const int Cell = 68;
	/// <summary>Containers: the backpack, the hands, the weapon's magazine well, Crate + a stash's index,
	/// Trunk + a craft's class * 16 + its Id (0 car, 1 bike, 2 tank, 3 boat, 4 jet ski, 5 helicopter, 6 plane, 7 jet),
	/// and Pile + one of the eight places something was put down on the ground.</summary>
	const int Pack = 1, Hands = 3, Well = 4, Muzzle = 5, Crate = 8, Trunk = 16, Pile = 144, Shop = 152, Pockets = 153;
	const int Dollars = 12, Chips = 13;
	const int Piles = 8;
	const int ActUse = 1, ActUnload = 2, ActSplit = 3, ActMend = 4, ActSend = 5, ActFollow = 6, ActBuy = 7;
	/// <summary>Kilograms carried without a cost, and where the walker is at its slowest.</summary>
	public const float LightLoad = 12f, FullLoad = 30f;

	[Local] public bool Open;
	[Local] public bool Seeded;
	// an item: its kind + 1 (0: the record is free), the container it is in, its cell, its count (a magazine's rounds)
	[Local, Size( 96 )] public int[] Kind;
	[Local, Size( 96 )] public int[] Where;
	[Local, Size( 96 )] public int[] X;
	[Local, Size( 96 )] public int[] Y;
	[Local, Size( 96 )] public int[] Count;
	[Local, Size( 96 )] public int[] Price;
	/// <summary>1: the item lies a quarter round (as wide as it is tall and as tall as it is wide). Spun is the item
	/// last dragged and Spin how R has it lying since it was taken up: it is put down that way.</summary>
	[Local, Size( 96 )] public int[] Turned;
	[Local] public int Spun = -1;
	[Local] public bool Spin;
	/// <summary>Trading: the shop is the container shown. Counter: somebody to trade with is in front of the walker.</summary>
	[Local] public bool Trading;
	[Local] public bool Counter;
	[Local] public bool ShopFilled;
	[Local] public bool Treated;
	[Local] public int ActCount;
	/// <summary>The last trade, for whoever keeps the shop: counted on with each, what was got (the goods' kind) and how many.</summary>
	[Local] public int TradeSeq;
	[Local] public int TradeGot;
	[Local] public int TradeCount;
	[Local] public bool Dragged;
	[Local] public int Heard;
	[Local] public int Loading = -1;
	[Local] public int LoadFrom = -1;
	[Local] public float LoadAt;
	[Local] public float Clock;
	[Local] public int Tip = -1;
	[Local] public int Menu = -1;
	[Local] public Vector2 MenuAt;
	[Local] public bool CloseMenu;
	[Local] public int AimAt;
	[Local] public int AimX;
	[Local] public int AimY;
	[Local] public bool AimFits;
	/// <summary>What the frame noted for Settle: what was let go and where, where the dragged item is held over, the
	/// menu's choice (Act*), and the table of loot to hand out (-1 none) with the container it goes to.</summary>
	[Local] public int DropItem;
	[Local] public int DropWhere;
	[Local] public Vector2 DropAt;
	[Local] public int AimItem;
	[Local] public int AimWant;
	[Local] public Vector2 AimPoint;
	[Local] public int Act;
	[Local] public int ActItem;
	[Local] public int ActWhere;
	[Local] public int Give = -1;
	[Local] public int GiveWhere;
	/// <summary>The container of the stash in reach (0: none) and what kind of stash it is.</summary>
	[Local] public int Shown;
	[Local] public int ShownLoot;
	[Local] public Vector3 ShownAt;
	[Local] public float ShownReach;
	[Local] public int Filled;
	[Local, Size( 4 )] public int[] Stocked;
	[Local] public float Weight;
	/// <summary>The piles on the ground (SyntyPile draws a bag at each): whether it holds something, and where.</summary>
	[Local, Size( 8 )] public int[] PileOn;
	[Local, Size( 8 )] public Vector3[] PileAt;
	/// <summary>What SyntyGun and the HUD read: the kind of the weapon in the hands (-1 none), whether a magazine is
	/// fitted and its rounds, the fullest spare magazine of the backpack (-1 none) and the rounds in all of them.</summary>
	[Local] public int Held = -1;
	[Local] public bool Fitted;
	/// <summary>A suppressor is on the pistol in the hands (the loadout's muzzle slot): its shots are quiet (SyntyGun).</summary>
	[Local] public bool Silenced;
	/// <summary>Everybody placed has pockets (the container Pockets + their Person): the column on the right when the
	/// walker is close behind them (a hand in their pocket) or by them once they are dead or down. What is in them is given the
	/// first time they are reached: KeyHolder (a Person; -1 nobody) has the vault's key and a guard's things, the rest
	/// a little money and whatever. HasKey: the key is in the backpack (a locked door asks).</summary>
	[Property] public int KeyHolder { get; set; } = -1;
	[Property] public float PocketReach { get; set; } = 1.5f;
	[Local] public uint Picked0;
	[Local] public uint Picked1;
	[Local] public bool HasKey;
	[Local] public int Rounds;
	[Local] public int Spare = -1;
	[Local] public int Reserve;
	/// <summary>The gun's shots and reloads already taken into account.</summary>
	[Local] public int Spent;
	[Local] public int Reloaded;
	/// <summary>The casino chips in the backpack, as a table or a machine may count on them (Purse), and what those have
	/// taken out of them or paid into them and Settle has yet to move (ChipDue; Chip asks). The dollars, the same way
	/// (Wallet, CashDue, Cash): a table changes them for chips.</summary>
	[Local] public int Purse;
	[Local] public int ChipDue;
	[Local] public int Wallet;
	[Local] public int CashDue;

	[Message]
	public void Chip( int change ) { ChipDue += change; }
	[Message]
	public void Cash( int change ) { CashDue += change; }

	// kinds: 0 plain, 1 rounds, 2 magazine, 3 weapon, 4 what goes on a muzzle
	const int Pistol = 4, Suppressor = 14, Key = 15;
	static readonly string[] Names = { "9x19 rounds", "5.56 rounds", "Pistol magazine", "Rifle magazine", "Pistol", "Rifle", "Gas mask", "Syringe", "Soda", "Canned food", "Fuel can", "Pliers", "Dollars", "Casino chips", "Suppressor", "Vault key" };
	static readonly int[] Class = { 1, 1, 2, 2, 3, 3, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0 };
	static readonly int[] Wide = { 1, 1, 1, 1, 2, 4, 2, 1, 1, 1, 2, 2, 1, 1, 2, 1 };
	static readonly int[] Tall = { 1, 1, 1, 2, 1, 2, 2, 1, 2, 1, 2, 1, 1, 1, 1, 1 };
	/// <summary>How many fit in one stack; a magazine's rounds.</summary>
	static readonly int[] Holds = { 50, 60, 15, 30, 1, 1, 1, 5, 1, 3, 1, 1, 5000, 5000, 1, 1 };
	/// <summary>A magazine's rounds, a weapon's magazine.</summary>
	static readonly int[] Takes = { -1, -1, 0, 1, 2, 3, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1 };
	static readonly float[] Grams = { 12, 12, 90, 130, 850, 3400, 600, 40, 520, 380, 900, 450, 1, 1, 280, 30 };
	static readonly int[] AtlasX = { 0, 1, 2, 3, 4, 0, 4, 6, 7, 6, 4, 6, 0, 1, 6, 2 };
	static readonly int[] AtlasY = { 0, 0, 0, 0, 0, 2, 1, 0, 0, 1, 3, 2, 1, 1, 3, 1 };
	static readonly string[] Stashes = { "Ammo crate", "Weapon crate", "Supplies", "Crate", "Trunk", "Saddlebags", "Stowage", "Hold", "Seat locker", "Cabin", "Cabin", "Cockpit", "Ground", "Cashier", "Pockets" };
	static readonly int[] TrunkWide = { 6, 3, 6, 6, 3, 5, 5, 2 };
	static readonly int[] TrunkTall = { 5, 2, 4, 6, 2, 4, 4, 2 };
	static readonly float[] TrunkReach = { 3.4f, 2.4f, 5f, 5.5f, 2.6f, 4.5f, 5f, 6f };
	static readonly string[] Vitals = { "Health", "Stamina", "Water", "Food" };
	/// <summary>Loot, as tables of a kind and a count: table t is the entries LootFrom[t] .. LootFrom[t + 1]. 0 what the
	/// walker starts with (the pistol in the hands, its magazine fitted, the rest in the backpack); 1..4 a stash by its
	/// Loot (ammunition, weapons, supplies, a bit of everything); 5 the APC; 6..9 a car by its Id's low two bits;
	/// 10..16 a bike, the tank, a boat, a jet ski, the helicopter, the plane, the jet; 17 what a cashier has for sale; 18 what the cashier puts on the house for somebody who has earned it; 19 the key holder's pockets; 20..23 anybody else's, by their Person.</summary>
	static readonly int[] LootKind = { 4, 2, 2, 0, 7, 8, 12, 14,  3, 3, 2, 1, 1, 1, 0, 0,  5, 3, 3, 1, 14,  6, 10, 11, 8, 7, 9,  6, 2, 0, 1, 7, 9,  3, 1,  8,  10,  11,  10, 7,  7,  1, 1, 3,  9, 8, 10,  6,  7, 9,  13, 12,  13,  15, 2, 12, 11, 9,  12,  12, 13,  12, 8,  13, 7 };
	static readonly int[] LootCount = { 1, 15, 15, 50, 2, 1, 500, 1,  30, 0, 15, 60, 60, 45, 50, 50,  1, 30, 12, 40, 1,  1, 1, 1, 1, 5, 3,  1, 15, 37, 23, 3, 2,  30, 60,  1,  1,  1,  1, 2,  2,  60, 60, 30,  3, 1, 1,  1,  5, 2,  1000, 2000,  777,  1, 15, 240, 1, 1,  60,  140, 50,  25, 1,  120, 1 };
	static readonly int[] LootFrom = { 0, 8, 16, 21, 27, 33, 35, 36, 37, 38, 40, 41, 44, 47, 47, 48, 50, 50, 52, 53, 58, 59, 61, 63, 65 };

	// ---------------------------------------------------------------- containers

	// The driver inlines every call, so what is large (Place, with its loops over the cells and the items) is called
	// from one place: loot, the menu's choices and what is let go are noted in fields and done by Settle, once a frame.

	static bool Cells( int where ) => where == Pack || where >= Crate;
	static int Columns( int where ) => where == Pack ? 8 : where >= Pockets ? 4 : where >= Pile ? 6 : where >= Trunk ? TrunkWide[(where - Trunk) >> 4] : where >= Crate ? 6 : where == Hands ? 4 : where == Muzzle ? 2 : 1;
	static int Rows( int where ) => where == Pack ? 6 : where >= Pockets ? 4 : where >= Pile ? 7 : where >= Trunk ? TrunkTall[(where - Trunk) >> 4] : where >= Crate ? 7 : where == Muzzle ? 1 : 2;

	/// <summary>One of a set of the backpack's sounds (SyntySounds: its first and how many), never quite the same twice.</summary>
	void Hear( int first, int count, float volume )
	{
		Heard++;
		Sound.Play2D( first + Heard % count, volume, 0.94f + 0.12f * fract( (float)Heard * 0.618f ) );
	}

	/// <summary>The cells an item takes across and down, lying as it does.</summary>
	int Across( int i ) => Turned[i] != 0 ? Tall[Kind[i] - 1] : Wide[Kind[i] - 1];
	int Down( int i ) => Turned[i] != 0 ? Wide[Kind[i] - 1] : Tall[Kind[i] - 1];

	/// <summary>The item on a cell of a container, or -1.</summary>
	int On( int where, int x, int y, int except )
	{
		for ( int i = 0; i < Items; i++ )
		{
			if ( i == except || Kind[i] == 0 || Where[i] != where ) continue;
			if ( x >= X[i] && x < X[i] + Across( i ) && y >= Y[i] && y < Y[i] + Down( i ) ) return i;
		}
		return -1;
	}

	bool Fits( int kind, int where, int x, int y, int except, bool turned )
	{
		if ( where == Hands ) return Class[kind] == 3 && On( Hands, 0, 0, except ) < 0;
		if ( where == Well )
		{
			int held = On( Hands, 0, 0, -1 );
			return held >= 0 && Takes[Kind[held] - 1] == kind && On( Well, 0, 0, except ) < 0;
		}
		if ( where == Muzzle )
		{
			int held = On( Hands, 0, 0, -1 );
			return held >= 0 && Kind[held] - 1 == Pistol && kind == Suppressor && On( Muzzle, 0, 0, except ) < 0;
		}
		int wide = turned ? Tall[kind] : Wide[kind], tall = turned ? Wide[kind] : Tall[kind];
		if ( x < 0 || y < 0 || x + wide > Columns( where ) || y + tall > Rows( where ) ) return false;
		for ( int i = 0; i < Items; i++ )
		{
			if ( i == except || Kind[i] == 0 || Where[i] != where ) continue;
			if ( x < X[i] + Across( i ) && X[i] < x + wide && y < Y[i] + Down( i ) && Y[i] < y + tall ) return false;
		}
		return true;
	}

	/// <summary>Puts an item in the first place of a container it fits, lying as it does or, with no room for that,
	/// a quarter round; false when there is none.</summary>
	bool Place( int item, int where )
	{
		int kind = Kind[item] - 1;
		bool cells = Cells( where );
		int ways = cells && Wide[kind] != Tall[kind] ? 2 : 1;
		for ( int way = 0; way < ways; way++ )
		{
			bool turned = cells && (Turned[item] != 0) != (way == 1);
			for ( int y = 0; y < Rows( where ); y++ )
				for ( int x = 0; x < Columns( where ); x++ )
				{
					if ( !cells && x + y > 0 ) return false;
					if ( Fits( kind, where, x, y, item, turned ) ) { Where[item] = where; X[item] = cells ? x : 0; Y[item] = cells ? y : 0; Turned[item] = turned ? 1 : 0; return true; }
				}
		}
		return false;
	}

	/// <summary>A craft's stowage as the container in reach when it is nearer than what was found so far; returns the
	/// nearest distance. The first time a craft is seen what it has aboard is asked for (Give).</summary>
	float Aboard( int craft, int id, Vector3 at, bool afoot, Vector3 feet, float best, int ridden )
	{
		int slot = craft * 16 + (id & 15);
		if ( Give < 0 && (Stocked[slot >> 5] & (1 << (slot & 31))) == 0 )
		{
			Stocked[slot >> 5] |= 1 << (slot & 31);
			Give = craft == 0 ? (id == 9 ? 5 : 6 + (id & 3)) : 9 + craft;
			GiveWhere = Trunk + slot;
		}
		if ( ridden != 0 ) { Shown = Trunk + slot; ShownLoot = 4 + craft; ShownAt = at; ShownReach = TrunkReach[craft]; return -1f; }
		if ( !afoot ) return best;
		float far = (at - feet).Length;
		if ( far >= TrunkReach[craft] || far >= best ) return best;
		Shown = Trunk + slot;
		ShownLoot = 4 + craft;
		ShownAt = at;
		ShownReach = TrunkReach[craft];
		return far;
	}

	/// <summary>The cell an item of a kind lands on when it is let go with the pointer at `at`: the pointer holds its middle.</summary>
	static int Snap( float at, int cells ) => (int)MathF.Floor( at / Cell - cells * 0.5f + 0.5f );

	/// <summary>What was let go on a container (DropItem, DropWhere, DropAt): onto a stack of its kind, into a magazine it
	/// fills, or on the cells under it. A weapon out of the hands has its magazine follow (Settle).</summary>
	void Drop()
	{
		int item = DropItem, where = DropWhere;
		var at = DropAt;
		if ( item < 0 || item >= Items || Kind[item] == 0 || Price[item] > 0 ) return;
		int kind = Kind[item] - 1;
		bool cells = Cells( where );
		if ( cells )
		{
			int under = On( where, (int)MathF.Floor( at.x / Cell ), (int)MathF.Floor( at.y / Cell ), item );
			if ( under >= 0 )
			{
				int other = Kind[under] - 1;
				if ( Price[under] > 0 )
				{
					// money on something for sale: as much of it as the money pays for and there is; the money is the shop's
					int pays = other == Dollars ? Chips : Dollars;
					int bought = kind == pays ? Math.Min( Count[item] / Price[under], Count[under] ) : 0;
					if ( bought <= 0 ) return;
					Count[under] -= bought;
					Count[item] -= bought * Price[under];
					for ( int i = 0; i < Items; i++ )
						if ( Kind[i] - 1 == pays && Where[i] == where && Price[i] > 0 ) Count[i] = Math.Min( Count[i] + bought * Price[under], Holds[pays] );
					if ( Count[item] <= 0 ) Kind[item] = 0;
					Act = ActBuy; ActItem = under; ActCount = bought; ActWhere = where;
					TradeSeq++; TradeGot = other; TradeCount = bought;
					Hear( SyntySounds.Slotcoin, SyntySounds.SlotcoinCount, 0.7f );
					return;
				}
				if ( Class[other] == 2 && Takes[other] == kind && Count[under] < Holds[other] )
				{
					Loading = under; LoadFrom = item; LoadAt = Clock + LoadSeconds;
					Hear( SyntySounds.Packput, SyntySounds.PackputCount, 0.5f );
					return;
				}
				if ( other == kind && Class[kind] != 2 && Holds[kind] > 1 )
				{
					int room = Holds[kind] - Count[under];
					int moved = room < Count[item] ? room : Count[item];
					Count[under] += moved;
					Count[item] -= moved;
					if ( Count[item] <= 0 ) Kind[item] = 0;
					Hear( SyntySounds.Packput, SyntySounds.PackputCount, 0.6f );
					return;
				}
			}
		}
		bool turned = cells && Wide[kind] != Tall[kind] && (Spun == item ? Spin : Turned[item] != 0);
		int x = cells ? Snap( at.x, turned ? Tall[kind] : Wide[kind] ) : 0;
		int y = cells ? Snap( at.y, turned ? Wide[kind] : Tall[kind] ) : 0;
		if ( !Fits( kind, where, x, y, item, turned ) ) return;
		bool leaving = Where[item] == Hands && where != Hands;
		if ( Loading == item || LoadFrom == item ) Loading = -1;
		Where[item] = where; X[item] = x; Y[item] = y; Turned[item] = turned ? 1 : 0;
		if ( leaving ) { Act = ActFollow; ActWhere = where; }
		if ( where == Well || where == Muzzle ) Hear( SyntySounds.Packmag, SyntySounds.PackmagCount, 0.8f );
		else Hear( SyntySounds.Packput, SyntySounds.PackputCount, 0.7f );
	}

	/// <summary>Where the dragged item would land on a container (AimItem, AimWant, AimPoint), for the outline under it.</summary>
	void Aim()
	{
		int item = AimItem, where = AimWant;
		var at = AimPoint;
		if ( item < 0 || item >= Items || Kind[item] == 0 ) return;
		int kind = Kind[item] - 1;
		bool turned = Wide[kind] != Tall[kind] && (Spun == item ? Spin : Turned[item] != 0);
		AimAt = where;
		AimX = Snap( at.x, turned ? Tall[kind] : Wide[kind] );
		AimY = Snap( at.y, turned ? Wide[kind] : Tall[kind] );
		int under = On( where, (int)MathF.Floor( at.x / Cell ), (int)MathF.Floor( at.y / Cell ), item );
		bool onto = under >= 0 && ((Class[Kind[under] - 1] == 2 && Takes[Kind[under] - 1] == kind) || (Kind[under] - 1 == kind && Holds[kind] > 1 && Class[kind] != 2 && Price[under] == 0)
			|| (Price[under] > 0 && kind == (Kind[under] - 1 == Dollars ? Chips : Dollars)));
		if ( onto ) { AimX = X[under]; AimY = Y[under]; }
		AimFits = onto || Fits( kind, where, AimX, AimY, item, turned );
	}

	/// <summary>The fullest magazine of the backpack that the weapon takes goes into its well, the fitted one into its place.</summary>
	void Reload()
	{
		int weapon = On( Hands, 0, 0, -1 );
		if ( weapon < 0 ) return;
		int kind = Takes[Kind[weapon] - 1];
		int best = -1;
		for ( int i = 0; i < Items; i++ )
			if ( Kind[i] - 1 == kind && Where[i] == Pack && (best < 0 || Count[i] > Count[best]) ) best = i;
		if ( best < 0 ) return;
		int old = On( Well, 0, 0, -1 );
		if ( old >= 0 ) { Where[old] = Pack; X[old] = X[best]; Y[old] = Y[best]; Turned[old] = Turned[best]; }
		Where[best] = Well; X[best] = 0; Y[best] = 0; Turned[best] = 0;
		if ( Loading == best || LoadFrom == best || Loading == old || LoadFrom == old ) Loading = -1;
	}

	void Look()
	{
		var walker = Scene.First<FlatWalker>();
		bool afoot = walker.IsValid() && walker.Mounted == 0;
		float best = 1e9f;
		Shown = 0;
		if ( !Seeded ) { Seeded = true; Give = 0; ChipDue += StartChips; }
		foreach ( var stash in Scene.All<SyntyStash>() )
		{
			int index = stash.Index & 7;
			if ( Give < 0 && (Filled & (1 << index)) == 0 ) { Filled |= 1 << index; Give = 1 + (stash.Loot & 3); GiveWhere = Crate + index; }
			if ( !afoot ) continue;
			float far = (stash.At - walker.Feet).Length;
			if ( far < stash.Reach && far < best ) { best = far; Shown = Crate + index; ShownLoot = stash.Loot & 3; ShownAt = stash.At; ShownReach = stash.Reach; }
		}
		var feet = walker.IsValid() ? walker.Feet : Vector3.Zero;
		foreach ( var car in Scene.All<SyntyVehicle>() ) best = Aboard( 0, car.Id, car.HullPos, afoot, feet, best, car.Mounted );
		foreach ( var bike in Scene.All<SyntyBike>() ) best = Aboard( 1, bike.Id, bike.HullPos, afoot, feet, best, bike.Mounted );
		foreach ( var tank in Scene.All<SyntyTank>() ) best = Aboard( 2, tank.Id, tank.HullPos, afoot, feet, best, tank.Mounted );
		foreach ( var boat in Scene.All<SyntyBoat>() ) best = Aboard( 3, boat.Id, boat.HullPos, afoot, feet, best, boat.Mounted );
		foreach ( var ski in Scene.All<SyntyJetSki>() ) best = Aboard( 4, ski.Id, ski.HullPos, afoot, feet, best, ski.Mounted );
		foreach ( var heli in Scene.All<SyntyHeli>() ) best = Aboard( 5, heli.Id, heli.HullPos, afoot, feet, best, heli.Mounted );
		foreach ( var plane in Scene.All<SyntyPlane>() ) best = Aboard( 6, plane.Id, plane.HullPos, afoot, feet, best, plane.Mounted );
		foreach ( var jet in Scene.All<SyntyJet>() ) best = Aboard( 7, jet.Id, jet.HullPos, afoot, feet, best, jet.Mounted );

		// the ground: a pile is where something was put down, kept while it holds something; with nothing else in
		// reach the column is the nearest pile, or a free one that becomes a pile at the walker's feet with the first item
		int held = 0;
		for ( int i = 0; i < Items; i++ )
			if ( Kind[i] != 0 && Where[i] >= Pile && Where[i] < Shop ) held |= 1 << (Where[i] - Pile);
		int free = -1;
		for ( int p = Piles - 1; p >= 0; p-- )
		{
			bool holds = (held & (1 << p)) != 0;
			if ( holds && PileOn[p] == 0 ) PileAt[p] = feet;
			PileOn[p] = holds ? 1 : 0;
			if ( !holds ) { free = p; continue; }
			float far = (PileAt[p] - feet).Length;
			if ( afoot && far < 2.2f && far < best ) { best = far; Shown = Pile + p; ShownLoot = 12; }
		}
		// somebody's pockets: close behind them where they sit or stand, or by them once they are dead
		HasKey = false;
		for ( int i = 0; i < Items; i++ ) if ( Kind[i] - 1 == Key && Where[i] == Pack ) HasKey = true;
		var minds = Scene.First<RagdollBrain>();
		foreach ( var figure in Scene.All<RagdollFigure>() )
		{
			int who = figure.Person;
			if ( !afoot || who < 0 || who >= 64 || figure.Body < 0 ) continue;
			var at = figure.AnchorPos + new Vector3( 0f, 0.5f, 0f );
			bool reached = false;
			if ( figure.Ragdoll >= 0 )
			{
				at = RagdollPose.PartPosition( figure.Ragdoll, 0 );
				// dead, or down on the floor
				reached = (minds.IsValid() && (int)minds.HealthState[figure.Ragdoll].z == RagdollBrain.HpDeadState) || at.y - feet.y < 0.55f;
			}
			else if ( figure.Falls < 0 )
			{
				var faces = RagdollMath.QRot( figure.AnchorRot, new Vector3( 0f, 0f, 1f ) );
				var from = new Vector3( feet.x - at.x, 0f, feet.z - at.z );
				reached = dot( new Vector3( faces.x, 0f, faces.z ), from ) < 0.25f * length( from );
			}
			float far = length( new Vector3( feet.x - at.x, 0f, feet.z - at.z ) );
			float within = figure.Ragdoll >= 0 ? PocketReach + 1.2f : PocketReach;
			if ( !reached || far > within || far >= best || abs( feet.y - at.y ) > 1.6f ) continue;
			best = far; Shown = Pockets + who; ShownLoot = 14; ShownAt = at; ShownReach = within;
			bool given = ((who < 32 ? Picked0 : Picked1) & (1u << (who & 31))) != 0u;
			if ( Give < 0 && !given )
			{
				if ( who < 32 ) Picked0 |= 1u << who; else Picked1 |= 1u << (who - 32);
				Give = who == KeyHolder ? 19 : 20 + who % 4; GiveWhere = Pockets + who;
			}
		}
		if ( Shown == 0 && afoot && free >= 0 ) { Shown = Pile + free; ShownLoot = 12; }

		// somebody at their post in front of the walker has a shop
		var host = Scene.First<SyntyHost>();
		Counter = false;
		if ( host.IsValid() && afoot )
		{
			var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
			var to = host.Spot - eye;
			var ahead = PlanetSpace.DirectionToLocal( eye, Isl.DirFromSbox( Camera.Main.WorldRotation.Forward ) ).Normal;
			Counter = to.Length < 3.6f && dot( ahead, to.Normal ) > 0.6f && host.Down == 0;
			if ( to.Length > 4.5f ) Trading = false;
		}
		else Trading = false;
		if ( !Open ) Trading = false;
		if ( host.IsValid() && host.Egg != 0 && !Treated && Give < 0 ) { Treated = true; Give = 18; GiveWhere = Pack; }
		if ( Trading )
		{
			Shown = Shop; ShownLoot = 13;
			if ( Give < 0 && !ShopFilled ) { ShopFilled = true; Give = 17; GiveWhere = Shop; }
		}
	}

	void Arm()
	{
		int weapon = On( Hands, 0, 0, -1 );
		int well = On( Well, 0, 0, -1 );
		var gun = Scene.First<SyntyGun>();
		if ( gun.IsValid() )
		{
			int shots = gun.ShotSeq - Spent;
			Spent = gun.ShotSeq;
			if ( well >= 0 && shots > 0 ) Count[well] = Math.Max( Count[well] - shots, 0 );
			if ( gun.ReloadSeq != Reloaded ) { Reloaded = gun.ReloadSeq; Reload(); well = On( Well, 0, 0, -1 ); }
		}
		Held = weapon >= 0 ? Kind[weapon] - 1 : -1;
		Fitted = well >= 0;
		Silenced = weapon >= 0 && Kind[weapon] - 1 == Pistol && On( Muzzle, 0, 0, -1 ) >= 0;
		Rounds = well >= 0 ? Count[well] : 0;
		Spare = -1;
		Reserve = 0;
		if ( weapon < 0 ) return;
		int magazine = Takes[Held];
		for ( int i = 0; i < Items; i++ )
		{
			if ( Kind[i] - 1 != magazine || Where[i] != Pack ) continue;
			Spare = Math.Max( Spare, Count[i] );
			Reserve += Count[i];
		}
	}

	/// <summary>A syringe, a soda or a can is used up on the walker (SyntyVitals).</summary>
	void Use( int item )
	{
		var vitals = Scene.First<SyntyVitals>();
		if ( !vitals.IsValid() || Kind[item] == 0 ) return;
		int kind = Kind[item] - 1;
		if ( kind == 7 ) vitals.Heal( 45f );
		else if ( kind == 8 ) vitals.Drink( 45f );
		else if ( kind == 9 ) vitals.Eat( 40f );
		else return;
		Hear( SyntySounds.Packuse, SyntySounds.PackuseCount, 0.7f );
		Count[item]--;
		if ( Count[item] <= 0 ) { Kind[item] = 0; Menu = -1; }
	}

	/// <summary>The pliers on the craft whose stowage is shown: a third of its health back.</summary>
	void Mend()
	{
		if ( Shown < Trunk || Shown >= Pile ) return;
		int slot = Shown - Trunk, id = slot & 15, craft = slot >> 4;
		if ( craft == 0 ) foreach ( var car in Scene.All<SyntyVehicle>() ) { if ( (car.Id & 15) == id ) car.Repair( car.MaxHealth * 0.34f ); }
		if ( craft == 1 ) foreach ( var bike in Scene.All<SyntyBike>() ) { if ( (bike.Id & 15) == id ) bike.Repair( bike.MaxHealth * 0.34f ); }
		if ( craft == 2 ) foreach ( var tank in Scene.All<SyntyTank>() ) { if ( (tank.Id & 15) == id ) tank.Repair( tank.MaxHealth * 0.34f ); }
		if ( craft == 3 ) foreach ( var boat in Scene.All<SyntyBoat>() ) { if ( (boat.Id & 15) == id ) boat.Repair( boat.MaxHealth * 0.34f ); }
		if ( craft == 4 ) foreach ( var ski in Scene.All<SyntyJetSki>() ) { if ( (ski.Id & 15) == id ) ski.Repair( ski.MaxHealth * 0.34f ); }
		if ( craft == 5 ) foreach ( var heli in Scene.All<SyntyHeli>() ) { if ( (heli.Id & 15) == id ) heli.Repair( heli.MaxHealth * 0.34f ); }
		if ( craft == 6 ) foreach ( var plane in Scene.All<SyntyPlane>() ) { if ( (plane.Id & 15) == id ) plane.Repair( plane.MaxHealth * 0.34f ); }
		if ( craft == 7 ) foreach ( var jet in Scene.All<SyntyJet>() ) { if ( (jet.Id & 15) == id ) jet.Repair( jet.MaxHealth * 0.34f ); }
	}

	/// <summary>How whole the craft whose stowage is shown is, 0..1 (1 with none shown).</summary>
	float Shape()
	{
		if ( Shown < Trunk || Shown >= Pile ) return 1f;
		int slot = Shown - Trunk, id = slot & 15, craft = slot >> 4;
		float shape = 1f;
		if ( craft == 0 ) foreach ( var car in Scene.All<SyntyVehicle>() ) { if ( (car.Id & 15) == id ) shape = car.Dead != 0 ? 0f : 1f - car.Damage / car.MaxHealth; }
		if ( craft == 1 ) foreach ( var bike in Scene.All<SyntyBike>() ) { if ( (bike.Id & 15) == id ) shape = bike.Dead != 0 ? 0f : 1f - bike.Damage / bike.MaxHealth; }
		if ( craft == 2 ) foreach ( var tank in Scene.All<SyntyTank>() ) { if ( (tank.Id & 15) == id ) shape = tank.Dead != 0 ? 0f : 1f - tank.Damage / tank.MaxHealth; }
		if ( craft == 3 ) foreach ( var boat in Scene.All<SyntyBoat>() ) { if ( (boat.Id & 15) == id ) shape = boat.Dead != 0 ? 0f : 1f - boat.Damage / boat.MaxHealth; }
		if ( craft == 4 ) foreach ( var ski in Scene.All<SyntyJetSki>() ) { if ( (ski.Id & 15) == id ) shape = ski.Dead != 0 ? 0f : 1f - ski.Damage / ski.MaxHealth; }
		if ( craft == 5 ) foreach ( var heli in Scene.All<SyntyHeli>() ) { if ( (heli.Id & 15) == id ) shape = heli.Dead != 0 ? 0f : 1f - heli.Damage / heli.MaxHealth; }
		if ( craft == 6 ) foreach ( var plane in Scene.All<SyntyPlane>() ) { if ( (plane.Id & 15) == id ) shape = plane.Dead != 0 ? 0f : 1f - plane.Damage / plane.MaxHealth; }
		if ( craft == 7 ) foreach ( var jet in Scene.All<SyntyJet>() ) { if ( (jet.Id & 15) == id ) shape = jet.Dead != 0 ? 0f : 1f - jet.Damage / jet.MaxHealth; }
		return Math.Clamp( shape, 0f, 1f );
	}

	float Carried()
	{
		float grams = 0f;
		for ( int i = 0; i < Items; i++ )
		{
			if ( Kind[i] == 0 || Where[i] >= Crate ) continue;
			int k = Kind[i] - 1;
			grams += Class[k] == 2 ? Grams[k] + Count[i] * Grams[Takes[k]] : Grams[k] * (Class[k] == 1 || Holds[k] > 1 ? Count[i] : 1);
		}
		return grams / 1000f;
	}

	void Step()
	{
		Clock += Time.Delta;
		Look();
		Arm();
		Weight = Carried();
		Purse = ChipDue; Wallet = CashDue;
		for ( int i = 0; i < Items; i++ )
		{
			if ( Kind[i] == 0 || Where[i] != Pack || Price[i] != 0 ) continue;
			if ( Kind[i] - 1 == Chips ) Purse += Count[i];
			if ( Kind[i] - 1 == Dollars ) Wallet += Count[i];
		}
		bool was = Open;
		if ( Input.Pressed( "Score" ) ) { Open = !Open; Menu = -1; Tip = -1; }
		if ( !Open && Counter && sgKeyPressed( Keys.E ) > 0.5f ) { Open = true; Trading = true; Menu = -1; Tip = -1; }
		if ( Open && sgKeyPressed( 27 ) > 0.5f ) Open = false;
		if ( Open != was ) Sound.Play2D( SyntySounds.Packopen, Open ? 0.6f : 0.4f, Open ? 1f : 0.85f );
		if ( !Open ) { Loading = -1; return; }
		if ( Loading < 0 ) return;
		bool gone = Kind[Loading] == 0 || LoadFrom < 0 || Kind[LoadFrom] == 0 || Count[LoadFrom] <= 0 || Count[Loading] >= Holds[Kind[Loading] - 1];
		if ( gone ) { Loading = -1; return; }
		if ( Clock < LoadAt ) return;
		Count[Loading]++;
		Count[LoadFrom]--;
		Hear( SyntySounds.Packround, SyntySounds.PackroundCount, 0.7f );
		if ( Count[LoadFrom] <= 0 ) Kind[LoadFrom] = 0;
		LoadAt = Clock + LoadSeconds;
	}

	/// <summary>Does what the frame noted: what was let go, where the dragged item aims, the menu's choice, and one
	/// table of loot (Give). Everything that makes an item or looks for a place for one goes through the loop at the
	/// end, so Place is compiled once.</summary>
	void Settle()
	{
		if ( DropWhere != 0 ) Drop();
		DropWhere = 0;
		if ( AimWant != 0 ) Aim(); else AimAt = 0;
		AimWant = 0;

		// chips and dollars a table or a machine took, out of the backpack's stacks; what it paid, onto a stack with room
		for ( int i = 0; i < Items; i++ )
		{
			if ( Kind[i] == 0 || Where[i] != Pack || Price[i] != 0 || (Kind[i] - 1 != Chips && Kind[i] - 1 != Dollars) ) continue;
			bool chips = Kind[i] - 1 == Chips;
			int due = chips ? ChipDue : CashDue;
			int shift = due < 0 ? -Math.Min( Count[i], -due ) : Math.Min( Holds[Kind[i] - 1] - Count[i], due );
			Count[i] += shift;
			if ( chips ) ChipDue -= shift; else CashDue -= shift;
			if ( Count[i] <= 0 ) Kind[i] = 0;
		}
		if ( ChipDue < 0 ) ChipDue = 0;
		if ( CashDue < 0 ) CashDue = 0;

		int give = Give;
		Give = -1;
		int act = give >= 0 ? 0 : Act;
		if ( give < 0 ) Act = 0;
		int askItem = -1, askKind = -1, askCount = 0, askWhere = 0, askElse = 0;
		if ( act != 0 && act != ActFollow && act != ActMend && (ActItem < 0 || ActItem >= Items || Kind[ActItem] == 0) ) act = 0;
		if ( act == ActUnload || act == ActSplit || act == ActSend ) Hear( SyntySounds.Packtake, SyntySounds.PacktakeCount, 0.6f );
		if ( act == ActUse ) Use( ActItem );
		else if ( act == ActMend ) Mend();
		else if ( act == ActUnload )
		{
			askKind = Takes[Kind[ActItem] - 1];
			askCount = Count[ActItem];
			askWhere = Where[ActItem] >= Crate ? Where[ActItem] : Pack;
			if ( askCount <= 0 ) askKind = -1;
		}
		else if ( act == ActSplit )
		{
			askKind = Kind[ActItem] - 1;
			askCount = Count[ActItem] / 2;
			askWhere = Where[ActItem];
			if ( askCount <= 0 ) askKind = -1;
		}
		else if ( act == ActBuy ) { askKind = Kind[ActItem] - 1; askCount = ActCount; askWhere = ActWhere; askElse = Pack; }
		else if ( act == ActSend ) { askItem = ActItem; askWhere = ActWhere; }
		else if ( act == ActFollow ) { askItem = On( Well, 0, 0, -1 ); askWhere = ActWhere; askElse = Pack; }
		// (chips paid with no stack to go onto: a new one, when nothing else is being made; it waits for room)
		bool paid = give < 0 && act == 0 && (ChipDue > 0 || CashDue > 0);
		if ( paid ) { askKind = ChipDue > 0 ? Chips : Dollars; askCount = Math.Min( ChipDue > 0 ? ChipDue : CashDue, Holds[askKind] ); askWhere = Pack; }

		bool held = act == ActSend && Where[ActItem] == Hands;
		int jobs = give >= 0 ? LootFrom[give + 1] - LootFrom[give] : askItem >= 0 || askKind >= 0 ? 3 : 0;
		bool moved = false;
		for ( int j = 0; j < jobs; j++ )
		{
			int item = askItem, kind = askKind, count = askCount, where = askWhere, other = askElse;
			if ( give >= 0 )
			{
				int k = LootFrom[give] + j;
				item = -1; kind = LootKind[k]; count = LootCount[k]; other = 0;
				where = give != 0 ? GiveWhere : j == 0 ? Hands : j == 1 ? Well : Pack;
			}
			else if ( j == 1 )
			{
				// a weapon that left the hands: its magazine goes where it went, or into the backpack
				if ( !held || !moved ) break;
				item = On( Well, 0, 0, -1 ); kind = -1; other = Pack;
				if ( item < 0 ) continue;
			}
			else if ( j == 2 )
			{
				// and what was on its muzzle
				if ( !held || !moved ) break;
				item = On( Muzzle, 0, 0, -1 ); kind = -1; other = Pack;
				if ( item < 0 ) break;
			}
			bool made = item < 0;
			if ( made )
			{
				if ( kind < 0 ) break;
				for ( int i = 0; i < Items; i++ ) { if ( Kind[i] == 0 ) { item = i; break; } }
				if ( item < 0 ) break;
				Kind[item] = kind + 1; Count[item] = count; Where[item] = 0; Turned[item] = 0; Price[item] = give == 17 ? 1 : 0;
			}
			bool placed = false;
			for ( int t = 0; t < 2; t++ )
			{
				int to = t == 0 ? where : other;
				if ( !placed && to != 0 ) placed = Place( item, to );
			}
			if ( !placed && made ) Kind[item] = 0;
			if ( j == 0 ) moved = placed;
			if ( placed && j == 0 && act == ActUnload ) Count[ActItem] = 0;
			if ( placed && j == 0 && act == ActSplit ) Count[ActItem] -= askCount;
			if ( placed && j == 0 && paid ) { if ( askKind == Chips ) ChipDue -= askCount; else CashDue -= askCount; }
		}
	}

	// ---------------------------------------------------------------- the screen

	Element Picture( int kind, bool turned ) =>
		<img class="picture" src={Icons}
			uv={new Vector4( AtlasX[kind] / 8f, AtlasY[kind] / 6f, (AtlasX[kind] + Wide[kind]) / 8f * (turned ? -1f : 1f), (AtlasY[kind] + Tall[kind]) / 6f )} />;

	static Element Vital( string name, float value ) =>
		<div class="vital">
			<span class="vital-name">{name}</span>
			<div class="vital-bar"><div class={value < 25f ? "vital-fill vital-low" : "vital-fill"} style={{ Width = Length.Percent( MathF.Round( value ) ) }} /></div>
		</div>;

	Element Item( int i )
	{
		int kind = Kind[i] - 1;
		bool magazine = Class[kind] == 2;
		bool grid = Cells( Where[i] );
		return
			<div class="item" class:loading={Loading == i || LoadFrom == i} class:stock={Price[i] > 0} draggable={i}
				style={{ Left = grid ? X[i] * Cell : 0, Top = grid ? Y[i] * Cell : 0, Width = Across( i ) * Cell, Height = Down( i ) * Cell }}
				onMouseEnter={() => Tip = i} onMouseLeave={() => { if ( Tip == i ) Tip = -1; }}
				onContextMenu={at => { if ( Price[i] == 0 ) { Menu = i; MenuAt = Gsx.Pointer; CloseMenu = false; } }}>
				<Picture kind={kind} turned={Turned[i] != 0} />
				{Price[i] > 0 &&
					<span class="price">{kind == Dollars ? <>{Price[i]} chip</> : <>{Price[i]} dollar</>}</span>}
				{magazine &&
					<div class="rounds"><div class="rounds-fill" style={{ Width = Length.Percent( Count[i] * 100f / Holds[kind] ) }} /></div>}
				{(magazine || Holds[kind] > 1) &&
					<span class="count">{magazine ? <>{Count[i]}/{Holds[kind]}</> : <>{Count[i]}</>}</span>}
			</div>;
	}

	/// <summary>A container on the screen: a grid of cells, or one of the two slots of the loadout.</summary>
	Element Box( int where )
	{
		bool cells = Cells( where );
		return
			<div class={cells ? "grid" : "slot"} style={{ Width = Columns( where ) * Cell, Height = Rows( where ) * Cell }}
				onDrop={( item, at ) => { DropItem = item; DropWhere = where; DropAt = at; }}
				onDragOver={( item, at ) => { if ( cells ) { AimItem = item; AimWant = where; AimPoint = at; } }}>
				{cells && AimAt == where && Gsx.Dragging && Kind[Gsx.DragPayload] != 0 &&
					<div class={AimFits ? "aim" : "aim aim-no"} style={{ Left = AimX * Cell, Top = AimY * Cell,
						Width = (Spin ? Tall[Kind[Gsx.DragPayload] - 1] : Wide[Kind[Gsx.DragPayload] - 1]) * Cell, Height = (Spin ? Wide[Kind[Gsx.DragPayload] - 1] : Tall[Kind[Gsx.DragPayload] - 1]) * Cell }} />}
				{for ( int i = 0; i < Items; i++ )
					{ if ( Kind[i] != 0 && Where[i] == where ) <Item key={i} i={i} /> }}
				{!cells && On( where, 0, 0, -1 ) < 0 &&
					<span class="slot-label">{where == Hands ? <>Weapon</> : where == Muzzle ? <>Muzzle</> : <>Mag</>}</span>}
			</div>;
	}

	Element Render()
	{
		int dragged = Gsx.Dragging ? Gsx.DragPayload : -1;
		if ( Gsx.Dragging && !Dragged )
		{
			Hear( SyntySounds.Packtake, SyntySounds.PacktakeCount, 0.7f );
			Spun = dragged; Spin = Kind[dragged] != 0 && Turned[dragged] != 0;
		}
		Dragged = Gsx.Dragging;
		if ( dragged >= 0 && Kind[dragged] != 0 && Wide[Kind[dragged] - 1] != Tall[Kind[dragged] - 1] && sgKeyPressed( Keys.R ) > 0.5f )
		{
			Spin = !Spin;
			Hear( SyntySounds.Packput, SyntySounds.PackputCount, 0.45f );
		}
		int weapon = On( Hands, 0, 0, -1 );
		int fitted = On( Well, 0, 0, -1 );
		float shape = Shape();
		var vitals = Scene.First<SyntyVitals>();

		Element hands = default, well = default, pack = default, near = default;
		var muzzle = <Box key={9} where={Muzzle} />;
		for ( int c = 0; c < 4; c++ )
		{
			int where = c == 0 ? Hands : c == 1 ? Well : c == 2 ? Pack : Shown;
			if ( where == 0 ) continue;
			var box = <Box key={c} where={where} />;
			if ( c == 0 ) hands = box;
			else if ( c == 1 ) well = box;
			else if ( c == 2 ) pack = box;
			else near = box;
		}

		var screen =
			<div class="inventory" modal onClick={() => CloseMenu = true}>
				<div class="column">
					<h2>Loadout</h2>
					<div class="panel">
						<span class="label">In hands</span>
						<div class="loadout">
							{hands}
							{well}
						</div>
						<div class="loadout">
							{muzzle}
						</div>
						<span class="ready">
							{weapon < 0 ? <>No weapon</> : fitted < 0 ? <>{Names[Kind[weapon] - 1]} • no magazine</>
								: <>{Names[Kind[weapon] - 1]} • {Count[fitted]} rounds</>}
						</span>
					</div>
					<div class="panel">
						<span class="label">Carried</span>
						<span class={Weight > LightLoad ? "weight heavy" : "weight"}>{Weight:F1} kg</span>
						{Weight > LightLoad && <span class="label">{Weight >= FullLoad ? <>Overloaded</> : <>Heavy</>}</span>}
					</div>
					{vitals.IsValid() &&
						<div class="panel">
							<span class="label">Condition</span>
							{for ( int v = 0; v < 4; v++ )
								<Vital key={v} name={Vitals[v]} value={v == 0 ? vitals.Health : v == 1 ? vitals.Stamina : v == 2 ? vitals.Water : vitals.Food} />}
						</div>}
				</div>
				<div class="column">
					<h2>Backpack</h2>
					{pack}
				</div>
				<div class="column">
					<h2>{Shown >= Pockets && Shown - Pockets < SyntyPeople.Count ? <>{SyntyPeople.Name[Shown - Pockets]}</> : Shown != 0 ? <>{Stashes[ShownLoot]}</> : <>Nearby</>}</h2>
					{Shown >= Trunk && Shown < Pile &&
						<span class="label">{shape <= 0f ? <>Wrecked</> : <>Condition {shape * 100f:F0}%</>}</span>}
					{Shown != 0 ? near
						: <div class="nothing" style={{ Width = 6 * Cell, Height = 7 * Cell }}>
							<p class="nothing-text">No room on the ground here: eight piles are lying about already.</p>
						</div>}
				</div>

				{Tip >= 0 && Kind[Tip] != 0 && dragged < 0 && Menu < 0 &&
					<div class="tip" style={{ Left = Gsx.Pointer.x + 18f, Top = Gsx.Pointer.y + 22f }}>
						<span class="tip-name">{Names[Kind[Tip] - 1]}</span>
						<span class="tip-line">
							{Price[Tip] > 0 ? <>For sale: {Count[Tip]} left, {Price[Tip]} {Kind[Tip] - 1 == Dollars ? <>chip</> : <>dollar</>} each</>
								: Class[Kind[Tip] - 1] == 2 ? <>{Count[Tip]} of {Holds[Kind[Tip] - 1]} {Names[Takes[Kind[Tip] - 1]]}</>
								: Class[Kind[Tip] - 1] == 3 ? <>Takes a {Names[Takes[Kind[Tip] - 1]]}</>
								: Holds[Kind[Tip] - 1] > 1 ? <>{Count[Tip]} of {Holds[Kind[Tip] - 1]}</> : <>{Grams[Kind[Tip] - 1] / 1000f:F2} kg</>}
						</span>
					</div>}

				{Menu >= 0 && Kind[Menu] != 0 &&
					<div class="menu" style={{ Left = MenuAt.x, Top = MenuAt.y }}>
						<span class="menu-title">{Names[Kind[Menu] - 1]}</span>
						{Kind[Menu] - 1 >= 7 && Kind[Menu] - 1 <= 9 && <button class="choice" onClick={() => { Act = ActUse; ActItem = Menu; }}>{Kind[Menu] - 1 == 7 ? <>Inject</> : Kind[Menu] - 1 == 8 ? <>Drink</> : <>Eat</>}</button>}
						{Class[Kind[Menu] - 1] == 2 && Count[Menu] > 0 && <button class="choice" onClick={() => { Act = ActUnload; ActItem = Menu; }}>Unload rounds</button>}
						{Class[Kind[Menu] - 1] != 2 && Holds[Kind[Menu] - 1] > 1 && Count[Menu] > 1 && <button class="choice" onClick={() => { Act = ActSplit; ActItem = Menu; }}>Split in two</button>}
						{Kind[Menu] - 1 == 11 && Shown >= Trunk && Shown < Pile && shape > 0f && shape < 1f && <button class="choice" onClick={() => { Act = ActMend; ActItem = Menu; }}>Repair the vehicle</button>}
						{Where[Menu] < Crate && Shown != 0 && <button class="choice" onClick={() => { Act = ActSend; ActItem = Menu; ActWhere = Shown; }}>{Shown >= Pile && Shown < Shop ? <>Put down</> : <>Stow</>}</button>}
						{Where[Menu] >= Crate && <button class="choice" onClick={() => { Act = ActSend; ActItem = Menu; ActWhere = Pack; }}>Take</button>}
						{Kind[Menu] - 1 == Suppressor && Where[Menu] != Muzzle && Held == Pistol && On( Muzzle, 0, 0, -1 ) < 0 && <button class="choice" onClick={() => { Act = ActSend; ActItem = Menu; ActWhere = Muzzle; }}>Fit to the pistol</button>}
						{(Where[Menu] == Hands || Where[Menu] == Well || Where[Menu] == Muzzle) && <button class="choice" onClick={() => { Act = ActSend; ActItem = Menu; ActWhere = Pack; }}>Put away</button>}
					</div>}

				{dragged >= 0 && Kind[dragged] != 0 &&
					<div class="ghost" style={{ Left = Gsx.Pointer.x - (Spin ? Tall[Kind[dragged] - 1] : Wide[Kind[dragged] - 1]) * Cell * 0.5f, Top = Gsx.Pointer.y - (Spin ? Wide[Kind[dragged] - 1] : Tall[Kind[dragged] - 1]) * Cell * 0.5f,
						Width = (Spin ? Tall[Kind[dragged] - 1] : Wide[Kind[dragged] - 1]) * Cell, Height = (Spin ? Wide[Kind[dragged] - 1] : Tall[Kind[dragged] - 1]) * Cell }}>
						<Picture kind={Kind[dragged] - 1} turned={Spin} />
					</div>}
			</div>;
		if ( CloseMenu ) { Menu = -1; CloseMenu = false; }
		return screen;
	}

	protected override void OnUpdate()
	{
		Step();
		if ( Open )
		{
			Ui.Begin();
			if ( Gsx.Begin() ) Gsx.Mount( Render() );
			Ui.End();
		}
		Settle();
	}
}
