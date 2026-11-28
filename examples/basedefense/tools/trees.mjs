// node examples/basedefense/tools/trees.mjs
// The research screen and the prestige screen are one screen over two tables: Code/TechTree.gsx (Tech, bought with
// scrap, T) and Code/RankTree.gsx (Perk, bought with prestige points, O) are both written from tools/tree-template.txt,
// each with its own table block. One component holding both is too large a program for the driver to build.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), code = path.join(here, '..', 'Code');
const template = fs.readFileSync(path.join(here, 'tree-template.txt'), 'utf8').replace(/\r\n/g, '\n');

const TECH = `	const int NodeCount = Tech.Nodes, LaneCount = Tech.Branches;
	static int IdAt( int n ) => Tech.Ids[n];
	static int Branch( int id ) => Tech.Branch[id];
	static int Col( int id ) => Tech.Column[id];
	static int Row( int id ) => Tech.Row[id];
	static int Needs( int id ) => Tech.Needs[id];
	static int NeedLevel( int id ) => Tech.NeedsLevel[id];
	static int Max( int id ) => Tech.Max[id];
	static int Glyph( int id ) => Tech.Icon[id];
	static string Name( int id ) => Tech.Name[id];
	static string Effect( int id ) => Tech.Effect[id];
	static string LaneName( int b ) => Tech.BranchName[b];
	static int LaneIcon( int b ) => Tech.BranchIcon[b];
	static bool HasNumbers( int id ) => Tech.Unit[id] != Tech.None;
	int Price( int id ) => Tech.Cost( id, Level[id], Labs );
	static int Funds( Game game ) => game.Scrap;
	static int LevelOf( Game game, int id ) => game.Tech[id];
	static bool Lent() => Works.Lending();
	static void Pay( Game game, int id, int cost, int level )
	{
		var works = Scene.First<Works>();
		if ( works.IsValid() && works.Armed != 0 ) { works.Begin( id, max( cost / 10, 1 ) * 5 ); return; }
		game.Spend( cost ); game.SetTech( id, level + 1 );
	}
	static void Go( Game game ) { }
	Element Extra() => <div class="sh-none" />;

	static string Value( int id, int level )
	{
		float v = Tech.Step[id] * level;
		int unit = Tech.Unit[id];
		bool whole = v == floor( v );
		if ( unit == Tech.More ) return whole ? $"+{v:F0}%" : $"+{v:F1}%";
		if ( unit == Tech.Less ) return $"-{v:F0}%";
		if ( unit == Tech.Shrink ) return $"-{(1f - pow( 1f - Tech.Step[id] * 0.01f, (float)level )) * 100f:F0}%";
		if ( unit == Tech.Metres ) return whole ? $"+{v:F0} M" : $"+{v:F1} M";
		return $"+{v:F0}";
	}
`;

const RANK = `	const int NodeCount = Perk.Count, LaneCount = Perk.Paths;
	static int IdAt( int n ) => n;
	static int Branch( int id ) => Perk.Path[id];
	static int Col( int id ) => Perk.Column[id];
	static int Row( int id ) => Perk.Row[id];
	static int Needs( int id ) => Perk.Needs[id];
	static int NeedLevel( int id ) => 1;
	static int Max( int id ) => Perk.Most[id];
	static int Glyph( int id ) => Perk.Icon[id];
	static string Name( int id ) => Perk.Name[id];
	static string Effect( int id ) => $"{Perk.Does[id]} A LEVEL";
	static string LaneName( int b ) => Perk.PathName[b];
	static int LaneIcon( int b ) => Perk.PathIcon[b];
	static bool HasNumbers( int id ) => false;
	int Price( int id ) => Level[id] + 1;
	static int Funds( Game game ) => game.Points;
	static int LevelOf( Game game, int id ) => game.Perks[id];
	static bool Lent() => false;
	static void Pay( Game game, int id, int cost, int level ) { game.BuyPerk( id ); }
	static string Value( int id, int level ) => "";
	static void Go( Game game )
	{
		if ( game.CanPrestige() ) { game.Ascend(); Sfx.Flat( BaseSounds.Rank, 1f, 1f ); Sfx.Flat( BaseSounds.Stamp, 0.8f, 0.8f ); } else Sfx.Flat( BaseSounds.Deny, 0.6f, 1f );
	}

	Element Extra()
	{
		var game = Scene.First<Game>();
		bool can = game.CanPrestige(), won = game.Won();
		float rose = game.Prestige > 0 && game.PrestigedAt > 0f ? Time.Now - game.PrestigedAt : 9f;
		return
			<div class="tt-rank" style={{ Left = (Wide - 1920f) * 0.5f + Edge, Top = Top + LaneCount * 78f + 34f }}>
				<div class="tt-dawn" style={{ Left = -((Wide - 1920f) * 0.5f + Edge), Top = -(Top + LaneCount * 78f + 34f), Width = Wide, Opacity = rose < 0.6f ? 0.8f * (1f - rose / 0.6f) : 0f }} />
				<row class="tt-rank-row">
					<Icon piece={HudKit.Up} size={64f} tint={Ui.Hex( "#14233a" )} />
					<span class="tt-rank-num" style={{ Scale = 1f + 1.3f * (1f - Motion.Back( rose / 0.32f )) }}>{game.Prestige}</span>
					<span class="tt-rank-of">OF {Game.LastPrestige}</span>
				</row>
				<span class="tt-rank-wave">{won ? "THE NIGHT IS HELD" : $"WAVE {game.Wave} / {game.Goal()}"}</span>
				{!won &&
					<button class={GoHot && can ? "tt-go tt-close-hot" : "tt-go"} style={{ Scale = Motion.Press( Time.Now - GoAt ), TranslateX = can ? 0f : Motion.Shake( Time.Now - GoAt ) }} onMouseEnter={() => { GoHot = true; }} onMouseLeave={() => { GoHot = false; }} onClick={() => { WantGo = 1; }}>
						<Slab wide={340f} tall={84f} tint={can ? Ui.Hex( "#d5402b" ) : Ui.Hex( "#7d8793" )} />
						<Icon piece={can ? HudKit.Up : HudKit.Lock} size={40f} tint={Ui.Hex( "#f4e7c6" )} />
						<span class="tt-go-text">{can ? $"PRESTIGE  +{Game.Grant( game.Prestige )}" : "LOCKED"}</span>
					</button>}
			</div>;
	}
`;

const KINDS = [
  { file: 'TechTree.gsx', name: 'TechTree', title: 'Tech tree', icon: 'account_tree', order: 40, tables: TECH, heading: 'RESEARCH', mark: 'HudKit.Lab', coin: 'HudKit.Scrap', key: 'T', code: 84, labs: 'true', art: '#2c6a99', other: 'RankTree' },
  { file: 'RankTree.gsx', name: 'RankTree', title: 'Rank tree', icon: 'military_tech', order: 41, tables: RANK, heading: 'PRESTIGE', mark: 'HudKit.Up', coin: 'HudKit.Up', key: 'O', code: 79, labs: 'false', art: '#c4452f', other: 'TechTree' },
];
for (const k of KINDS) {
  const body = template.replace('@TABLES@\n', k.tables).replaceAll('@HEADING@', k.heading).replaceAll('@MARK@', k.mark).replaceAll('@COIN@', k.coin).replaceAll('@KEY@', k.key)
    .replaceAll('@CODE@', String(k.code)).replaceAll('@LABS@', k.labs).replaceAll('@ART@', k.art).replaceAll('@OTHER@', k.other);
  if (/@[A-Z]+@/.test(body)) throw new Error('a placeholder is left in ' + k.file);
  fs.writeFileSync(path.join(code, k.file), `// Generated by tools/trees.mjs from tools/tree-template.txt. Do not edit.
using static Sandbox.Gpu.Glsl;

[Title( "${k.title}" ), Category( "Base Defense" ), Icon( "${k.icon}" ), Order( ${k.order} )]
public sealed class ${k.name} : GpuComponent
{
${body}`);
  console.log(k.file);
}
