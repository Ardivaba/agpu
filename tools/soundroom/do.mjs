// "soundroom ...": what Claude does in the sound room (server.mjs tells it how). It only asks the server, which holds the key and the limits.
const [verb, ...rest] = process.argv.slice(2), base = process.env.SOUNDROOM_URL, token = process.env.SOUNDROOM_TOKEN;
const words = [], flags = {};
for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith("--")) { words.push(rest[i]); continue; }
    const k = rest[i].slice(2); if (k === "loop") flags.loop = true; else flags[k] = Number(rest[++i]);
}
async function ask(method, what, body) {
    const r = await fetch(`${base}/api/${what}${method === "GET" ? "?" + new URLSearchParams(body) : ""}`, { method, headers: { "x-soundroom": token, "Content-Type": "application/json" }, body: method === "POST" ? JSON.stringify({ ...body, by: "Claude" }) : undefined });
    const j = await r.json(); if (!r.ok) { console.log("It didn't work: " + j.error); process.exit(1); }
    return j;
}
const [a, b] = words;
const verbs = {
    heard: () => ask("GET", "heard", { seconds: a || 3 }), list: () => ask("GET", "list", { part: a || "" }), info: () => ask("GET", "info", { sound: a }),
    make: () => ask("POST", "make", { sound: a, prompt: b, ...flags }),
    rework: async () => { const t = (await ask("GET", "state", {})).takes.find(k => k.id === a); return ask("POST", "rework", { sound: t ? t.sound : a, take: t?.id, ...flags }); },
    use: () => ask("POST", "use", { take: a, sound: b }), undo: () => ask("POST", "undo", { sound: a }), note: () => ask("POST", "note", { sound: a, text: b }),
};
if (!verbs[verb]) { console.log("soundroom heard|list|info|make|rework|use|undo|note"); process.exit(2); }
console.log(JSON.stringify(await verbs[verb](), null, 1));
