// Masuk tanpa kata sandi dengan passkey (WebAuthn): sidik jari, wajah, atau PIN perangkat.
// Modul ini mengurus sisi browser: mengubah JSON dari server menjadi bentuk yang diminta browser,
// memanggilnya, dan mengirim hasilnya kembali. Pemeriksaan tanda tangan WAJIB di server (mis.
// go-webauthn, SimpleWebAuthn, py_webauthn); tanpa itu passkey tidak mengamankan apa pun.
import { postJSON } from "./api.js";

const toBytes = text => {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binary, char => char.charCodeAt(0));
};

function toBase64url(buffer) {
    let binary = "";
    for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Pengubahan ditulis sendiri, bukan parseCreationOptionsFromJSON()/toJSON() bawaan browser: yang
// bawaan baru ada di semua browser sejak 2025, dan kredensial dari ekstensi pengelola kata sandi
// tidak selalu punya toJSON().
function decodeOptions(json) {
    const list = items => items && items.map(item => ({ ...item, id: toBytes(item.id) }));
    const options = { ...json, challenge: toBytes(json.challenge) };
    if (json.user) options.user = { ...json.user, id: toBytes(json.user.id) };
    if (json.excludeCredentials) options.excludeCredentials = list(json.excludeCredentials);
    if (json.allowCredentials) options.allowCredentials = list(json.allowCredentials);
    return options;
}

// Hasil ekstensi (mis. prf) bisa memuat ArrayBuffer di kedalaman mana pun.
function encodeBuffers(value) {
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
        return toBase64url(value instanceof ArrayBuffer ? value : value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    }
    if (Array.isArray(value)) return value.map(encodeBuffers);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeBuffers(item)]));
    return value;
}

// RegistrationResponseJSON / AuthenticationResponseJSON dari standar WebAuthn Level 3.
function encodeCredential(credential) {
    const source = credential.response;
    const response = { clientDataJSON: toBase64url(source.clientDataJSON) };
    if (source.attestationObject) {
        response.attestationObject = toBase64url(source.attestationObject);
        response.transports = source.getTransports ? source.getTransports() : [];
        // Bagian dari Level 3, tetapi browser lama dan sebagian ekstensi pengelola kata sandi tidak
        // punya method-nya. Server bisa membacanya sendiri dari attestationObject.
        if (source.getAuthenticatorData) {
            response.authenticatorData = toBase64url(source.getAuthenticatorData());
            response.publicKeyAlgorithm = source.getPublicKeyAlgorithm();
            const publicKey = source.getPublicKey();   // null untuk algoritma yang tidak dikenal browser
            if (publicKey) response.publicKey = toBase64url(publicKey);
        }
    } else {
        response.authenticatorData = toBase64url(source.authenticatorData);
        response.signature = toBase64url(source.signature);
        if (source.userHandle) response.userHandle = toBase64url(source.userHandle);
    }
    const json = {
        id: credential.id,
        rawId: toBase64url(credential.rawId),
        type: credential.type,
        response,
        clientExtensionResults: encodeBuffers(credential.getClientExtensionResults())
    };
    if (credential.authenticatorAttachment) json.authenticatorAttachment = credential.authenticatorAttachment;
    return json;
}

const supported = () => typeof PublicKeyCredential === "function" && Boolean(navigator.credentials);

// Yang bisa dilakukan browser ini, untuk memutuskan tombol mana yang ditampilkan:
//   supported  passkey bisa dipakai sama sekali (butuh https atau localhost).
//   platform   perangkat ini sendiri bisa menyimpan passkey (sidik jari, wajah, PIN).
//   autofill   passkey bisa ditawarkan di saran isian otomatis (loginPasskey dengan autofill).
export async function passkeySupport() {
    if (!supported()) return { supported: false, platform: false, autofill: false };
    const ask = async name => {
        try {
            return Boolean(await PublicKeyCredential[name]?.());
        } catch (error) {
            return false;
        }
    };
    const [platform, autofill] = await Promise.all([
        ask("isUserVerifyingPlatformAuthenticatorAvailable"),
        ask("isConditionalMediationAvailable")
    ]);
    return { supported: true, platform, autofill };
}

// Browser hanya mengizinkan satu permintaan WebAuthn pada satu waktu. Permintaan autofill menunggu
// selama halaman terbuka, jadi harus dibatalkan dulu saat pengguna menekan tombol.
let pending = null;

function reason(error, controller) {
    if (controller.signal.aborted) return "abort";
    return {
        NotAllowedError: "cancelled",       // ditutup pengguna atau kehabisan waktu; browser tidak membedakan
        InvalidStateError: "exists",        // perangkat ini sudah punya passkey untuk akun itu
        SecurityError: "domain",            // rpId dari server tidak cocok dengan alamat halaman
        NotSupportedError: "unsupported"    // tidak ada algoritma atau jenis perangkat yang cocok
    }[error.name] || "failed";
}

async function ceremony(kind, optionsUrl, verifyUrl, responseFunction, options) {
    const respond = result => {
        if (typeof responseFunction === "function") responseFunction(result);
        return result;
    };
    const fail = (step, error) => respond({ status: 0, data: null, headers: new Headers(), error, step });
    if (!supported()) return fail("browser", "unsupported");

    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    const abort = () => controller.abort();
    if (options.signal) {
        if (options.signal.aborted) abort();
        else options.signal.addEventListener("abort", abort);
    }
    const request = { headers: options.headers, timeout: options.timeout, signal: controller.signal };
    try {
        const start = await postJSON(optionsUrl, options.data ?? {}, null, request);
        if (start.status < 200 || start.status > 299) return respond({ ...start, step: "options" });
        // go-webauthn membungkus opsinya dalam { publicKey }; library lain mengirimnya langsung.
        const json = start.data?.publicKey ?? start.data;

        let credential;
        try {
            const publicKey = decodeOptions(json);
            const query = { publicKey, signal: controller.signal };
            if (kind === "get" && options.autofill) query.mediation = "conditional";
            credential = await navigator.credentials[kind](query);
        } catch (error) {
            const cause = reason(error, controller);
            if (cause === "failed" || cause === "domain") console.warn(`Passkey gagal (${cause}):`, error);
            return fail("browser", cause);
        }
        if (!credential) return fail("browser", "cancelled");

        // Server perlu tahu challenge mana yang dijawab. Kalau tidak lewat cookie, verifyHeaders
        // meneruskan pengenal sesi dari jawaban pertama.
        const extra = options.verifyHeaders ? options.verifyHeaders(start.data, start.headers) : {};
        const headers = new Headers(options.headers || {});
        new Headers(extra).forEach((value, key) => headers.set(key, value));
        const end = await postJSON(verifyUrl, encodeCredential(credential), null, { ...request, headers });
        return respond({ ...end, step: "verify" });
    } finally {
        if (options.signal) options.signal.removeEventListener("abort", abort);
        if (pending === controller) pending = null;
    }
}

// Mendaftarkan passkey baru untuk pengguna yang sudah masuk (atau sedang mendaftar).
// 1. POST optionsUrl (isi: options.data) -> PublicKeyCredentialCreationOptionsJSON dari server
// 2. browser meminta sidik jari/wajah/PIN dan membuat passkey
// 3. POST verifyUrl dengan hasilnya -> jawaban server
// Panggil dari klik tombol; Safari menolak tanpa tindakan pengguna.
// options (semua opsional):
//   data           object untuk request pertama, misalnya { username }.
//   headers        header untuk kedua request (token).
//   verifyHeaders  fungsi (dataOpsi, headersOpsi) => object header tambahan untuk request kedua,
//                  misalnya pengenal sesi kalau server tidak memakai cookie.
//   timeout        milidetik per request ke server (bukan lama pengguna menjawab). Bawaan 15000.
//   signal         AbortSignal untuk membatalkan.
// Mengembalikan Promise yang tidak pernah reject dan memanggil responseFunction (boleh null)
// dengan { status, data, headers, error, step }. Berhasil = step "verify" dan status 2xx.
//   step   langkah terakhir: "options", "browser", atau "verify".
//   error  di step "browser": "cancelled" (ditutup atau kehabisan waktu), "exists" (perangkat ini
//          sudah terdaftar), "unsupported", "domain" (rpId tidak cocok), "abort", "failed";
//          di step lain sama dengan api.js.
export function registerPasskey(optionsUrl, verifyUrl, responseFunction, options = {}) {
    return ceremony("create", optionsUrl, verifyUrl, responseFunction, options);
}

// Masuk dengan passkey. Langkah, options, dan hasilnya sama dengan registerPasskey, ditambah:
//   autofill  true = tidak membuka dialog, tetapi menawarkan passkey di saran isian otomatis
//             <input autocomplete="username webauthn">. Panggil sekali saat halaman dibuka, kalau
//             passkeySupport().autofill true. Promise-nya menunggu sampai pengguna memilih, dan
//             berakhir dengan error "abort" begitu loginPasskey/registerPasskey lain dipanggil.
export function loginPasskey(optionsUrl, verifyUrl, responseFunction, options = {}) {
    return ceremony("get", optionsUrl, verifyUrl, responseFunction, options);
}
