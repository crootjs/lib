import { describe, test, assert, wait, nextFrame } from "./runner.js";
import { initCombobox } from "../combobox.js";
import { handleForm } from "../form.js";

const KOTA = ["Bandung", "Bandung Barat", "Cimahi", "Garut", "Çiçékan", "Sumedang"];

function makeForm(select) {
    document.getElementById("uji-combobox")?.remove();
    const form = document.createElement("form");
    form.id = "uji-combobox";
    form.innerHTML = select;
    document.body.append(form);
    return form;
}

const kota = (attributes = "", first = '<option value="">Pilih kota</option>') =>
    makeForm(`<label for="kota">Kota</label><select id="kota" name="kota" ${attributes}>${first}${KOTA.map((nama, i) => `<option value="k${i}">${nama}</option>`).join("")}</select>`);
const labels = form => [...form.querySelectorAll('[role="option"]')].map(option => option.textContent);
const press = (input, key, more = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
    input.dispatchEvent(event);
    return event;
};
function type(input, text) {
    input.focus();
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
}
const activeText = input => document.getElementById(input.getAttribute("aria-activedescendant"))?.textContent;

describe("combobox.js", () => {
    test("pola ARIA: role, label, placeholder dari option kosong, dibuka dan ditutup", () => {
        const form = kota();
        const box = initCombobox("kota");
        const { input } = box;
        assert.equal(input.getAttribute("role"), "combobox");
        assert.equal(document.getElementById(input.getAttribute("aria-labelledby")).textContent, "Kota");
        assert.equal(input.placeholder, "Pilih kota");
        assert.equal(input.getAttribute("aria-expanded"), "false");
        box.open();
        assert.equal(input.getAttribute("aria-expanded"), "true");
        const list = document.getElementById(input.getAttribute("aria-controls"));
        assert.equal(list.getAttribute("role"), "listbox");
        assert.deepEqual(labels(form), KOTA, "option kosong tidak ikut");
        press(input, "Escape");
        assert.equal(input.getAttribute("aria-expanded"), "false");
        assert.ok(list.parentElement.hidden);
        form.remove();
    });

    test("mencari tanpa membedakan huruf besar dan aksen; Enter memilih dan memicu change", () => {
        const form = kota();
        const { input } = initCombobox("kota");
        const select = document.getElementById("kota");
        const events = [];
        form.addEventListener("input", event => events.push("input:" + event.target.id));
        form.addEventListener("change", event => events.push("change:" + event.target.id));
        type(input, "BARAT band");
        assert.deepEqual(events, [], "ketikan di kotak cari tidak sampai ke form");
        return wait(300).then(() => {
            assert.deepEqual(labels(form), ["Bandung Barat"], "semua kata, urutan bebas");
            const enter = press(input, "Enter");
            assert.ok(enter.defaultPrevented, "Enter tidak mengirim form");
            assert.equal(select.value, "k1");
            assert.equal(input.value, "Bandung Barat");
            assert.deepEqual(events, ["input:kota", "change:kota"]);
            assert.equal(new FormData(form).get("kota"), "k1");
            type(input, "cicek");
            return wait(300);
        }).then(() => {
            assert.deepEqual(labels(form), ["Çiçékan"]);
            input.blur();
            assert.equal(input.value, "Bandung Barat", "ketikan yang tidak jadi dipilih dibuang");
            assert.ok(!press(input, "Enter").defaultPrevented, "saat tertutup, Enter milik form");
            form.remove();
        });
    });

    test("panah berputar, melewati yang disabled, dan mulai dari pilihan sekarang", () => {
        const form = kota();
        const select = document.getElementById("kota");
        select.options[3].disabled = true;   // Cimahi
        select.value = "k1";
        const { input } = initCombobox("kota");
        press(input, "ArrowDown");
        assert.equal(activeText(input), "Bandung Barat");
        press(input, "ArrowDown");
        assert.equal(activeText(input), "Garut", "Cimahi dilewati");
        press(input, "PageDown");
        assert.equal(activeText(input), "Sumedang");
        press(input, "ArrowDown");
        assert.equal(activeText(input), "Bandung", "berputar");
        form.querySelectorAll('[role="option"]')[2].click();
        assert.equal(select.value, "k1", "pilihan disabled tidak bisa diklik");
        form.remove();
    });

    test("tombol kosongkan hanya kalau ada option kosong dan tidak required", () => {
        let form = kota();
        const select = () => document.getElementById("kota");
        select().value = "k0";
        initCombobox("kota");
        const clear = form.querySelector(".crootjs-combobox-field button");
        assert.ok(!clear.hidden);
        clear.click();
        assert.equal(select().value, "");
        assert.ok(clear.hidden);
        form = kota("required");
        select().value = "k0";
        initCombobox("kota");
        assert.ok(form.querySelector(".crootjs-combobox-field button").hidden);
        form.remove();
    });

    test("pilihan ganda: terpilih tampil sebagai daftar, bisa dihapus, Backspace", () => {
        const form = kota("multiple", "");
        const { input, open } = initCombobox("kota");
        open();
        const options = form.querySelectorAll('[role="option"]');
        options[0].click();
        options[3].click();
        assert.equal(input.getAttribute("aria-expanded"), "true", "tetap terbuka");
        assert.equal(form.querySelector(".crootjs-combobox-field button").offsetWidth, 0, "tanpa tombol kosongkan");
        const popup = form.querySelector(".crootjs-combobox-list").getBoundingClientRect();
        const box = input.getBoundingClientRect();
        assert.ok(popup.top >= box.bottom || popup.bottom <= box.top, "daftar tidak menutupi kotak setelah labelnya bertambah");
        assert.deepEqual(new FormData(form).getAll("kota"), ["k0", "k3"]);
        assert.deepEqual([...form.querySelectorAll('[aria-selected="true"]')].map(option => option.textContent), ["Bandung", "Garut"]);
        const remove = form.querySelector(".crootjs-combobox-chips button");
        assert.equal(remove.getAttribute("aria-label"), "Hapus Bandung");
        remove.click();
        assert.deepEqual(new FormData(form).getAll("kota"), ["k3"]);
        press(input, "Backspace");
        assert.deepEqual(new FormData(form).getAll("kota"), []);
        form.remove();
    });

    test("optgroup, batas jumlah, dan option yang ditambah belakangan", async () => {
        const form = makeForm('<select id="kota" aria-label="Kota"><optgroup label="Jawa Barat"><option>Garut</option></optgroup><optgroup label="Bali"><option>Ubud</option></optgroup></select>');
        const box = initCombobox("kota", { limit: 3 });
        assert.equal(box.input.getAttribute("aria-label"), "Kota");
        box.open();
        const groups = [...form.querySelectorAll('[role="group"]')];
        assert.deepEqual(groups.map(group => document.getElementById(group.getAttribute("aria-labelledby")).textContent), ["Jawa Barat", "Bali"]);
        const select = document.getElementById("kota");
        for (let i = 0; i < 5; i++) select.append(new Option("Kota " + i));
        await nextFrame();
        assert.equal(labels(form).length, 3);
        assert.equal(form.querySelector(".crootjs-combobox-note").textContent, "Menampilkan 3 dari 7. Ketik untuk mempersempit.");
        form.remove();
    });

    test("source: menunggu ketikan, membatalkan yang lama, menambah option terpilih", async () => {
        const form = kota("", '<option value="">Cari</option>');
        const calls = [];
        const { input, open } = initCombobox("kota", {
            delay: 20, minLength: 2,
            source: async (query, { signal }) => {
                calls.push({ query, signal });
                await wait(query === "la" ? 120 : 10);
                return query === "xx" ? null : [{ value: 7, label: "Hasil " + query }];
            }
        });
        const note = form.querySelector(".crootjs-combobox-note");
        open();
        assert.equal(note.textContent, "Ketik minimal 2 huruf.");
        type(input, "la");
        await wait(40);
        type(input, "lag");
        assert.ok(calls[0].signal.aborted, "permintaan lama dibatalkan");
        await wait(180);
        assert.deepEqual(calls.map(call => call.query), ["la", "lag"]);
        assert.deepEqual(labels(form), ["Hasil lag"], "jawaban lama yang datang terlambat dibuang");
        press(input, "Enter");
        const select = document.getElementById("kota");
        assert.equal(select.value, "7");
        assert.equal(input.value, "Hasil lag");
        type(input, "xx");
        await wait(80);
        assert.equal(note.textContent, "Pilihan gagal dimuat.");
        form.remove();
    });

    test("form.js: pesan galat tampil di bawah kotak, fokus ke kotak, lalu hilang; reset", async () => {
        const form = kota("required");
        const { input } = initCombobox("kota");
        const handle = handleForm("uji-combobox", () => {});
        assert.equal(handle.validate(), false);
        assert.equal(document.activeElement, input);
        await nextFrame();
        assert.equal(input.getAttribute("aria-invalid"), "true");
        const error = document.getElementById(input.getAttribute("aria-describedby"));
        assert.equal(error.textContent, "Wajib diisi.");
        assert.ok(error.getBoundingClientRect().top >= input.getBoundingClientRect().bottom - 1, "di bawah kotak");
        form.requestSubmit();
        type(input, "garut");
        await wait(300);
        press(input, "Enter");
        await nextFrame();
        assert.equal(input.hasAttribute("aria-invalid"), false, "pesan hilang sesudah memilih");
        form.reset();
        await wait(20);
        assert.equal(input.value, "");
        form.remove();
    });

    test("daftar tampil di atas kalau ruang di bawah sempit, dan remove() mengembalikan <select>", () => {
        const form = kota();
        form.style.cssText = "position:fixed;bottom:0;left:0;width:240px";
        const box = initCombobox("kota");
        box.open();
        const popup = form.querySelector(".crootjs-combobox-list").getBoundingClientRect();
        assert.ok(popup.bottom <= box.input.getBoundingClientRect().top, "di atas kotak");
        assert.ok(popup.top >= 0, "tidak keluar layar");
        box.remove();
        const select = document.getElementById("kota");
        assert.equal(form.querySelector(".crootjs-combobox"), null);
        assert.ok(!select.hasAttribute("aria-hidden") && !select.hasAttribute("tabindex") && select.offsetHeight > 10);
        assert.equal(initCombobox("tidak-ada"), null);
        form.remove();
    });
});
