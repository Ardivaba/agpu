// What Codex can do in the sound room (server.mjs starts it with this): tools over MCP, on standard input and output. It only asks the server, which holds the key and the limits.
import readline from "node:readline";
const base = process.env.SOUNDROOM_URL, token = process.env.SOUNDROOM_TOKEN;
const text = d => ({ type: "string", description: d }), number = d => ({ type: "number", description: d });
const SOUND = text("a sound: ember1, or a family: ember"), TAKE = text("the id of a take");
const tools = {
    heard: ["GET", "What the game played just before it was paused, newest first, and which sound is selected on the page", { seconds: number("how far back, 3 without it, at most 30") }],
    list: ["GET", "The game's sounds by family, each with what it is. Without part: all of them", { part: text("part of a name or of what it is") }],
    info: ["GET", "One sound: what it is, length, loudness, spectrum, its newest takes, notes", { sound: SOUND }, ["sound"]],
    play: ["POST", "Plays a sound or a take to the person at the page", { sound: SOUND, take: TAKE }],
    make: ["POST", "New takes from ElevenLabs, which appear on the page, already as loud as the old sound. Costs credits", { sound: SOUND, prompt: text("one short physical sentence, at most 450 letters"), seconds: number("0.5 to 22, 1 without it"), count: number("1 to 6 takes, 3 without it"), influence: number("0 to 1: how closely it follows the words, 0.5 without it"), hall: number("0 to 1: how much echo"), loop: { type: "boolean", description: "it goes round without a seam" } }, ["sound", "prompt"]],
    rework: ["POST", "Changes a sound, or a take of it, into a new take. Costs nothing", { sound: SOUND, take: TAKE, gain: number("decibels, -24 to 24"), pitch: number("half tones, -24 to 24"), speed: number("0.5 to 2"), from: number("seconds: cut away what is before"), to: number("seconds: cut away what is after"), fade: number("seconds it fades out at its end"), low: number("Hz: cut away what lies below"), high: number("Hz: cut away what lies above"), hall: number("0 to 1: how much echo") }, ["sound"]],
    use: ["POST", "Puts a take into the game at once. Only when the person asked for it or picked it", { take: TAKE, sound: text("for which sound, without it the one it was made for") }, ["take"]],
    undo: ["POST", "Brings back the sound that was there before it was replaced", { sound: SOUND }, ["sound"]],
    note: ["POST", "Writes down what is wrong with a sound, for later; an empty text takes the note away", { sound: SOUND, text: text("the note") }, ["sound", "text"]],
};
async function run(name, given) {
    const [method] = tools[name], body = Object.fromEntries(Object.entries(given || {}).filter(([k, v]) => k in tools[name][2] && v != null));
    const r = await fetch(`${base}/api/${name}${method === "GET" ? "?" + new URLSearchParams(body) : ""}`, { method, headers: { "x-soundroom": token, "Content-Type": "application/json" }, body: method === "POST" ? JSON.stringify({ ...body, by: "Codex" }) : undefined });
    const j = await r.json(); return { content: [{ type: "text", text: r.ok ? JSON.stringify(j) : "It didn't work: " + j.error }], isError: !r.ok };
}
const answer = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
readline.createInterface({ input: process.stdin }).on("line", async l => {
    let m; try { m = JSON.parse(l); } catch { return; }
    if (m.id === undefined) return;
    if (m.method === "initialize") answer(m.id, { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "soundroom", version: "1" } });
    else if (m.method === "tools/list") answer(m.id, { tools: Object.entries(tools).map(([name, [, description, properties, required = []]]) => ({ name, description, inputSchema: { type: "object", properties, required } })) });
    else if (m.method === "tools/call" && tools[m.params?.name]) try { answer(m.id, await run(m.params.name, m.params.arguments)); } catch (e) { answer(m.id, { content: [{ type: "text", text: e.message }], isError: true }); }
    else if (m.method === "ping") answer(m.id, {});
    else process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "no such thing" } }) + "\n");
});
