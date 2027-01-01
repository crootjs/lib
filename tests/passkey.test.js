import { describe, test, assert, wait } from "./runner.js";
import { loginPasskey, passkeySupport, registerPasskey } from "../passkey.js";

const bytes = (...values) => new Uint8Array(values).buffer;
const text = buffer => String.fromCharCode(...new Uint8Array(buffer));

// Mengganti fetch dan navigator.credentials; alur dengan authenticator sungguhan diuji terpisah.
function mock({ replies, create, get }) {
    const originalFetch = window.fetch;
    const calls = [];
    window.fetch = async (url, init) => {
        if (init.signal.aborted) throw new DOMException("batal", "AbortError");
        calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
        const { status = 200, data } = replies.shift();
        return new Response(JSON.stringify(data), { status });
    };
    const hadType = window.PublicKeyCredential;
    if (!hadType) window.PublicKeyCredential = function PublicKeyCredential() {};
    Object.defineProperty(navigator, "credentials", { configurable: true, value: { create, get } });
    return {
        calls,
        restore() {
            window.fetch = originalFetch;
            delete navigator.credentials;
            if (!hadType) delete window.PublicKeyCredential;
        }
    };
}

const CREATE = {
    publicKey: {
        challenge: "-_8", rp: { id: "localhost", name: "Uji" }, user: { id: "dTE", name: "ani", displayName: "Ani" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }], excludeCredentials: [{ type: "public-key", id: "AQI" }]
    },
    sesi: "s-1"
};
const attestation = {
    id: "AQID", rawId: bytes(1, 2, 3), type: "public-key", authenticatorAttachment: "platform",
    response: { clientDataJSON: bytes(255, 254), attestationObject: bytes(9), getTransports: () => ["internal"] },
    getClientExtensionResults: () => ({ prf: { results: { first: bytes(251, 255) } } })
};

describe("passkey.js", () => {
    test("registerPasskey: base64url dua arah, header sesi, hasil verifikasi", async () => {
        let received;
        const fake = mock({
            replies: [{ data: CREATE }, { data: { ok: true } }],
            create: async query => { received = query.publicKey; return attestation; }
        });
        let viaCallback;
        const result = await registerPasskey("https://api.test/mulai", "https://api.test/selesai", value => { viaCallback = value; }, {
            data: { nama: "ani" }, headers: { login: "token" }, verifyHeaders: data => ({ "X-Sesi": data.sesi })
        });
        fake.restore();
        assert.deepEqual([...received.challenge], [251, 255]);
        assert.equal(text(received.user.id), "u1");
        assert.deepEqual([...received.excludeCredentials[0].id], [1, 2]);
        assert.deepEqual(fake.calls[0].body, { nama: "ani" });
        assert.deepEqual(fake.calls[1].body, {
            id: "AQID", rawId: "AQID", type: "public-key",
            response: { clientDataJSON: "__4", attestationObject: "CQ", transports: ["internal"] },
            clientExtensionResults: { prf: { results: { first: "-_8" } } },
            authenticatorAttachment: "platform"
        });
        assert.equal(fake.calls[0].headers.get("X-Sesi"), null);
        assert.equal(fake.calls[1].headers.get("X-Sesi"), "s-1");
        assert.equal(fake.calls[1].headers.get("login"), "token");
        assert.deepEqual([result.status, result.step, result.error, result.data.ok], [200, "verify", null, true]);
        assert.equal(viaCallback, result);
    });

    test("registerPasskey: field Level 3 (authenticatorData, publicKey) kalau browser menyediakannya", async () => {
        const response = { ...attestation.response, getAuthenticatorData: () => bytes(7), getPublicKeyAlgorithm: () => -7 };
        for (const [publicKey, expected] of [[bytes(8), "CA"], [null, undefined]]) {
            const fake = mock({
                replies: [{ data: CREATE }, { data: {} }],
                create: async () => ({ ...attestation, response: { ...response, getPublicKey: () => publicKey } })
            });
            await registerPasskey("https://api.test/mulai", "https://api.test/selesai", null);
            fake.restore();
            const sent = fake.calls[1].body.response;
            assert.deepEqual([sent.authenticatorData, sent.publicKeyAlgorithm, sent.publicKey], ["Bw", -7, expected]);
        }
    });

    test("loginPasskey: opsi tanpa pembungkus publicKey, userHandle", async () => {
        const fake = mock({
            replies: [{ data: { challenge: "AA", rpId: "localhost", allowCredentials: [] } }, { status: 401, data: { pesan: "ditolak" } }],
            get: async query => {
                assert.equal("mediation" in query, false);
                return {
                    id: "AQ", rawId: bytes(1), type: "public-key",
                    response: { clientDataJSON: bytes(1), authenticatorData: bytes(2), signature: bytes(3), userHandle: bytes(117, 49) },
                    getClientExtensionResults: () => ({})
                };
            }
        });
        const result = await loginPasskey("/a", "/b", null);
        fake.restore();
        assert.deepEqual(fake.calls[1].body.response, { clientDataJSON: "AQ", authenticatorData: "Ag", signature: "Aw", userHandle: "dTE" });
        assert.deepEqual([result.status, result.step, result.data.pesan], [401, "verify", "ditolak"]);
    });

    test("kegagalan browser diberi nama, server yang menolak di langkah pertama diteruskan", async () => {
        const names = { NotAllowedError: "cancelled", InvalidStateError: "exists", SecurityError: "domain", NotSupportedError: "unsupported", UnknownError: "failed" };
        for (const [name, expected] of Object.entries(names)) {
            const fake = mock({ replies: [{ data: CREATE }], create: async () => { throw new DOMException("uji", name); } });
            const result = await registerPasskey("/a", "/b", null);
            fake.restore();
            assert.deepEqual([result.error, result.step, result.status], [expected, "browser", 0]);
        }
        const fake = mock({ replies: [{ status: 403, data: { pesan: "belum masuk" } }], create: async () => { throw new Error("tidak boleh dipanggil"); } });
        const result = await registerPasskey("/a", "/b", null);
        fake.restore();
        assert.deepEqual([result.status, result.step], [403, "options"]);
    });

    test("autofill menunggu, dan dibatalkan begitu pengguna menekan tombol masuk", async () => {
        const options = { challenge: "AA" };
        const seen = [];
        const fake = mock({
            replies: [{ data: options }, { data: options }],
            get: query => {
                seen.push(query.mediation);
                if (query.mediation !== "conditional") return Promise.reject(new DOMException("uji", "NotAllowedError"));
                return new Promise((resolve, reject) => {
                    query.signal.addEventListener("abort", () => reject(new DOMException("uji", "AbortError")));
                });
            }
        });
        const waiting = loginPasskey("/a", "/b", null, { autofill: true });
        await wait(20);
        const clicked = await loginPasskey("/a", "/b", null);
        assert.equal((await waiting).error, "abort");
        assert.equal(clicked.error, "cancelled");
        fake.restore();
        assert.deepEqual(seen, ["conditional", undefined]);
    });

    test("passkeySupport mengembalikan tiga boolean", async () => {
        const support = await passkeySupport();
        assert.deepEqual(Object.values(support).map(value => typeof value), ["boolean", "boolean", "boolean"]);
    });
});
