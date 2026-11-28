using Sandbox.Gpu;

namespace Sandbox
{
	/// <summary>Where the game runs: the native player / editor, or the web build (WebGPU in a browser).</summary>
	public static class Platform
	{
		/// <summary>
		/// True in the web build. Browsers run on any GPU, often a laptop's integrated one: scale demanding effects
		/// down there (fewer bodies, particles, views). project.json "sgpu.web" can also override settings for the web.
		/// </summary>
		[Glsl( "(iPlatform == 1)" )] public static bool IsWeb => false;
	}
}
