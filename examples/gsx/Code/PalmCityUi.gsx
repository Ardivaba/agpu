/// <summary>
/// A game menu in GSX: components, hooks, a stylesheet (palm.css) and flexbox, all built, laid out and painted on the
/// GPU every frame. The page and the settings are fields of the component; what only the menu cares about (the
/// selected car, the open dialog) is hook state.
/// </summary>
[Title( "Palm City UI" ), Category( "GSX" ), Icon( "dashboard" )]
public sealed class PalmCityUi : GpuComponent
{
	/// <summary>Shown by the fuel gauge, 0..100.</summary>
	[Property, Range( 0, 100 )] public float Fuel { get; set; } = 62;

	[Local] public int Page;

	[Local] public int Event;
	[Local] public int Typed;
	[Local] public bool Redeemed;
	[Local] public float Volume = 0.7f;
	[Local] public float Sensitivity = 1.5f;
	[Local] public bool Music = true;
	[Local] public bool Subtitles;
	[Local] public int Cash = 12500;
	[Local] public float Clock;

	static readonly string[] Pages = { "Garage", "City", "Settings" };
	static readonly string[] Cars = { "Sunset GT", "Marina Cruiser", "Dune Buggy", "Night Rider", "Coast Runner", "Palm Hauler" };
	static readonly int[] Prices = { 4200, 2600, 1800, 6400, 3100, 2200 };
	static readonly string[] Districts = { "Marina", "Boardwalk", "Old Town", "The Heights" };

	/// <summary>A number with its label and a bar under it.</summary>
	static Element Stat( string label, string value, float fill ) =>
		<div class="stat">
			<span class="stat-label">{label}</span>
			<span class="stat-value">{value}</span>
			<div class="bar">
				<div class="bar-fill" style={{ Width = Length.Percent( fill * 100f ) }} />
			</div>
		</div>;

	/// <summary>A titled panel around its children.</summary>
	static Element Card( string title, Element children = default ) =>
		<section class="card">
			<h3>{title}</h3>
			{children}
		</section>;

	/// <summary>A car of the garage: the tile remembers on its own that it was bought.</summary>
	Element Car( int index, bool selected, IntState select )
	{
		var owned = UseState( index == 0 );
		var tile =
			<div class="car" class:selected={selected} onClick={() => select.Set( index )}>
				<div class="car-photo" style={{ Background = index % 2 == 0 ? "#1f5f6b" : "#7a3b34" }}>
					<span class="car-number">{index + 1:D2}</span>
				</div>
				<span class="car-name">{Cars[index]}</span>
				{owned
					? <span class="owned">OWNED</span>
					: <button class="buy" disabled={Cash < Prices[index]} onClick={() => { Cash -= Prices[index]; owned.Set( true ); }}>
						$ {Prices[index]:N0}
					</button>}
			</div>;
		return tile;
	}

	Element Garage()
	{
		var selected = UseState( 0 );
		return
			<div class="page">
				<Card title="Your garage">
					<div class="grid">
						{for ( int i = 0; i < Cars.Length; i++ ) <Car key={i} index={i} selected={selected == i} select={selected} />}
					</div>
				</Card>
				<div class="side">
					<Card title={Cars[selected]}>
						<Stat label="Top speed" value={$"{180 + selected * 14} km/h"} fill={0.55f + selected * 0.07f} />
						<Stat label="Fuel" value={$"{Fuel:F0} %"} fill={Fuel / 100f} />
						<Stat label="Grip" value={$"{92 - selected * 6}"} fill={0.92f - selected * 0.06f} />
					</Card>
				</div>
			</div>;
	}

	Element City()
	{
		var (district, setDistrict) = UseState( 0 );
		var pulse = 0.5f + 0.5f * MathF.Sin( Clock * 3f );
		return
			<div class="page">
				<Card title="Districts">
					{for ( int i = 0; i < Districts.Length; i++ )
						<div key={i} class={district == i ? "row row-on" : "row"} onClick={() => setDistrict( i )}>
							<div class="dot" style={{ Opacity = district == i ? 0.4f + 0.6f * pulse : 0.25f }} />
							<span>{Districts[i]}</span>
							<span class="muted">{(i + 1) * 3} races</span>
						</div>}
				</Card>
				<div class="side">
					<Card title={Districts[district]}>
						<p class="muted">
							Palm City never sleeps. Pick a district, take a car out of the garage and
							find the fastest line through {Districts[district]} before the sun comes up.
						</p>
						<button class="primary" onClick={() => Page = 0}>Choose a car</button>
					</Card>
					<Card title="Tonight">
						<div class="events">
							{for ( int i = 0; i < 14; i++ )
								<div key={i} class={Event == i ? "event event-on" : "event"} onClick={() => Event = i}>
									<span>Night sprint {i + 1}</span>
									<span class="muted">{(i * 7 + 3) % 9 + 2} km</span>
								</div>}
						</div>
					</Card>
				</div>
			</div>;
	}

	Element Settings() =>
		<div class="page">
			<Card title="Sound">
				<label class="field">
					<span>Volume</span>
					<input type="range" min={0} max={1} step={0.05f} value={Volume} onChange={v => Volume = v} style={{ FlexGrow = 1 }} />
					<span class="muted">{Volume:P0}</span>
				</label>
				<label class="field">
					<span>Music</span>
					<input type="checkbox" checked={Music} onChange={on => Music = on} />
				</label>
			</Card>
			<Card title="Game">
				<label class="field">
					<span>Mouse sensitivity</span>
					<input type="range" min={0.2f} max={4} value={Sensitivity} onChange={v => Sensitivity = v} style={{ FlexGrow = 1 }} />
					<span class="muted">{Sensitivity:F1}</span>
				</label>
				<label class="field">
					<span>Subtitles</span>
					<input type="checkbox" checked={Subtitles} onChange={on => Subtitles = on} />
				</label>
				<label class="field">
					<span>Promo code</span>
					<input type="text" placeholder="Type MIAMI for $500" style={{ FlexGrow = 1 }}
						onChange={code => { Typed = code.Length; if ( !Redeemed && code.ToUpper() == "MIAMI" ) { Redeemed = true; Cash += 500; } }} />
					<span class="muted">{Redeemed ? <>Redeemed</> : <>{Typed} / 5</>}</span>
				</label>
			</Card>
		</div>;

	Element Render()
	{
		Clock += Time.Delta;
		var (quitting, setQuitting) = UseState( false );
		var veil = UseAnimation( quitting ? 1f : 0f, 12f );
		return
			<div class="screen" modal>
				<header>
					<h1>PALM CITY</h1>
					<nav>
						{for ( int i = 0; i < Pages.Length; i++ )
							<button key={i} class={Page == i ? "tab tab-on" : "tab"} onClick={() => Page = i}>{Pages[i]}</button>}
					</nav>
					<span class="cash">$ {Cash:N0}</span>
					<button class="ghost" onClick={() => setQuitting( true )}>Quit</button>
				</header>

				{Page == 0 && <Garage />}
				{Page == 1 && <City />}
				{Page == 2 && <Settings />}

				<footer>
					<span class="muted">GSX: GPU# with JSX. Components, hooks, layout and paint run on the GPU.</span>
				</footer>

				{veil > 0.01f &&
					<div class="veil" style={{ Opacity = veil }}>
						<div class="dialog" style={{ Scale = 0.9f + 0.1f * veil }}>
							<h2>Leave Palm City?</h2>
							<p class="muted">Your garage is saved.</p>
							<div class="buttons">
								<button class="ghost" onClick={() => setQuitting( false )}>Stay</button>
								<button class="primary" onClick={() => { setQuitting( false ); Page = 0; }}>Leave</button>
							</div>
						</div>
					</div>}
			</div>;
	}
}
