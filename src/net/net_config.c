/* net_config.c — project.json "sgpu.net" (see net_config.h for the schema). */
#include "net/net_config.h"
#include "cJSON.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const cJSON* item(const cJSON* o, const char* k) { return o ? cJSON_GetObjectItemCaseSensitive(o, k) : NULL; }

static void copy_str(char* dst, size_t cap, const char* src)
{
    if (!src) return;
    snprintf(dst, cap, "%s", src);
}

static int num_or(const cJSON* v, double* out)
{
    if (cJSON_IsNumber(v)) { *out = v->valuedouble; return 1; }
    return 0;
}

static void parse_ice(const cJSON* arr, sg_net_config* c)
{
    if (!cJSON_IsArray(arr)) return;
    c->ice_count = 0;
    const cJSON* it;
    cJSON_ArrayForEach(it, arr) {
        if (c->ice_count >= SG_NET_CONFIG_MAX_ICE) break;
        sg_net_ice_server* s = &c->ice[c->ice_count];
        memset(s, 0, sizeof *s);
        if (cJSON_IsString(it)) copy_str(s->urls, sizeof s->urls, it->valuestring);
        else if (cJSON_IsObject(it)) {
            const cJSON* u = item(it, "urls");
            if (cJSON_IsString(u)) copy_str(s->urls, sizeof s->urls, u->valuestring);
            else if (cJSON_IsArray(u)) {   /* RTCIceServer allows a list: joined with commas */
                const cJSON* e;
                size_t n = 0;
                cJSON_ArrayForEach(e, u) {
                    if (!cJSON_IsString(e)) continue;
                    int w = snprintf(s->urls + n, sizeof s->urls - n, "%s%s", n ? "," : "", e->valuestring);
                    if (w < 0 || (size_t)w >= sizeof s->urls - n) break;
                    n += (size_t)w;
                }
            }
            const cJSON* un = item(it, "username");
            const cJSON* cr = item(it, "credential");
            if (cJSON_IsString(un)) copy_str(s->username, sizeof s->username, un->valuestring);
            if (cJSON_IsString(cr)) copy_str(s->credential, sizeof s->credential, cr->valuestring);
        }
        if (s->urls[0]) c->ice_count++;
    }
}

void sg_net_config_parse(const cJSON* project, sg_net_config* c)
{
    memset(c, 0, sizeof *c);
    c->mode = SG_NET_MODE_OFF;
    c->input_delay = -1;
    c->max_input_delay = 8;
    c->rollback_window = 8;
    c->hash_interval = 1;
    c->correction_interval = 300;
    c->snapshot_rate = 20.0;
    c->interpolation = 0.1;
    c->bandwidth = 2000000u;
    c->port = 27015;
    c->lan = 1;
    copy_str(c->signalling, sizeof c->signalling, "standalone");
    copy_str(c->region, sizeof c->region, "auto");
    copy_str(c->join_url, sizeof c->join_url, "agpu://join/");
    c->web_signalling = 1;
    c->steam_direct = 1;

    const cJSON* name = item(project, "name");
    if (cJSON_IsString(name)) copy_str(c->game_id, sizeof c->game_id, name->valuestring);
    const cJSON* sg = item(project, "sgpu");
    const cJSON* players = item(sg, "players");
    if (cJSON_IsNumber(players) && players->valuedouble >= 1) c->max_players = (uint32_t)players->valuedouble;
    const cJSON* net = item(sg, "net");
    if (cJSON_IsObject(net)) {
        double d;
        const cJSON* v = item(net, "mode");
        if (cJSON_IsString(v)) {
            if (strcmp(v->valuestring, "rollback") == 0) c->mode = SG_NET_MODE_ROLLBACK;
            else if (strcmp(v->valuestring, "sync") == 0 || strcmp(v->valuestring, "state") == 0) c->mode = SG_NET_MODE_SYNC;
            else c->mode = SG_NET_MODE_OFF;
        }
        if (num_or(item(net, "tickRate"), &d) && d > 0) c->tick_rate = d;
        if (num_or(item(net, "maxPlayers"), &d) && d >= 1) c->max_players = (uint32_t)d;
        v = item(net, "inputDelay");
        if (cJSON_IsNumber(v) && v->valuedouble >= 0) c->input_delay = (int32_t)v->valuedouble;
        else if (cJSON_IsString(v) && strcmp(v->valuestring, "auto") == 0) c->input_delay = -1;
        if (num_or(item(net, "maxInputDelay"), &d) && d >= 0) c->max_input_delay = (int32_t)d;
        if (num_or(item(net, "rollbackWindow"), &d) && d >= 0) c->rollback_window = (int32_t)d;
        if (num_or(item(net, "hashInterval"), &d) && d >= 0) c->hash_interval = (int32_t)d;
        v = item(net, "correction");
        if (cJSON_IsNumber(v) && v->valuedouble >= 0) c->correction_interval = (int32_t)v->valuedouble;
        else if (cJSON_IsString(v)) c->correction_interval = strcmp(v->valuestring, "mismatch") == 0 ? 0 : 300;
        if (num_or(item(net, "snapshotRate"), &d) && d > 0) c->snapshot_rate = d;
        else if (num_or(item(net, "rate"), &d) && d > 0) c->snapshot_rate = d;   /* the older key */
        if (num_or(item(net, "interpolation"), &d) && d >= 0) c->interpolation = d;
        if (num_or(item(net, "bandwidth"), &d) && d > 0) c->bandwidth = (uint32_t)d;
        if (num_or(item(net, "port"), &d) && d >= 0 && d < 65536) c->port = (uint16_t)d;
        v = item(net, "joinUrl");
        if (!cJSON_IsString(v)) v = item(net, "join_url");
        if (cJSON_IsString(v) && v->valuestring[0]) copy_str(c->join_url, sizeof c->join_url, v->valuestring);
        v = item(net, "webSignalling");
        if (!cJSON_IsBool(v)) v = item(net, "web_signalling");
        if (cJSON_IsBool(v)) c->web_signalling = cJSON_IsTrue(v) ? 1 : 0;
        if (num_or(item(net, "joinWait"), &d) && d >= 0) c->join_wait = d;
        if (num_or(item(net, "steam"), &d) && d >= 0) c->steam_app = (uint32_t)d;
        if (cJSON_IsFalse(item(net, "steamDirect"))) c->steam_direct = 0;
        v = item(net, "steamRooms");
        if (cJSON_IsString(v)) c->steam_friends = strcmp(v->valuestring, "public") != 0;      /* (a word that isn't known: the narrower one) */
        v = item(net, "lan");
        if (cJSON_IsBool(v)) c->lan = cJSON_IsTrue(v) ? 1 : 0;
        v = item(net, "provider");
        if (!cJSON_IsString(v)) v = item(net, "signalling");
        if (cJSON_IsString(v) && v->valuestring[0]) copy_str(c->signalling, sizeof c->signalling, v->valuestring);
        v = item(net, "gameId");
        if (cJSON_IsString(v)) copy_str(c->game_id, sizeof c->game_id, v->valuestring);
        v = item(net, "version");
        if (cJSON_IsString(v)) copy_str(c->version, sizeof c->version, v->valuestring);
        v = item(net, "region");
        if (cJSON_IsString(v) && v->valuestring[0]) copy_str(c->region, sizeof c->region, v->valuestring);
        v = item(net, "server");
        if (cJSON_IsString(v)) copy_str(c->server, sizeof c->server, v->valuestring);
        const cJSON* fb = item(net, "firebase");
        v = item(fb, "databaseURL");
        if (cJSON_IsString(v)) copy_str(c->firebase_url, sizeof c->firebase_url, v->valuestring);
        parse_ice(item(net, "ice"), c);
    }

    const char* e;
    if (((e = getenv("SGPU_NET_PROVIDER")) && *e) || ((e = getenv("SGPU_NET_SIGNALLING")) && *e)) copy_str(c->signalling, sizeof c->signalling, e);
    if ((e = getenv("SGPU_NET_JOIN_WAIT")) && *e) c->join_wait = atof(e);
    if ((e = getenv("SGPU_NET_STEAM")) && *e) c->steam_app = (uint32_t)atoi(e);
    if ((e = getenv("SGPU_NET_STEAM_DIRECT")) && *e) c->steam_direct = atoi(e);
    /* SGPU_NET_MODE=off|rollback|sync: override the project's mode (A/B checks without editing project.json) */
    if ((e = getenv("SGPU_NET_MODE")) && *e) c->mode = !strcmp(e, "rollback") ? SG_NET_MODE_ROLLBACK : !strcmp(e, "sync") ? SG_NET_MODE_SYNC : SG_NET_MODE_OFF;
    if ((e = getenv("SGPU_NET_SERVER")) && *e) copy_str(c->server, sizeof c->server, e);
    if ((e = getenv("SGPU_NET_FIREBASE")) && *e) copy_str(c->firebase_url, sizeof c->firebase_url, e);
    if ((e = getenv("SGPU_NET_ICE")) && *e) {
        cJSON* arr = cJSON_Parse(e);
        if (arr) { parse_ice(arr, c); cJSON_Delete(arr); }
    }
}

void sg_net_config_parse_text(const char* json, sg_net_config* out)
{
    cJSON* p = json ? cJSON_Parse(json) : NULL;
    sg_net_config_parse(p, out);
    if (p) cJSON_Delete(p);
}

const char* sg_net_mode_name(int32_t mode)
{
    return mode == SG_NET_MODE_ROLLBACK ? "rollback" : mode == SG_NET_MODE_SYNC ? "sync" : "off";
}
