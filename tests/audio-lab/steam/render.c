/* The audio lab's Steam Audio reference renderer: a test-only tool, never part of the engine.
 *
 * It renders one lab scenario through Steam Audio (Valve's phonon library, Apache-2.0), downloaded into $TMPDIR by
 * tests/audio-lab/steam/render.py and linked from there (nothing of Steam Audio is in this repository). Input is a
 * plain-text description written by render.py from the same scene file the engine plays:
 *
 *   rate R frame F seconds S order O rays N bounces B duration D update U
 *   listener px py pz ax ay az                      (position, ahead; up is +Y; scene space: metres, Y up)
 *   materials M   then M lines: a0 a1 a2 scattering t0 t1 t2
 *   snapshots K   then per snapshot: "snap first_frame V T", V lines "x y z", T lines "i j k material"
 *   track N       then N lines "x y z": the source position at the start of each frame
 *   dry path      a mono 32-bit float WAV: the dry signal the source plays (render.py mixes the schedule into it)
 *   out path      a stereo 32-bit float WAV: direct (attenuated, air, occlusion, transmission, HRTF) + reflections
 *                 (convolution, ambisonics order O, decoded binaurally)
 *
 * Reflections are re-simulated every U frames (and when the geometry changes). No Doppler (Steam Audio has none). */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <phonon.h>

static void die(const char* m) { fprintf(stderr, "steam render: %s\n", m); exit(1); }
#define CHECK(x) do { IPLerror e_ = (x); if (e_ != IPL_STATUS_SUCCESS) { fprintf(stderr, "%s failed: %d\n", #x, (int)e_); exit(1); } } while (0)

static float* read_wav_mono(const char* path, long* frames)
{
    FILE* f = fopen(path, "rb");
    if (!f) die("cannot open the dry WAV");
    fseek(f, 0, SEEK_END);
    long size = ftell(f);
    fseek(f, 0, SEEK_SET);
    unsigned char* b = malloc(size);
    if (fread(b, 1, size, f) != (size_t)size) die("short read");
    fclose(f);
    long pos = 12;
    float* out = NULL;
    while (pos + 8 <= size) {
        unsigned cid = *(unsigned*)(b + pos), len = *(unsigned*)(b + pos + 4);
        if (memcmp(b + pos, "data", 4) == 0) {
            *frames = len / 4;
            out = malloc(len);
            memcpy(out, b + pos + 8, len);
            break;
        }
        (void)cid;
        pos += 8 + len + (len & 1);
    }
    free(b);
    if (!out) die("no data chunk");
    return out;
}

static void write_wav_stereo(const char* path, const float* x, long frames, int rate)
{
    FILE* f = fopen(path, "wb");
    if (!f) die("cannot write the output WAV");
    unsigned n = (unsigned)(frames * 8), v;
    unsigned short s;
    fwrite("RIFF", 1, 4, f); v = 36 + n; fwrite(&v, 4, 1, f); fwrite("WAVEfmt ", 1, 8, f);
    v = 16; fwrite(&v, 4, 1, f); s = 3; fwrite(&s, 2, 1, f); s = 2; fwrite(&s, 2, 1, f);
    v = (unsigned)rate; fwrite(&v, 4, 1, f); v = (unsigned)rate * 8; fwrite(&v, 4, 1, f);
    s = 8; fwrite(&s, 2, 1, f); s = 32; fwrite(&s, 2, 1, f);
    fwrite("data", 1, 4, f); fwrite(&n, 4, 1, f);
    fwrite(x, 4, (size_t)frames * 2, f);
    fclose(f);
}

typedef struct { int first; int nv, nt; IPLVector3* v; IPLTriangle* t; IPLint32* m; } snap;

static IPLVector3 v3(float x, float y, float z) { IPLVector3 r = { x, y, z }; return r; }
static IPLVector3 cross(IPLVector3 a, IPLVector3 b) { return v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
static IPLVector3 norm(IPLVector3 a) { float l = sqrtf(a.x * a.x + a.y * a.y + a.z * a.z); return v3(a.x / l, a.y / l, a.z / l); }

int main(int argc, char** argv)
{
    if (argc < 2) die("usage: render <description.txt>");
    FILE* in = fopen(argv[1], "r");
    if (!in) die("cannot open the description");
    int rate, frame, order, rays, bounces, update, nm, ns, ntrack;
    float seconds, duration;
    IPLVector3 lp, la;
    char dry[4096], out[4096];
    if (fscanf(in, " rate %d frame %d seconds %f order %d rays %d bounces %d duration %f update %d", &rate, &frame, &seconds, &order, &rays, &bounces, &duration, &update) != 8) die("bad header");
    if (fscanf(in, " listener %f %f %f %f %f %f", &lp.x, &lp.y, &lp.z, &la.x, &la.y, &la.z) != 6) die("bad listener");
    if (fscanf(in, " materials %d", &nm) != 1) die("bad materials");
    IPLMaterial* mats = calloc(nm, sizeof *mats);
    for (int i = 0; i < nm; i++)
        if (fscanf(in, " %f %f %f %f %f %f %f", &mats[i].absorption[0], &mats[i].absorption[1], &mats[i].absorption[2], &mats[i].scattering,
                   &mats[i].transmission[0], &mats[i].transmission[1], &mats[i].transmission[2]) != 7) die("bad material");
    if (fscanf(in, " snapshots %d", &ns) != 1) die("bad snapshots");
    snap* snaps = calloc(ns, sizeof *snaps);
    for (int s = 0; s < ns; s++) {
        snap* p = &snaps[s];
        if (fscanf(in, " snap %d %d %d", &p->first, &p->nv, &p->nt) != 3) die("bad snap");
        p->v = malloc(sizeof *p->v * p->nv);
        p->t = malloc(sizeof *p->t * p->nt);
        p->m = malloc(sizeof *p->m * p->nt);
        for (int i = 0; i < p->nv; i++) if (fscanf(in, " %f %f %f", &p->v[i].x, &p->v[i].y, &p->v[i].z) != 3) die("bad vertex");
        for (int i = 0; i < p->nt; i++) if (fscanf(in, " %d %d %d %d", &p->t[i].indices[0], &p->t[i].indices[1], &p->t[i].indices[2], &p->m[i]) != 4) die("bad triangle");
    }
    if (fscanf(in, " track %d", &ntrack) != 1) die("bad track");
    IPLVector3* track = malloc(sizeof *track * ntrack);
    for (int i = 0; i < ntrack; i++) if (fscanf(in, " %f %f %f", &track[i].x, &track[i].y, &track[i].z) != 3) die("bad track point");
    if (fscanf(in, " dry %4095s out %4095s", dry, out) != 2) die("bad paths");
    fclose(in);

    long dry_frames = 0;
    float* drysig = read_wav_mono(dry, &dry_frames);
    long total = (long)(seconds * rate);
    int nframes = (int)(total / frame);
    float* mix = calloc((size_t)nframes * frame * 2, sizeof *mix);

    IPLContextSettings cs = { 0 };
    cs.version = STEAMAUDIO_VERSION;
    IPLContext ctx = NULL;
    CHECK(iplContextCreate(&cs, &ctx));
    IPLAudioSettings as = { rate, frame };
    IPLHRTFSettings hs = { 0 };
    hs.type = IPL_HRTFTYPE_DEFAULT;
    hs.volume = 1.0f;
    IPLHRTF hrtf = NULL;
    CHECK(iplHRTFCreate(ctx, &as, &hs, &hrtf));

    int channels = (order + 1) * (order + 1), irsize = (int)(duration * rate);
    IPLSimulationSettings ss = { 0 };
    ss.flags = IPL_SIMULATIONFLAGS_DIRECT | IPL_SIMULATIONFLAGS_REFLECTIONS;
    ss.sceneType = IPL_SCENETYPE_DEFAULT;
    ss.reflectionType = IPL_REFLECTIONEFFECTTYPE_CONVOLUTION;
    ss.maxNumOcclusionSamples = 32;
    ss.maxNumRays = rays;
    ss.numDiffuseSamples = 128;
    ss.maxDuration = duration;
    ss.maxOrder = order;
    ss.maxNumSources = 1;
    ss.numThreads = 4;
    ss.samplingRate = rate;
    ss.frameSize = frame;
    IPLSimulator sim = NULL;
    IPLSourceSettings srs = { IPL_SIMULATIONFLAGS_DIRECT | IPL_SIMULATIONFLAGS_REFLECTIONS };
    IPLSource src = NULL;

    IPLDirectEffectSettings ds = { 1 };
    IPLDirectEffect direct = NULL;
    CHECK(iplDirectEffectCreate(ctx, &as, &ds, &direct));
    IPLBinauralEffectSettings bs = { hrtf };
    IPLBinauralEffect binaural = NULL;
    CHECK(iplBinauralEffectCreate(ctx, &as, &bs, &binaural));
    IPLReflectionEffectSettings rs = { IPL_REFLECTIONEFFECTTYPE_CONVOLUTION, irsize, channels };
    IPLReflectionEffect refl = NULL;
    CHECK(iplReflectionEffectCreate(ctx, &as, &rs, &refl));
    IPLAmbisonicsDecodeEffectSettings ads = { 0 };
    ads.speakerLayout.type = IPL_SPEAKERLAYOUTTYPE_STEREO;
    ads.hrtf = hrtf;
    ads.maxOrder = order;
    IPLAmbisonicsDecodeEffect decode = NULL;
    CHECK(iplAmbisonicsDecodeEffectCreate(ctx, &as, &ads, &decode));

    IPLAudioBuffer bin, bdir, bster, bamb, bdec;
    CHECK(iplAudioBufferAllocate(ctx, 1, frame, &bin));
    CHECK(iplAudioBufferAllocate(ctx, 1, frame, &bdir));
    CHECK(iplAudioBufferAllocate(ctx, 2, frame, &bster));
    CHECK(iplAudioBufferAllocate(ctx, channels, frame, &bamb));
    CHECK(iplAudioBufferAllocate(ctx, 2, frame, &bdec));

    IPLCoordinateSpace3 listener;
    listener.origin = lp;
    listener.ahead = norm(la);
    listener.up = v3(0, 1, 0);
    listener.right = norm(cross(listener.ahead, listener.up));
    listener.up = cross(listener.right, listener.ahead);

    IPLScene scene = NULL;
    IPLStaticMesh mesh = NULL;
    int cur = -1;
    IPLSimulationOutputs outputs;
    memset(&outputs, 0, sizeof outputs);
    for (int f = 0; f < nframes; f++) {
        int want = cur;
        while (want + 1 < ns && snaps[want + 1].first <= f) want++;
        int resim = (f % update) == 0;
        if (want != cur) {
            /* a fresh simulator for every geometry snapshot: swapping the scene under a live simulator kept the
               previous scene's results (a door that shut stayed open to it) */
            if (src) { iplSourceRemove(src, sim); iplSourceRelease(&src); }
            if (sim) iplSimulatorRelease(&sim);
            if (mesh) { iplStaticMeshRemove(mesh, scene); iplStaticMeshRelease(&mesh); }
            if (scene) iplSceneRelease(&scene);
            CHECK(iplSimulatorCreate(ctx, &ss, &sim));
            CHECK(iplSourceCreate(sim, &srs, &src));
            iplSourceAdd(src, sim);
            IPLSceneSettings sc = { 0 };
            sc.type = IPL_SCENETYPE_DEFAULT;
            CHECK(iplSceneCreate(ctx, &sc, &scene));
            snap* p = &snaps[want];
            IPLStaticMeshSettings ms = { p->nv, p->nt, nm, p->v, p->t, p->m, mats };
            CHECK(iplStaticMeshCreate(scene, &ms, &mesh));
            iplStaticMeshAdd(mesh, scene);
            iplSceneCommit(scene);
            iplSimulatorSetScene(sim, scene);
            iplSimulatorCommit(sim);
            cur = want;
            resim = 1;
        }
        IPLVector3 sp = track[f < ntrack ? f : ntrack - 1];
        IPLSimulationInputs si;
        memset(&si, 0, sizeof si);
        si.flags = IPL_SIMULATIONFLAGS_DIRECT | IPL_SIMULATIONFLAGS_REFLECTIONS;
        si.directFlags = IPL_DIRECTSIMULATIONFLAGS_DISTANCEATTENUATION | IPL_DIRECTSIMULATIONFLAGS_AIRABSORPTION |
                         IPL_DIRECTSIMULATIONFLAGS_OCCLUSION | IPL_DIRECTSIMULATIONFLAGS_TRANSMISSION;
        si.source.origin = sp;
        si.source.ahead = v3(0, 0, -1);
        si.source.up = v3(0, 1, 0);
        si.source.right = v3(1, 0, 0);
        si.distanceAttenuationModel.type = IPL_DISTANCEATTENUATIONTYPE_DEFAULT;
        si.airAbsorptionModel.type = IPL_AIRABSORPTIONTYPE_DEFAULT;
        si.occlusionType = IPL_OCCLUSIONTYPE_VOLUMETRIC;
        si.occlusionRadius = 0.3f;
        si.numOcclusionSamples = 32;
        si.numTransmissionRays = 4;
        si.reverbScale[0] = si.reverbScale[1] = si.reverbScale[2] = 1.0f;
        iplSourceSetInputs(src, si.flags, &si);
        IPLSimulationSharedInputs sh;
        memset(&sh, 0, sizeof sh);
        sh.listener = listener;
        sh.numRays = rays;
        sh.numBounces = bounces;
        sh.duration = duration;
        sh.order = order;
        sh.irradianceMinDistance = 1.0f;
        iplSimulatorSetSharedInputs(sim, IPL_SIMULATIONFLAGS_DIRECT | IPL_SIMULATIONFLAGS_REFLECTIONS, &sh);
        iplSimulatorRunDirect(sim);
        if (resim) iplSimulatorRunReflections(sim);
        iplSourceGetOutputs(src, IPL_SIMULATIONFLAGS_DIRECT | IPL_SIMULATIONFLAGS_REFLECTIONS, &outputs);

        if (getenv("STEAM_DEBUG") && f % 50 == 0)
            fprintf(stderr, "frame %d: distance %.3f occlusion %.3f transmission %.4f %.4f %.4f\n", f, outputs.direct.distanceAttenuation,
                    outputs.direct.occlusion, outputs.direct.transmission[0], outputs.direct.transmission[1], outputs.direct.transmission[2]);
        long base = (long)f * frame;
        for (int i = 0; i < frame; i++) bin.data[0][i] = base + i < dry_frames ? drysig[base + i] : 0.0f;
        IPLDirectEffectParams dp = outputs.direct;
        dp.flags = IPL_DIRECTEFFECTFLAGS_APPLYDISTANCEATTENUATION | IPL_DIRECTEFFECTFLAGS_APPLYAIRABSORPTION |
                   IPL_DIRECTEFFECTFLAGS_APPLYOCCLUSION | IPL_DIRECTEFFECTFLAGS_APPLYTRANSMISSION;
        dp.transmissionType = IPL_TRANSMISSIONTYPE_FREQDEPENDENT;
        iplDirectEffectApply(direct, &dp, &bin, &bdir);
        IPLBinauralEffectParams bp = { 0 };
        bp.direction = iplCalculateRelativeDirection(ctx, sp, listener.origin, listener.ahead, listener.up);
        bp.interpolation = IPL_HRTFINTERPOLATION_BILINEAR;
        bp.spatialBlend = 1.0f;
        bp.hrtf = hrtf;
        iplBinauralEffectApply(binaural, &bp, &bdir, &bster);
        IPLReflectionEffectParams rp = outputs.reflections;
        rp.type = IPL_REFLECTIONEFFECTTYPE_CONVOLUTION;
        rp.numChannels = channels;
        rp.irSize = irsize;
        iplReflectionEffectApply(refl, &rp, &bin, &bamb, NULL);
        IPLAmbisonicsDecodeEffectParams dp2 = { order, hrtf, listener, IPL_TRUE };
        iplAmbisonicsDecodeEffectApply(decode, &dp2, &bamb, &bdec);
        for (int i = 0; i < frame; i++) {
            mix[(base + i) * 2] = bster.data[0][i] + bdec.data[0][i];
            mix[(base + i) * 2 + 1] = bster.data[1][i] + bdec.data[1][i];
        }
    }
    write_wav_stereo(out, mix, (long)nframes * frame, rate);
    fprintf(stderr, "steam render: %d frames, %d snapshots -> %s\n", nframes, ns, out);
    return 0;
}
