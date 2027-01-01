import { describe, test, assert, fixture, wait } from "./runner.js";
import { createEventParser, pickText, readStream, streamText } from "../stream.js";

// fetch tiruan yang mengirim potongan satu per satu; potongan boleh teks atau Uint8Array.
// "putus" = koneksi gagal di tengah jalan, "diam" = tidak ada data lagi tanpa ditutup.
function fakeFetch(chunks, { status = 200, type = "text/event-stream" } = {}) {
    const original = window.fetch;
    const calls = [];
    window.fetch = async (url, init) => {
        calls.push({ url, init });
        const encoder = new TextEncoder();
        const body = new ReadableStream({
            async start(controller) {
                init.signal.addEventListener("abort", () => controller.error(new DOMException("batal", "AbortError")));
                for (const chunk of chunks) {
                    await wait(5);
                    if (chunk === "putus") return controller.error(new TypeError("putus"));
                    if (chunk === "diam" || init.signal.aborted) return;
                    controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
                }
                controller.close();
            }
        });
        return new Response(body, { status, headers: { "Content-Type": type } });
    };
    return { calls, restore() { window.fetch = original; } };
}

const sse = (...items) => items.map(item => `data: ${typeof item === "string" ? item : JSON.stringify(item)}\n\n`).join("");

describe("stream.js", () => {
    test("parser SSE mengikuti standar, di mana pun potongannya terputus", () => {
        const source = ": komentar\r\nevent: tambah\r\ndata: satu\r\ndata:dua\r\nid: 7\r\n\r\ndata\n\nevent: kosong\n\ndata:  spasi\r\rdata: terpotong";
        const expected = [
            { event: "tambah", data: "satu\ndua", id: "7" },
            { event: "message", data: "", id: "7" },
            { event: "message", data: " spasi", id: "7" }
        ];
        for (const size of [1, 2, 3, 7, source.length]) {
            const got = [];
            const parser = createEventParser(item => got.push(item));
            for (let i = 0; i < source.length; i += size) parser.push(source.slice(i, i + size));
            assert.deepEqual(got, expected, `potongan ${size} karakter`);
        }
    });

    test("readStream: POST dengan header, json per kejadian, UTF-8 terbelah", async () => {
        const bytes = new TextEncoder().encode(sse({ teks: "é😀" }, "[DONE]"));
        const fake = fakeFetch([bytes.slice(0, 16), bytes.slice(16, 19), bytes.slice(19)]);
        const got = [];
        const result = await readStream("https://contoh.test/ai", { tanya: 1 }, item => got.push(item), { headers: { Authorization: "Bearer x" } });
        fake.restore();
        assert.equal(result.status, 200);
        assert.equal(result.error, null);
        assert.deepEqual(got.map(item => item.json), [{ teks: "é😀" }, null]);
        assert.equal(got[1].data, "[DONE]");
        const { init } = fake.calls[0];
        assert.equal(init.method, "POST");
        assert.equal(init.body, '{"tanya":1}');
        assert.equal(init.headers.get("Authorization"), "Bearer x");
        assert.equal(init.headers.get("Content-Type"), "application/json");
    });

    test("NDJSON dan teks biasa dikenali dari Content-Type; tanpa data = GET", async () => {
        let fake = fakeFetch(['{"a":1}\n{"a"', ':2}\n\n{"a":3}'], { type: "application/x-ndjson" });
        const got = [];
        await readStream("https://contoh.test/nd", null, item => got.push(item.json.a));
        fake.restore();
        assert.deepEqual(got, [1, 2, 3], "baris terakhir tanpa akhir baris ikut");
        assert.equal(fake.calls[0].init.method, "GET");
        assert.equal(fake.calls[0].init.body, undefined);

        fake = fakeFetch(["halo ", "dunia"], { type: "text/plain" });
        const text = [];
        await readStream("https://contoh.test/teks", null, item => text.push(item.data));
        fake.restore();
        assert.equal(text.join(""), "halo dunia");
    });

    test("kegagalan: status server, putus, diam terlalu lama, dibatalkan, callback", async () => {
        let fake = fakeFetch(['{"pesan":"kuota habis"}'], { status: 429, type: "application/json" });
        let called = 0;
        let result = await readStream("https://contoh.test/a", {}, () => called++);
        fake.restore();
        assert.equal(result.status, 429);
        assert.deepEqual(result.data, { pesan: "kuota habis" });
        assert.equal(called, 0);

        fake = fakeFetch([sse("satu"), "putus"]);
        result = await readStream("https://contoh.test/b", {}, () => called++);
        fake.restore();
        assert.deepEqual([result.status, result.error, called], [200, "network", 1]);

        fake = fakeFetch([sse("satu"), "diam"]);
        result = await readStream("https://contoh.test/c", {}, () => {}, { timeout: 60 });
        assert.equal(result.error, "timeout");
        const controller = new AbortController();
        called = 0;
        result = await readStream("https://contoh.test/d", {}, () => { called++; controller.abort(); }, { signal: controller.signal });
        assert.deepEqual([result.error, called], ["abort", 1]);
        result = await readStream("https://contoh.test/e", {}, () => { throw new Error("salah pemanggil"); });
        fake.restore();
        assert.equal(result.error, "callback");
    });

    test("pickText: OpenAI, Anthropic, Gemini, Ollama", () => {
        assert.equal(pickText({ choices: [{ delta: { content: "a" } }] }), "a");
        assert.equal(pickText({ choices: [{ delta: { role: "assistant" } }] }), "");
        assert.equal(pickText({ choices: [], usage: { total_tokens: 3 } }), "");
        assert.equal(pickText({ type: "response.output_text.delta", delta: "b" }), "b");
        assert.equal(pickText({ type: "response.completed", response: { id: "r" } }), "");
        assert.equal(pickText({ type: "content_block_delta", delta: { type: "text_delta", text: "c" } }), "c");
        assert.equal(pickText({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hmm" } }), "");
        assert.equal(pickText({ type: "message_start", message: { content: [] } }), "");
        assert.equal(pickText({ candidates: [{ content: { parts: [{ text: "pikir", thought: true }, { text: "d" }] } }] }), "d");
        assert.equal(pickText({ message: { role: "assistant", content: "e" }, done: false }), "e");
        assert.equal(pickText({ response: "f", done: false }), "f");
        assert.equal(pickText(null), "");
    });

    test("streamText: teks aman, render, aria-busy, galat di tengah aliran", async () => {
        const id = fixture();
        const element = document.getElementById(id);
        const delta = content => ({ choices: [{ delta: { content } }] });
        let fake = fakeFetch([sse(delta("<b>ha")), sse(delta("lo</b>"), "[DONE]")]);
        const running = streamText(id, "https://contoh.test/ai", {});
        assert.equal(element.getAttribute("aria-busy"), "true");
        let result = await running;
        fake.restore();
        assert.equal(result.text, "<b>halo</b>");
        assert.equal(element.textContent, "<b>halo</b>");
        assert.equal(element.children.length, 0, "tidak ditafsirkan sebagai HTML");
        assert.equal(element.hasAttribute("aria-busy"), false);

        const pieces = [];
        fake = fakeFetch([sse(delta("satu "), delta("dua"))]);
        await streamText(id, "https://contoh.test/ai", {}, { render: text => `<em>${text.length}</em>`, onText: (text, piece) => pieces.push(piece) });
        fake.restore();
        assert.equal(element.innerHTML, "<em>8</em>");
        assert.deepEqual(pieces, ["satu ", "dua"]);

        fake = fakeFetch([sse({ type: "content_block_delta", delta: { text: "separuh" } }) + 'event: error\ndata: {"type":"error","error":{"type":"overloaded_error"}}\n\n']);
        result = await streamText(id, "https://contoh.test/ai", {});
        fake.restore();
        assert.equal(result.error, "stream");
        assert.equal(result.data.error.type, "overloaded_error");
        assert.equal(result.text, "separuh");
        assert.equal((await streamText("tidak-ada", "https://contoh.test/ai", {})).error, "element");
    });
});
