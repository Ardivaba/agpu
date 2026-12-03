using System.Buffers.Binary;

/// <summary>
/// The editor's bulk payloads of an uncooked UE 5 package: texture source art, static mesh descriptions.
///
/// Since UE 5.2 they live in the PACKAGE TRAILER at the end of the .uasset: a header (tag 0xD1C43B2E80A5F697,
/// version, header length, payload bytes, count, then per payload: a 20-byte IoHash, offset from the end of the
/// header, compressed size, raw size, flags), the payloads, and a footer. Each payload is an FCompressedBuffer:
/// a 64-byte big-endian header (magic 0xB7756362, CRC, method 0 none / 3 Oodle / 4 LZ4, compressor, level, block
/// size exponent, block count, raw size, compressed size, raw hash), the compressed size of every block, the blocks.
/// The layout was read off the developer's own packages (byte dumps), not taken from Epic's sources.
///
/// Oodle blocks are decoded by OodleSharp (MIT, NuGet, a managed decoder of Kraken / Mermaid / Selkie / Leviathan /
/// Hydra; it comes with CUE4Parse): no proprietary binary is shipped or downloaded. The importer option `oodle` may
/// name the Oodle library of the user's own Unreal Engine install instead (liboo2coremac64.*.dylib,
/// oo2core_*_win64.dll, liboo2corelinux64.so.*); it is then used for every Oodle block.
/// </summary>
public static class Payloads
{
	const ulong TrailerTag = 0xD1C43B2E80A5F697;
	const uint BufferMagic = 0xB7756362;

	public sealed record Entry( string Hash, long Offset, long Size, long RawSize );

	/// <summary>The trailer's payloads, in their order (empty when the package has no trailer).</summary>
	public static List<Entry> Trailer( byte[] data, out int payloadStart )
	{
		payloadStart = -1;
		var result = new List<Entry>();
		Span<byte> tag = stackalloc byte[8];
		BinaryPrimitives.WriteUInt64LittleEndian( tag, TrailerTag );
		var at = data.AsSpan().LastIndexOf( tag );
		if ( at < 0 || at + 28 > data.Length ) return result;
		var headerLength = BinaryPrimitives.ReadInt32LittleEndian( data.AsSpan( at + 12 ) );
		var count = BinaryPrimitives.ReadInt32LittleEndian( data.AsSpan( at + 24 ) );
		if ( count <= 0 || headerLength < 28 || at + headerLength > data.Length ) return result;
		var stride = (headerLength - 28) / count;
		if ( stride < 44 ) return result;
		payloadStart = at + headerLength;
		for ( var i = 0; i < count; i++ )
		{
			var e = at + 28 + i * stride;
			var offset = BinaryPrimitives.ReadInt64LittleEndian( data.AsSpan( e + 20 ) );
			var size = BinaryPrimitives.ReadInt64LittleEndian( data.AsSpan( e + 28 ) );
			var raw = BinaryPrimitives.ReadInt64LittleEndian( data.AsSpan( e + 36 ) );
			if ( offset < 0 || size <= 0 || payloadStart + offset + size > data.Length ) continue;       // a payload kept elsewhere (virtualised)
			result.Add( new Entry( System.Convert.ToHexString( data, e, 20 ).ToLowerInvariant(), offset, size, raw ) );
		}
		return result;
	}

	/// <summary>Every payload of the package trailer, decompressed, with its hash.</summary>
	public static IEnumerable<(string hash, Func<byte[]> read)> All( byte[] data, string? oodle )
	{
		var entries = Trailer( data, out var start );
		foreach ( var entry in entries )
			yield return (entry.Hash, () => Unpack( data.AsSpan( (int)(start + entry.Offset), (int)entry.Size ), oodle ));
	}

	/// <summary>The raw bytes of an FCompressedBuffer.</summary>
	public static byte[] Unpack( ReadOnlySpan<byte> buffer, string? oodle )
	{
		if ( buffer.Length < 64 || BinaryPrimitives.ReadUInt32BigEndian( buffer ) != BufferMagic ) throw new InvalidDataException( "not a compressed buffer" );
		int method = buffer[8], exponent = buffer[11];
		var blocks = (int)BinaryPrimitives.ReadUInt32BigEndian( buffer[12..] );
		var raw = (long)BinaryPrimitives.ReadUInt64BigEndian( buffer[16..] );
		if ( raw > int.MaxValue ) throw new InvalidDataException( "payload over 2 GB" );
		var output = new byte[raw];
		if ( method == 0 ) { buffer.Slice( 64, (int)raw ).CopyTo( output ); return output; }
		var at = 64 + 4 * blocks;
		long written = 0, blockSize = 1L << exponent;
		for ( var i = 0; i < blocks; i++ )
		{
			var size = (int)BinaryPrimitives.ReadUInt32BigEndian( buffer[(64 + 4 * i)..] );
			var want = (int)Math.Min( blockSize, raw - written );
			var source = buffer.Slice( at, size );
			var target = output.AsSpan( (int)written, want );
			if ( size == want ) source.CopyTo( target );                       // a block that did not get smaller is stored
			else if ( method == 3 ) Oodle( source, target, oodle, i );
			else if ( method == 4 )
			{
				if ( K4os.Compression.LZ4.LZ4Codec.Decode( source, target ) != want ) throw new InvalidDataException( $"LZ4 block {i} is damaged" );
			}
			else throw new InvalidDataException( $"compression method {method} is not known" );
			at += size;
			written += want;
		}
		return output;
	}

	static string? _native;

	static void Oodle( ReadOnlySpan<byte> source, Span<byte> target, string? library, int block )
	{
		if ( !string.IsNullOrWhiteSpace( library ) )
		{
			lock ( typeof( Payloads ) )
			{
				if ( _native != library )
				{
					if ( !File.Exists( library ) ) throw new NeedsOodle( $"the option `oodle` names {library}, which does not exist" );
					CUE4Parse.Compression.OodleHelper.Initialize( library );
					_native = library;
				}
			}
			var input = source.ToArray();
			var output = new byte[target.Length];
			CUE4Parse.Compression.OodleHelper.Decompress( input, 0, input.Length, output, 0, output.Length, null! );
			output.CopyTo( target );
			return;
		}
		int done;
		try { done = OodleSharp.OodleDecompressor.Decompress( source, target ); }
		catch ( Exception error ) { throw new NeedsOodle( $"block {block}: the open Oodle decoder failed ({error.Message})" ); }
		if ( done != target.Length ) throw new NeedsOodle( $"block {block}: the open Oodle decoder gave {done} of {target.Length} bytes" );
	}
}

/// <summary>An Oodle block the open decoder could not decode: the item needs the user's own Oodle library.</summary>
public sealed class NeedsOodle( string message ) : Exception( message );
