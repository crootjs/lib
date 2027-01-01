// Membaca jawaban server sedikit demi sedikit sambil datang: jawaban model AI, log, kemajuan
// pekerjaan panjang. Tiga format dikenali dari Content-Type: Server-Sent Events
// (text/event-stream), JSON per baris (NDJSON), dan teks biasa.
//
// Ditulis di atas fetch(), bukan EventSource bawaan browser, karena EventSource hanya bisa GET
// tanpa header: tidak bisa mengirim percakapan (POST) maupun Authorization. EventSource tetap
// pilihan yang tepat untuk langganan GET sederhana, karena menyambung ulang sendiri.

const DEFAULT_IDLE_MS = 60000;

// Pengurai Server-Sent Events menurut standar WHATWG HTML. push(teks) boleh dipanggil dengan
// potongan yang terputus di mana saja; onEvent({ event, data, id }) dipanggil untuk setiap
// kejadian yang sudah lengkap (ditutup baris kosong). Kejadian yang terpotong di akhir tidak
// dikirim, sesuai standar: datanya bisa saja baru separuh.
export function createEventParser(onEvent) {
    let buffer = "";
    let skipLF = false;
    let data = [];
    let event = "";
    let id = "";

    function line(text) {
        if (text === "") {
            if (data.length) onEvent({ event: event || "message", data: data.join("\n"), id });
            data = [];
            event = "";
            return;
        }
        const colon = text.indexOf(":");
        if (colon === 0) return;   // komentar, dipakai server untuk menjaga koneksi tetap hidup
        const field = colon < 0 ? text : text.slice(0, colon);
        const value = colon < 0 ? "" : text.slice(colon + 1).replace(/^ /, "");
        if (field === "data") data.push(value);
        else if (field === "event") event = value;
        else if (field === "id" && !value.includes("\0")) id = value;
    }

    return {
        push(text) {
            // CRLF yang terbelah di antara dua potongan tetap satu akhir baris.
            if (skipLF && text) {
                if (text[0] === "\n") text = text.slice(1);
                skipLF = false;
            }
            buffer += text;
            let start = 0;
            for (const match of buffer.matchAll(/\r\n|\n|\r/g)) {
                line(buffer.slice(start, match.index));
                start = match.index + match[0].length;
                if (match[0] === "\r" && start === buffer.length) skipLF = true;
            }
            buffer = buffer.slice(start);
        }
    };
}

// JSON per baris; baris terakhir boleh tanpa akhir baris.
function createLineParser(onEvent) {
    let buffer = "";
    const send = text => {
        if (text.trim()) onEvent({ event: "message", data: text.trim(), id: "" });
    };
    return {
        push(text) {
            const lines = (buffer + text).split("\n");
            buffer = lines.pop();
            lines.forEach(send);
        },
        end() {
            send(buffer);
        }
    };
}

function parseJSON(text) {
    try {
        return JSON.parse(text);
    } catch (parseError) {
        return null;
    }
}

function createParser(type, onEvent) {
    const withJSON = item => onEvent({ ...item, json: parseJSON(item.data) });
    if (type.includes("text/event-stream")) return createEventParser(withJSON);
    if (/ndjson|jsonl|json-seq/.test(type)) return createLineParser(withJSON);
    return { push: text => onEvent({ event: "message", data: text, id: "", json: null }) };
}

// Mengirim request dan memanggil onEvent({ event, data, id, json }) untuk setiap potongan yang
// datang: data = teks aslinya, json = hasil JSON.parse atau null (mis. penutup "[DONE]").
// datajson dikirim sebagai JSON dengan POST; null = GET tanpa body.
// options (semua opsional):
//   method   Bawaan "POST" kalau ada datajson, selain itu "GET".
//   headers  object header tambahan (token).
//   timeout  milidetik tanpa data sama sekali sebelum dibatalkan. Bawaan 60000; dihitung ulang
//            setiap ada data, jadi jawaban yang panjang tetap bisa selesai.
//   signal   AbortSignal untuk menghentikan (tombol "Berhenti").
// Mengembalikan Promise { status, data, headers, error } yang tidak pernah reject, selesai saat
// alirannya berakhir. Aliran utuh = status 2xx DAN error null: kalau koneksi putus di tengah jalan,
// status tetap 200 tetapi error "network", "timeout", "abort", atau "offline". data hanya terisi
// untuk status selain 2xx (badan galat dari server, JSON atau teks).
// error "callback" kalau onEvent sendiri melempar error; alirannya dihentikan.
export async function readStream(target_url, datajson, onEvent, options = {}) {
    const headers = new Headers(options.headers || {});
    if (!headers.has("Accept")) headers.set("Accept", "text/event-stream, application/x-ndjson, */*;q=0.5");
    const hasBody = datajson !== null && datajson !== undefined;
    if (hasBody && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

    const controller = new AbortController();
    let cause = null;
    const stop = reason => {
        cause = cause || reason;
        controller.abort();
    };
    const limit = Number(options.timeout) > 0 ? Number(options.timeout) : DEFAULT_IDLE_MS;
    let timer = null;
    const idle = () => {
        clearTimeout(timer);
        timer = setTimeout(stop, limit, "timeout");
    };
    const abort = () => stop("abort");
    if (options.signal) {
        if (options.signal.aborted) abort();
        else options.signal.addEventListener("abort", abort);
    }

    const result = { status: 0, data: null, headers: new Headers(), error: null };
    try {
        idle();
        const response = await fetch(target_url, {
            method: options.method || (hasBody ? "POST" : "GET"),
            headers,
            body: hasBody ? JSON.stringify(datajson) : undefined,
            signal: controller.signal
        });
        result.status = response.status;
        result.headers = response.headers;
        if (!response.ok) {
            const text = await response.text();
            result.data = parseJSON(text) ?? text;
            return result;
        }
        if (!response.body) return result;   // mis. 204

        const parser = createParser((response.headers.get("Content-Type") || "").toLowerCase(), item => {
            // Potongan yang sudah terlanjur diterima tidak diteruskan sesudah dihentikan.
            if (cause) return;
            try {
                onEvent(item);
            } catch (callbackError) {
                console.error(`readStream ${target_url}: onEvent gagal:`, callbackError);
                stop("callback");
            }
        });
        const reader = response.body.getReader();
        // stream: true menahan karakter UTF-8 yang terbelah di antara dua potongan.
        const decoder = new TextDecoder();
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            idle();
            const text = decoder.decode(value, { stream: true });
            if (text) parser.push(text);
        }
        const rest = decoder.decode();
        if (rest) parser.push(rest);
        if (parser.end) parser.end();
        result.error = cause;
    } catch (error) {
        result.error = cause || (navigator.onLine === false ? "offline" : "network");
        if (result.error !== "abort" && result.error !== "callback") {
            console.warn(`readStream ${target_url} gagal (${result.error}):`, error.message);
        }
    } finally {
        clearTimeout(timer);
        if (options.signal) options.signal.removeEventListener("abort", abort);
    }
    return result;
}

// Potongan teks jawaban dari satu kejadian JSON, untuk format OpenAI (Chat Completions dan
// Responses) dan yang kompatibel dengannya, Anthropic, Gemini, dan Ollama. "" kalau kejadian itu
// tidak membawa teks jawaban (pembuka, penutup, pemakaian token, penalaran model).
export function pickText(json) {
    if (!json || typeof json !== "object") return "";
    if (json.type === "response.output_text.delta") return json.delta || "";
    if (json.type === "content_block_delta") return json.delta?.text || "";
    if (Array.isArray(json.choices)) return json.choices[0]?.delta?.content || "";
    if (Array.isArray(json.candidates)) {
        return (json.candidates[0]?.content?.parts || []).filter(part => !part.thought).map(part => part.text || "").join("");
    }
    if (typeof json.message?.content === "string") return json.message.content;
    return typeof json.response === "string" ? json.response : "";
}

// Menulis jawaban yang mengalir ke dalam elemen id. Argumen dan hasilnya sama dengan readStream,
// ditambah text = seluruh teks yang diterima (juga kalau berhenti di tengah jalan).
// options tambahan:
//   pick    fungsi (json, item) => teks untuk format lain. Bawaan pickText, atau teks apa adanya
//           untuk kejadian yang bukan JSON (selain "[DONE]").
//   render  fungsi teks => HTML, mis. markdownToHTML dari markdown.js. Tanpa render, jawaban
//           dimasukkan sebagai teks biasa. Hasil render dipasang sebagai HTML: jawaban model tidak
//           bisa dipercaya, jadi pakai hanya perender yang aman.
//   onText  dipanggil dengan (teksLengkap, potongan) setiap ada teks baru.
// Galat yang dikirim server di tengah aliran (mis. model kelebihan beban) menghasilkan error
// "stream" dengan data = kejadian galatnya.
// Elemen diberi aria-busy selama mengalir; beri aria-live="polite" di HTML supaya pembaca layar
// membacakan jawabannya sekali, saat selesai.
export async function streamText(id, target_url, datajson, options = {}) {
    const element = document.getElementById(id);
    if (!element) {
        console.warn(`Elemen dengan ID "${id}" tidak ditemukan.`);
        return { status: 0, data: null, headers: new Headers(), error: "element", text: "" };
    }
    let text = "";
    let failed = null;
    let frame = 0;
    const paint = () => {
        frame = 0;
        if (options.render) element.innerHTML = options.render(text);
        else element.textContent = text;
    };
    element.setAttribute("aria-busy", "true");
    element.textContent = "";
    const result = await readStream(target_url, datajson, item => {
        if (item.json?.error || item.event === "error") {
            failed = failed || item.json || item.data;
            return;
        }
        let piece;
        if (options.pick) piece = options.pick(item.json, item);
        else if (item.json !== null && typeof item.json === "object") piece = pickText(item.json);
        else piece = item.data === "[DONE]" ? "" : item.data;
        if (!piece) return;
        text += piece;
        // Paling banyak satu kali gambar per frame, secepat apa pun potongannya datang.
        if (!frame) frame = requestAnimationFrame(paint);
        if (options.onText) options.onText(text, piece);
    }, options);
    cancelAnimationFrame(frame);
    let error = result.error;
    try {
        paint();
    } catch (renderError) {
        console.error("streamText: render gagal:", renderError);
        error = error || "callback";
    }
    element.removeAttribute("aria-busy");
    return failed && !error ? { ...result, data: failed, error: "stream", text } : { ...result, error, text };
}
