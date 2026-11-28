// nupkg-source: an asset source for NuGet packages (.nupkg). Mount a package and its files are items: textures,
// sounds, text, whatever it ships. The whole source, written with the .NET SDK's helper (`Source`): the SDK serves
// `open list describe thumbnail fetch close poll cancel` from it.
using System.IO.Compression;
using System.Text.Json.Nodes;
using NuGet.Packaging;                     // a real package from NuGet, pinned in packages.lock.json

public class NupkgSource : Plugin
{
	public override Task Start()
	{
		Source( new Nupkg() );
		return Task.CompletedTask;
	}
}

sealed class Nupkg : Source
{
	public override string Kind => "nupkg";
	public override string Title => "NuGet package";
	public override IReadOnlyList<string> Locations => ["file:.nupkg"];
	public override JsonObject? Conformance => new() { ["location"] = "fixture/Tiny.Pack.1.0.0.nupkg" };

	/// <summary>Read the package's nuspec: its name, version, licence and authors.</summary>
	public override void Open( Session session )
	{
		var packed = new FileInfo( session.Location );
		if ( !packed.Exists ) throw new BusException( "unavailable", $"{session.Location} does not exist" );
		try
		{
			using var package = new PackageArchiveReader( session.Location );
			var nuspec = package.NuspecReader;
			var identity = nuspec.GetIdentity();
			session.Title = $"{identity.Id} {identity.Version}";
			if ( nuspec.GetLicenseMetadata() is { Type: LicenseType.Expression } license )
				session.License = new License( license.License, Attribution: $"{identity.Id} by {nuspec.GetAuthors()}" );
		}
		catch ( Exception e ) when ( e is not BusException )
		{
			throw new BusException( "unavailable", $"{packed.Name} is not a NuGet package: {e.Message}" );
		}
		session.Revision = $"{packed.Length}-{packed.LastWriteTimeUtc.Ticks}";
	}

	/// <summary>Every file of the package but its own bookkeeping; the path inside the package is the id.</summary>
	public override IEnumerable<Item> Items( Session session )
	{
		using var zip = ZipFile.OpenRead( session.Location );
		return zip.Entries.Where( e => IsContent( e.FullName ) )
			.Select( e => new Item( e.FullName, size: e.Length, revision: $"{e.Length}-{e.Crc32:x8}", thumbnail: IsPicture( e.FullName ) ) )
			.ToList();
	}

	/// <summary>A PNG or JPEG is its own thumbnail.</summary>
	public override string? Thumbnail( Session session, Item item, int size, string into ) =>
		Extract( session, item, Path.Combine( into, "thumb." + item.Format ) );

	public override Fetched FetchItem( Session session, Item item, string into, Job job ) =>
		Extract( session, item, job.Wrote( Path.Combine( into, item.Id ) ) );

	static string Extract( Session session, Item item, string target )
	{
		using var zip = ZipFile.OpenRead( session.Location );
		var entry = zip.GetEntry( item.Id ) ?? throw new BusException( "not-found", $"{item.Id} is no longer in the package" );
		Directory.CreateDirectory( Path.GetDirectoryName( target )! );
		entry.ExtractToFile( target, overwrite: true );
		return target;
	}

	static bool IsContent( string name ) =>
		!name.EndsWith( '/' ) && !name.StartsWith( "_rels/" ) && !name.StartsWith( "package/" ) && name != "[Content_Types].xml"
		&& name != ".signature.p7s" && !( !name.Contains( '/' ) && name.EndsWith( ".nuspec", StringComparison.OrdinalIgnoreCase ) );

	static bool IsPicture( string name ) =>
		name.EndsWith( ".png", StringComparison.OrdinalIgnoreCase ) || name.EndsWith( ".jpg", StringComparison.OrdinalIgnoreCase )
		|| name.EndsWith( ".jpeg", StringComparison.OrdinalIgnoreCase );
}
