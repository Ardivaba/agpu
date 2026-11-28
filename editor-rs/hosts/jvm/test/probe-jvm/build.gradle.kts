plugins {
    java
}

dependencies {
    compileOnly("dev.agpu:agpu-editor-sdk:0.2.0")
}

tasks.withType<JavaCompile>().configureEach {
    options.release.set(21)
    options.encoding = "UTF-8"
}
