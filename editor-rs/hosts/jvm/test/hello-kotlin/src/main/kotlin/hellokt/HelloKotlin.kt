package hellokt

import dev.agpu.editor.Command
import dev.agpu.editor.Plugin
import dev.agpu.editor.Service
import dev.agpu.editor.State
import dev.agpu.editor.Ui.*

/** What survives a hot reload. */
class Counter {
    var count = 0
    var say = ""
}

/** The JVM SDK from Kotlin: the builders are plain functions, the handlers trailing lambdas. */
class HelloKotlin : Plugin() {
    @State var state = Counter()

    override fun start() {
        editor.log.info("hello-kotlin started on Kotlin ${KotlinVersion.CURRENT}")
    }

    override fun render(view: String): Node = column(
        text("Hello from Kotlin").title(),
        text("count: ${state.count}"),
        button("inc", "+1").onClick { state.count++ },
        field("say", state.say).label("say").onChange { state.say = it },
        list("entities", editor.scene.entities().map { it.name }).onSelect { index ->
            editor.selection.set(editor.scene.entities()[index].id)
        },
        text("Kotlin ${KotlinVersion.CURRENT}").dim(),
    )

    @Command("hello-kotlin.reset")
    fun reset() {
        state.count = 0
        editor.invalidate("main")
    }

    @Service("echo-kotlin")
    fun shout(params: Map<String, Any?>) = mapOf("text" to "${params["text"].toString().uppercase()} (kotlin)")
}
