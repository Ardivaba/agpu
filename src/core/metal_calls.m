/* metal_calls.m — large GPU programs keep their functions on a Mac.
 *
 * MoltenVK turns SPIR-V into Metal's language and marks every function "always_inline": each one is copied into every
 * place that calls it. A game's big kernels (a simulation step, a screen with all its text) become so large that way that
 * Metal's compiler needs minutes to an hour for one of them, or runs out of memory and fails (vkCreateComputePipelines
 * -3), and then everything else it was compiling fails with it. Apple's GPUs can call functions, so in a large compute
 * program they stay functions: Cinderdeep's Sim.Deeds took 50 minutes and takes 1 second.
 *
 * Small programs, and everything that draws, keep MoltenVK's own text: there a copy is cheap and a little faster.
 * The text is changed on its way into Metal (newLibraryWithSource:). SGPU_METAL_INLINE=1 leaves all of it alone, for A/B. */
#import <TargetConditionals.h>
#if TARGET_OS_OSX
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#import <objc/runtime.h>

#include <stdatomic.h>
#include <stdlib.h>

enum { LARGE_TEXT = 60000 };   /* characters */

typedef void (*new_async_fn)(id, SEL, NSString*, MTLCompileOptions*, MTLNewLibraryCompletionHandler);
typedef id<MTLLibrary> (*new_sync_fn)(id, SEL, NSString*, MTLCompileOptions*, NSError**) NS_RETURNS_RETAINED;
static new_async_fn g_async;
static new_sync_fn g_sync;

static NSString* with_calls(NSString* text)
{
    if (text.length < LARGE_TEXT || [text rangeOfString:@"\nkernel void "].location == NSNotFound) return text;
    return [text stringByReplacingOccurrencesOfString:@"static inline __attribute__((always_inline))" withString:@"static __attribute__((noinline))"];
}

static void new_async(id self, SEL cmd, NSString* text, MTLCompileOptions* options, MTLNewLibraryCompletionHandler done)
{
    g_async(self, cmd, with_calls(text), options, done);
}

static id<MTLLibrary> new_sync(id self, SEL cmd, NSString* text, MTLCompileOptions* options, NSError** error) NS_RETURNS_RETAINED
{
    return g_sync(self, cmd, with_calls(text), options, error);
}

void sg_metal_keep_calls(void)
{
    static atomic_flag done = ATOMIC_FLAG_INIT;
    if (atomic_flag_test_and_set(&done)) return;
    const char* off = getenv("SGPU_METAL_INLINE");
    if (off && off[0] == '1') return;
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    if (!device) return;
    Class c = [device class];
    SEL a = @selector(newLibraryWithSource:options:completionHandler:), s = @selector(newLibraryWithSource:options:error:);
    Method ma = class_getInstanceMethod(c, a), ms = class_getInstanceMethod(c, s);
    if (ma) { g_async = (new_async_fn)method_getImplementation(ma); class_replaceMethod(c, a, (IMP)new_async, method_getTypeEncoding(ma)); }
    if (ms) { g_sync = (new_sync_fn)method_getImplementation(ms); class_replaceMethod(c, s, (IMP)new_sync, method_getTypeEncoding(ms)); }
}

#else
void sg_metal_keep_calls(void) {}
#endif
