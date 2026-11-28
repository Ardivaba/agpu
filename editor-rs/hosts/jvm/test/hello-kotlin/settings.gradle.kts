rootProject.name = "hello-kotlin"

// The editor's JVM SDK, as an included build (its sources are compiled with this project; no publishing step).
// The host passes AGPU_SDK_JVM; an IDE or a plain `gradle build` finds the SDK by walking up from this folder to
// the checkout that contains editor-rs/.
val sdk = System.getenv("AGPU_SDK_JVM")?.let { file(it) }
    ?: generateSequence(rootDir) { it.parentFile }.map { it.resolve("editor-rs/sdk/jvm") }.firstOrNull { it.isDirectory }
    ?: error("the A&GPU editor SDK was not found: set AGPU_SDK_JVM to editor-rs/sdk/jvm")
includeBuild(sdk)
