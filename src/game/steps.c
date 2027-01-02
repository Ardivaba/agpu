/* steps.c: what does a card take for a step that does nothing? (2 January 2027)
 *
 * On an RX 580 every program of a picture cost about a third of a millisecond, whatever it did. That can lie in the start, in the barrier before it, in what the barrier announces, in the change of
 * programs, or in the measuring itself. No such card stands here, so a player's PC says it: once in a start, behind the loading page, a hundred empty starts of each kind in a picture of their own,
 * four times over, and one line in the log with the quickest of the four. By itself on AMD cards without ray tracing; SGPU_STEPS=1: any card, 0: none. */
#include "game/game_internal.h"
#include "game/module.h"
#include "core/core.h"
#include "core/gpu.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define STARTS 100u
#define ROUNDS 4u
enum { MARKS, START, SHADER, UNIFORM, INDIRECT, NOUGHT, WHOLE, CHANGE, KINDS };
static const char* const g_kind[KINDS] = {
    "time marks alone", "starts alone", "with a barrier for what programs write and read", "the same and uniforms", "the same and indirect starts", "indirect starts of nothing with that barrier",
    "starts with the barrier of a whole stage", "another program each time, with the barrier for programs and uniforms",
};
static struct { int state; uint32_t at; uint64_t asked; sg_pipeline pipe[2]; sg_buffer args; VkQueryPool pool; double best[KINDS]; } S;      /* state 0: not looked yet, 1: it runs, 2: over */

static void barrier(VkCommandBuffer cmd, bool uniform, bool indirect)
{
    VkMemoryBarrier2 b = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2, .srcStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, .srcAccessMask = VK_ACCESS_2_SHADER_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT | (indirect ? VK_PIPELINE_STAGE_2_DRAW_INDIRECT_BIT : 0),
        .dstAccessMask = VK_ACCESS_2_SHADER_READ_BIT | VK_ACCESS_2_SHADER_WRITE_BIT | (uniform ? VK_ACCESS_2_UNIFORM_READ_BIT : 0) | (indirect ? VK_ACCESS_2_INDIRECT_COMMAND_READ_BIT : 0),
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &b };
    vkCmdPipelineBarrier2(cmd, &di);
}

static void over(sg_context* ctx)
{
    for (int i = 0; i < 2; i++) sg_pipeline_destroy(ctx, &S.pipe[i]);
    if (S.args.buffer) sg_buffer_destroy(ctx, &S.args);
    if (S.pool) vkDestroyQueryPool(ctx->device, S.pool, NULL);
    S.pool = VK_NULL_HANDLE;
    S.state = 2;
}
void sg_steps_end(sg_game* g) { if (S.state == 1) over(g->ctx); }

static bool begin(sg_game* g)
{
    sg_context* ctx = g->ctx;
    const char* e = getenv("SGPU_STEPS");
    if (e && e[0] ? e[0] == '0' : ctx->props.vendorID != 0x1002u || ctx->core->ray_query) return false;
    if (!ctx->props.limits.timestampComputeAndGraphics || !(ctx->props.limits.timestampPeriod > 0)) return false;
    (void)sg_pipeline_dump_on();      /* (that makes the empty program) */
    sg_spirv stub;
    const sg_spirv* s = sg_pipeline_dump_stub_spirv(VK_SHADER_STAGE_COMPUTE_BIT, &stub);
    for (int i = 0; i < 2; i++) if (!s || sg_compute_pipeline_create(ctx, s, "main", NULL, 0, 0, &S.pipe[i]) != SG_OK) return false;
    if (sg_buffer_create(ctx, 16, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT, SG_MEM_UPLOAD, &S.args) != SG_OK) return false;
    const uint32_t none[4] = { 0, 1, 1, 0 };
    memcpy(S.args.mapped, none, sizeof none);
    VkQueryPoolCreateInfo qi = { .sType = VK_STRUCTURE_TYPE_QUERY_POOL_CREATE_INFO, .queryType = VK_QUERY_TYPE_TIMESTAMP, .queryCount = 2 + STARTS };
    if (vkCreateQueryPool(ctx->device, &qi, NULL, &S.pool) != VK_SUCCESS) { S.pool = VK_NULL_HANDLE; return false; }
    for (int k = 0; k < KINDS; k++) S.best[k] = -1;
    return true;
}

/* in a picture's own list, before anything of the game: one kind in each picture, and the next one only when its time has come back */
void sg_steps_frame(sg_game* g, VkCommandBuffer cmd)
{
    if (S.state == 2 || g->frame < 30) return;
    sg_context* ctx = g->ctx;
    if (!S.state) {
        if (!sg_game_loading(g, NULL, NULL)) return;      /* (only behind the loading page) */
        if (!begin(g)) { over(ctx); return; }
        S.state = 1;
    }
    if (S.asked) {
        uint64_t t[4];
        const VkResult r = vkGetQueryPoolResults(ctx->device, S.pool, 0, 2, sizeof t, t, 2 * sizeof t[0], VK_QUERY_RESULT_64_BIT | VK_QUERY_RESULT_WITH_AVAILABILITY_BIT);
        if ((r != VK_SUCCESS && r != VK_NOT_READY) || g->frame - S.asked > 600) { over(ctx); return; }
        if (!t[1] || !t[3]) return;
        const double ms = (double)(t[2] - t[0]) * ctx->props.limits.timestampPeriod / 1e6;
        const uint32_t k = S.at % KINDS;
        if (S.best[k] < 0 || ms < S.best[k]) S.best[k] = ms;
        S.asked = 0;
        if (++S.at == KINDS * ROUNDS) {
            char line[1400];
            int n = snprintf(line, sizeof line, "steps: %u empty ones of each kind, in ms:", STARTS);
            for (int i = 0; i < KINDS && n < (int)sizeof line - 120; i++) n += snprintf(line + n, sizeof line - (size_t)n, "%s %s %.3f", i ? "," : "", g_kind[i], S.best[i]);
            sg_log(ctx, SG_LOG_INFO, "%s", line);
            over(ctx);
            return;
        }
    }
    const uint32_t k = S.at % KINDS;
    sg_cmd_barrier(cmd);
    vkCmdResetQueryPool(cmd, S.pool, 0, 2 + STARTS);
    vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, S.pipe[0].pipeline);
    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, S.pool, 0);
    for (uint32_t i = 0; i < STARTS; i++) {
        if (k == MARKS) { vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, S.pool, 2 + i); continue; }
        if (k == WHOLE) sg_cmd_barrier(cmd);
        else if (k != START) barrier(cmd, k != SHADER, k == INDIRECT || k == NOUGHT);
        if (k == CHANGE) vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, S.pipe[i & 1].pipeline);
        if (k == NOUGHT) vkCmdDispatchIndirect(cmd, S.args.buffer, 0); else vkCmdDispatch(cmd, 1, 1, 1);
    }
    vkCmdWriteTimestamp2(cmd, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, S.pool, 1);
    sg_cmd_barrier(cmd);
    S.asked = g->frame;
}
