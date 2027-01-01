// Pilihan yang bisa dicari: <select> biasa ditambah kotak ketik, dengan pola combobox ARIA 1.2.
// Pengganti Select2/Choices tanpa jQuery. <select>-nya tetap ada di form dan tetap memegang
// nilainya, jadi submit, serializeForm, form.js, dan onChange berjalan seperti biasa, dan tanpa
// JavaScript halamannya masih memakai <select> aslinya.

const TEXTS = {
    placeholder: "Ketik untuk mencari",
    empty: "Tidak ada yang cocok.",
    loading: "Mencari…",
    error: "Pilihan gagal dimuat.",
    minLength: n => `Ketik minimal ${n} huruf.`,
    more: (shown, total) => `Menampilkan ${shown} dari ${total.toLocaleString("id-ID")}. Ketik untuk mempersempit.`,
    count: n => `${n.toLocaleString("id-ID")} pilihan.`,
    clear: "Kosongkan pilihan",
    remove: label => `Hapus ${label}`,
    selected: "Terpilih"
};

const boxes = new WeakMap();
let counter = 0;

function injectStyles() {
    if (document.getElementById("crootjs-combobox-style")) return;
    const style = document.createElement("style");
    style.id = "crootjs-combobox-style";
    // Daftar memakai popover (lapisan teratas), supaya tidak terpotong wadah ber-overflow, tabel
    // yang bisa digulir, atau <dialog>. Ukuran sentuh pilihan mengikuti croot.css (2,5rem).
    style.textContent = `
.crootjs-combobox { position: relative; }
.crootjs-combobox-field { position: relative; }
.crootjs-combobox-field input { box-sizing: border-box; width: 100%; padding-right: 2.25rem; text-overflow: ellipsis; }
.crootjs-combobox-clearable input { padding-right: 4.25rem; }
.crootjs-combobox-field::after { content: ""; position: absolute; right: 0.95rem; top: 50%; width: 0.45rem; height: 0.45rem; margin-top: -0.35rem; border: solid var(--croot-muted, #64748b); border-width: 0 2px 2px 0; transform: rotate(45deg); pointer-events: none; }
.crootjs-combobox-field button { position: absolute; right: 2rem; top: 50%; width: 2rem; height: 2rem; min-height: 0; margin: -1rem 0 0; padding: 0; border: 0; background: none; color: var(--croot-muted, #64748b); font: inherit; font-size: 1.25rem; line-height: 1; cursor: pointer; }
.crootjs-combobox-field button[hidden] { display: none; }
.crootjs-combobox-chips { display: flex; flex-wrap: wrap; gap: 0.35rem; margin: 0 0 0.35rem; padding: 0; list-style: none; }
.crootjs-combobox-chips:empty { display: none; }
.crootjs-combobox-chips li { display: inline-flex; align-items: center; max-width: 100%; margin: 0; padding-left: 0.6rem; border: 1px solid var(--croot-border, #d4dbe3); border-radius: var(--croot-radius, 8px); background: var(--croot-surface, #ffffff); font-weight: 400; overflow-wrap: anywhere; }
.crootjs-combobox-chips button { flex: none; width: 2rem; height: 2rem; min-height: 0; margin: 0; padding: 0; border: 0; background: none; color: var(--croot-muted, #64748b); font: inherit; font-size: 1.1rem; line-height: 1; cursor: pointer; }
.crootjs-combobox-list { box-sizing: border-box; position: fixed; inset: auto; margin: 0; padding: 0.25rem; overflow-y: auto; overscroll-behavior: contain; border: 1px solid var(--croot-border, #d4dbe3); border-radius: var(--croot-radius, 8px); background: var(--croot-surface, #ffffff); color: var(--croot-text, #1e293b); box-shadow: 0 4px 16px rgba(0, 0, 0, 0.15); font-weight: 400; text-align: left; z-index: 1000; }
.crootjs-combobox-list[hidden] { display: none; }
.crootjs-combobox-list ul { margin: 0; padding: 0; list-style: none; }
.crootjs-combobox-option { display: flex; align-items: center; box-sizing: border-box; min-height: 2.5rem; margin: 0; padding: 0.4rem 0.6rem 0.4rem 1.75rem; border-radius: calc(var(--croot-radius, 8px) / 2); cursor: pointer; overflow-wrap: anywhere; position: relative; }
.crootjs-combobox-option[aria-selected="true"] { font-weight: 600; }
.crootjs-combobox-option[aria-selected="true"]::before { content: ""; position: absolute; left: 0.7rem; width: 0.3rem; height: 0.65rem; margin-top: -0.2rem; border: solid var(--croot-accent, #15803d); border-width: 0 2px 2px 0; transform: rotate(45deg); }
.crootjs-combobox-option[aria-disabled="true"] { color: var(--croot-muted, #64748b); cursor: not-allowed; }
.crootjs-combobox-active { background: color-mix(in srgb, var(--croot-text, #1e293b) 10%, transparent); outline: 2px solid var(--croot-focus, #2563eb); outline-offset: -2px; }
.crootjs-combobox-group { padding: 0.5rem 0.6rem 0.2rem; color: var(--croot-muted, #64748b); font-size: 0.85em; font-weight: 600; }
.crootjs-combobox-note { margin: 0; padding: 0.5rem 0.6rem; color: var(--croot-muted, #64748b); font-size: 0.9em; }
.crootjs-combobox-note:empty { display: none; }
.crootjs-combobox-hidden { position: absolute !important; width: 1px !important; height: 1px !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`;
    const previous = [...document.head.querySelectorAll('style[id^="crootjs-"]')].pop();
    if (previous) previous.after(style);
    else document.head.prepend(style);
}

// "Çiçék" cocok dengan "cicek": huruf besar/kecil dan aksen diabaikan.
const fold = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("id");

function node(tag, className, parent, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    if (parent) parent.append(element);
    return element;
}

// Mengubah <select id="..."> menjadi pilihan yang bisa dicari. <select multiple> menjadi pilihan
// ganda dengan daftar terpilih yang bisa dihapus satu per satu. <option value=""> dianggap
// "belum memilih": teksnya menjadi placeholder, dan (kalau select tidak required) ada tombol
// untuk mengosongkan. <optgroup>, disabled, dan required ikut berlaku.
// options (semua opsional):
//   source     fungsi async (query, { signal }) => [{ value, label, group, disabled }] untuk pilihan
//              dari server, atau null kalau gagal. Yang dipilih ditambahkan sebagai <option>.
//              signal dibatalkan begitu pengguna mengetik lagi; teruskan ke getJSON.
//   minLength  jumlah huruf sebelum source dipanggil. Bawaan 1; 0 = langsung saat dibuka.
//   delay      milidetik menunggu ketikan berhenti sebelum source dipanggil. Bawaan 250.
//   limit      jumlah pilihan yang digambar sekaligus. Bawaan 100; sisanya dicapai dengan mengetik.
//   placeholder  teks placeholder, menggantikan teks <option value="">.
//   texts      object pengganti teks bawaan (lihat docs).
// Pilihan pengguna memicu event input dan change di <select>. Setelah mengubah select.value lewat
// kode, panggil refresh(). Mengembalikan { input, open(), close(), refresh(), remove() }, atau null
// kalau <select>-nya tidak ada.
export function initCombobox(id, options = {}) {
    const select = document.getElementById(id);
    if (!select || select.tagName !== "SELECT") {
        console.warn(`<select> dengan ID "${id}" tidak ditemukan.`);
        return null;
    }
    boxes.get(select)?.remove();
    injectStyles();

    const texts = { ...TEXTS, ...options.texts };
    const source = typeof options.source === "function" ? options.source : null;
    const minLength = options.minLength ?? 1;
    const limit = options.limit ?? 100;
    const multiple = select.multiple;
    const base = `crootjs-combobox-${++counter}`;

    const root = node("div", "crootjs-combobox");
    const chips = multiple ? node("ul", "crootjs-combobox-chips", root) : null;
    if (chips) chips.setAttribute("aria-label", texts.selected);
    const field = node("div", "crootjs-combobox-field", root);
    const input = node("input", "", field);
    input.type = "text";
    input.id = `${base}-input`;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("autocapitalize", "none");
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("aria-controls", `${base}-list`);
    const clear = node("button", "", field, "×");
    clear.type = "button";
    clear.hidden = true;
    clear.setAttribute("aria-label", texts.clear);

    const popup = node("div", "crootjs-combobox-list", root);
    popup.hidden = true;
    const list = node("ul", "", popup);
    list.id = `${base}-list`;
    list.setAttribute("role", "listbox");
    if (multiple) list.setAttribute("aria-multiselectable", "true");
    const note = node("p", "crootjs-combobox-note", popup);
    const status = node("div", "crootjs-combobox-hidden", root);
    status.setAttribute("role", "status");

    // Nama untuk pembaca layar dari label milik <select>.
    const names = [...select.labels].map((label, i) => {
        if (!label.id) label.id = `${base}-label-${i}`;
        return label.id;
    });
    const labelledby = select.getAttribute("aria-labelledby") || names.join(" ");
    for (const target of [input, list]) {
        if (labelledby) target.setAttribute("aria-labelledby", labelledby);
        else target.setAttribute("aria-label", select.getAttribute("aria-label") || select.name || id);
    }

    let items = [];         // pilihan yang sedang digambar: { value, label, disabled, element }
    let active = -1;
    let isOpen = false;
    let query = "";         // kosong sampai pengguna mengetik, walau input berisi label terpilih
    let request = null;
    let timer = null;
    let statusTimer = null;

    const emptyOption = () => [...select.options].find(option => option.value === "");
    const chosen = () => [...select.selectedOptions].filter(option => option.value !== "");
    const isSelected = value => chosen().some(option => option.value === value);

    // Keadaan <select> (nilai, disabled, pesan galat dari form.js) ditampilkan di input.
    function sync() {
        const current = chosen();
        const placeholder = options.placeholder ?? (emptyOption()?.textContent.trim() || texts.placeholder);
        input.placeholder = multiple && current.length ? "" : placeholder;
        input.disabled = select.disabled;
        for (const name of ["aria-invalid", "aria-describedby"]) {
            if (select.hasAttribute(name)) input.setAttribute(name, select.getAttribute(name));
            else input.removeAttribute(name);
        }
        if (select.required) input.setAttribute("aria-required", "true");
        else input.removeAttribute("aria-required");
        if (!multiple) {
            if (!query) input.value = current[0]?.textContent.trim() || "";
            clear.hidden = !current.length || !emptyOption() || select.required || select.disabled;
            root.classList.toggle("crootjs-combobox-clearable", !clear.hidden);
            return;
        }
        chips.replaceChildren(...current.map(option => {
            const label = option.textContent.trim();
            const chip = node("li", "", null, label);
            const button = node("button", "", chip, "×");
            button.type = "button";
            button.disabled = select.disabled;
            button.setAttribute("aria-label", texts.remove(label));
            button.addEventListener("click", () => {
                option.selected = false;
                changed();
                input.focus();
            });
            return chip;
        }));
    }

    function changed() {
        sync();
        if (isOpen) {
            markSelected();
            place();   // daftar terpilih bisa bertambah baris dan menggeser kotaknya
        }
        select.dispatchEvent(new Event("input", { bubbles: true }));
        select.dispatchEvent(new Event("change", { bubbles: true }));
    }

    function markSelected() {
        for (const item of items) item.element.setAttribute("aria-selected", String(isSelected(item.value)));
    }

    function say(text) {
        // Ditunda, supaya pembaca layar tidak memotong ketikan dengan jumlah tiap huruf.
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => { status.textContent = text; }, 500);
    }

    function setActive(index) {
        items[active]?.element.classList.remove("crootjs-combobox-active");
        active = index;
        const item = items[index];
        if (!item) {
            active = -1;
            input.removeAttribute("aria-activedescendant");
            return;
        }
        item.element.classList.add("crootjs-combobox-active");
        input.setAttribute("aria-activedescendant", item.element.id);
        // scrollIntoView ikut menggulir halaman; yang digulir di sini cukup daftarnya.
        const top = item.element.offsetTop;
        const bottom = top + item.element.offsetHeight;
        if (top < popup.scrollTop) popup.scrollTop = index === 0 ? 0 : top;
        else if (bottom > popup.scrollTop + popup.clientHeight) popup.scrollTop = bottom - popup.clientHeight;
    }

    function render(found, total) {
        list.replaceChildren();
        items = [];
        let group = null;
        let parent = list;
        for (const choice of found) {
            if ((choice.group || null) !== group) {
                group = choice.group || null;
                parent = list;
                if (group) {
                    const box = node("li", "", list);
                    box.setAttribute("role", "presentation");
                    const heading = node("div", "crootjs-combobox-group", box, group);
                    heading.id = `${base}-group-${items.length}`;
                    heading.setAttribute("role", "presentation");
                    parent = node("ul", "", box);
                    parent.setAttribute("role", "group");
                    parent.setAttribute("aria-labelledby", heading.id);
                }
            }
            const element = node("li", "crootjs-combobox-option", parent, choice.label);
            element.id = `${base}-option-${items.length}`;
            element.setAttribute("role", "option");
            if (choice.disabled) element.setAttribute("aria-disabled", "true");
            element.dataset.index = items.length;
            items.push({ ...choice, element });
        }
        markSelected();
        message(!items.length ? texts.empty : total > items.length ? texts.more(items.length, total) : "");
        if (items.length) say(total > items.length ? note.textContent : texts.count(items.length));
        // Sesudah mengetik, hasil pertama langsung aktif supaya Enter memilihnya; saat baru dibuka,
        // yang aktif adalah pilihan sekarang.
        const start = items.findIndex(item => !item.disabled && (query || isSelected(item.value)));
        setActive(start);
        place();
    }

    function message(text) {
        note.textContent = text;
        if (text) say(text);
    }

    function searchLocal() {
        const words = fold(query).split(/\s+/).filter(Boolean);
        const found = [];
        let total = 0;
        for (const option of select.options) {
            if (option.value === "") continue;
            const parent = option.parentElement;
            const group = parent.tagName === "OPTGROUP" ? parent.label : null;
            const text = fold(option.textContent);
            if (!words.every(word => text.includes(word))) continue;
            total++;
            if (found.length < limit) {
                found.push({ value: option.value, label: option.textContent.trim(), group, disabled: option.disabled || (group !== null && parent.disabled) });
            }
        }
        // Tanpa ketikan, pilihan sekarang tetap ikut walau letaknya sesudah batas.
        const current = !query && !multiple && chosen()[0];
        if (current && total > limit && !found.some(item => item.value === current.value)) {
            found.unshift({ value: current.value, label: current.textContent.trim(), group: null, disabled: false });
            found.length = Math.min(found.length, limit);
        }
        render(found, total);
    }

    function cancelRequest() {
        clearTimeout(timer);
        request?.abort();
        request = null;
        popup.removeAttribute("aria-busy");
    }

    function searchRemote(wait) {
        cancelRequest();
        const text = query.trim();
        list.replaceChildren();
        items = [];
        setActive(-1);
        if (text.length < minLength) {
            message(texts.minLength(minLength));
            place();
            return;
        }
        message(texts.loading);
        place();
        const controller = new AbortController();
        request = controller;
        popup.setAttribute("aria-busy", "true");
        timer = setTimeout(async () => {
            let found = null;
            try {
                found = await source(text, { signal: controller.signal });
            } catch (error) {
                if (!controller.signal.aborted) console.warn("combobox: source gagal:", error);
            }
            // Jawaban untuk ketikan lama, atau daftar sudah ditutup.
            if (request !== controller) return;
            request = null;
            popup.removeAttribute("aria-busy");
            if (!Array.isArray(found)) {
                message(texts.error);
                return;
            }
            render(found.slice(0, limit).map(item => ({ ...item, value: String(item.value) })), found.length);
        }, wait);
    }

    function search(wait = 0) {
        if (source) searchRemote(wait);
        else searchLocal();
    }

    // Di bawah input; di atasnya kalau ruang di bawah sempit (keyboard ponsel) dan di atas lebih luas.
    function place() {
        if (!isOpen) return;
        const box = field.getBoundingClientRect();
        const view = window.visualViewport;
        const top = view ? view.offsetTop : 0;
        const height = view ? view.height : window.innerHeight;
        const below = top + height - box.bottom - 8;
        const above = box.top - top - 8;
        const wanted = Math.min(320, popup.scrollHeight + 2);
        const up = below < wanted && above > below;
        popup.style.left = `${box.left}px`;
        popup.style.width = `${box.width}px`;
        popup.style.maxHeight = `${Math.max(96, Math.min(320, up ? above : below))}px`;
        popup.style.top = up ? "auto" : `${box.bottom + 4}px`;
        popup.style.bottom = up ? `${document.documentElement.clientHeight - box.top + 4}px` : "auto";
    }

    function open() {
        if (isOpen || input.disabled || input.matches(":disabled")) return;
        isOpen = true;
        popup.hidden = false;
        popup.showPopover?.();
        input.setAttribute("aria-expanded", "true");
        window.addEventListener("scroll", place, { capture: true, passive: true });
        window.addEventListener("resize", place);
        window.visualViewport?.addEventListener("resize", place);
        popup.scrollTop = 0;
        search();
    }

    // Menutup daftar dan membuang ketikan yang tidak jadi dipilih.
    function close() {
        cancelRequest();
        clearTimeout(statusTimer);
        status.textContent = "";
        query = "";
        if (multiple) input.value = "";
        if (isOpen) {
            isOpen = false;
            setActive(-1);
            popup.hidePopover?.();
            popup.hidden = true;
            input.setAttribute("aria-expanded", "false");
            window.removeEventListener("scroll", place, { capture: true });
            window.removeEventListener("resize", place);
            window.visualViewport?.removeEventListener("resize", place);
        }
        sync();
    }

    function choose(item) {
        if (!item || item.disabled) return;
        let option = [...select.options].find(candidate => candidate.value === item.value);
        if (!option) {
            option = new Option(item.label, item.value);
            select.append(option);
            observer.takeRecords();   // tambahan sendiri, bukan perubahan dari halaman
        }
        if (multiple) {
            option.selected = !option.selected;
            const typed = query;
            query = "";
            input.value = "";
            changed();
            // Tetap terbuka untuk memilih yang berikutnya; daftar lengkap kembali sesudah mencari.
            if (typed && isOpen) search();
            return;
        }
        const same = option.selected;
        option.selected = true;
        close();
        if (!same) changed();
        input.select();
    }

    function move(step) {
        if (!items.length) return;
        let index = active;
        // Pilihan disabled dilewati; berhenti setelah satu putaran kalau semuanya disabled.
        for (let i = 0; i < items.length; i++) {
            index = index < 0 ? (step > 0 ? 0 : items.length - 1) : (index + step + items.length) % items.length;
            if (!items[index].disabled) return setActive(index);
        }
    }

    function page(step) {
        const usable = items.map((item, i) => i).filter(i => !items[i].disabled);
        if (!usable.length) return;
        const at = Math.max(0, usable.indexOf(active));
        setActive(usable[Math.min(usable.length - 1, Math.max(0, at + step * 10))]);
    }

    const onKeydown = event => {
        // Enter saat memilih aksara di IME bukan perintah untuk daftar.
        if (event.isComposing) return;
        const { key } = event;
        if (key === "ArrowDown" || key === "ArrowUp") {
            event.preventDefault();
            if (event.altKey) return key === "ArrowDown" ? open() : close();
            if (!isOpen) {
                open();
                if (active < 0) move(key === "ArrowDown" ? 1 : -1);
            } else move(key === "ArrowDown" ? 1 : -1);
        } else if ((key === "PageDown" || key === "PageUp") && isOpen) {
            event.preventDefault();
            page(key === "PageDown" ? 1 : -1);
        } else if (key === "Enter" && isOpen) {
            // Tidak mengirim form selama daftar terbuka.
            event.preventDefault();
            if (active >= 0) choose(items[active]);
        } else if (key === "Escape" && isOpen) {
            // Hanya menutup daftar, bukan <dialog> di sekelilingnya.
            event.preventDefault();
            event.stopPropagation();
            close();
        } else if (key === "Backspace" && multiple && !input.value) {
            const last = chosen().pop();
            if (!last || event.repeat) return;
            last.selected = false;
            changed();
        }
    };

    const onInput = event => {
        event.stopPropagation();   // form cukup mendengar event dari <select>
        query = input.value;
        if (!isOpen) open();
        else search(options.delay ?? 250);
    };
    const swallow = event => event.stopPropagation();
    const onFocus = () => { if (!multiple) input.select(); };
    const onBlur = () => close();
    const onFieldClick = () => { if (!isOpen) open(); };
    const keepFocus = event => event.preventDefault();
    const onListClick = event => {
        const element = event.target.closest(".crootjs-combobox-option");
        if (element) choose(items[Number(element.dataset.index)]);
    };
    const onListMove = event => {
        const element = event.target.closest(".crootjs-combobox-option");
        const index = element ? Number(element.dataset.index) : -1;
        if (index >= 0 && index !== active && !items[index].disabled) setActive(index);
    };
    const onClear = () => {
        emptyOption().selected = true;
        close();
        changed();
        input.focus();
    };
    // Klik label, form.js, dan validasi browser memfokus <select>; diteruskan ke input.
    const onSelectFocus = () => input.focus();
    const onReset = () => setTimeout(close);

    input.addEventListener("keydown", onKeydown);
    input.addEventListener("input", onInput);
    input.addEventListener("change", swallow);
    input.addEventListener("focus", onFocus);
    input.addEventListener("blur", onBlur);
    input.addEventListener("click", onFieldClick);
    clear.addEventListener("click", onClear);
    // mousedown di daftar tidak boleh memindahkan fokus dari input (blur menutup daftar).
    popup.addEventListener("mousedown", keepFocus);
    popup.addEventListener("click", onListClick);
    popup.addEventListener("mousemove", onListMove);
    select.addEventListener("focus", onSelectFocus);
    const form = select.form;
    form?.addEventListener("reset", onReset);

    // <option> yang ditambah/dihapus halaman, disabled, dan aria-invalid dari form.js.
    const observer = new MutationObserver(() => {
        sync();
        if (isOpen && !source) searchLocal();
    });

    const had = { tabindex: select.getAttribute("tabindex"), hidden: select.getAttribute("aria-hidden") };
    // Ditaruh sebelum <select>, supaya pesan yang disisipkan form.js sesudah <select> tampil di
    // bawah kotaknya.
    select.before(root);
    if (popup.showPopover) popup.setAttribute("popover", "manual");
    select.classList.add("crootjs-combobox-hidden");
    select.tabIndex = -1;
    select.setAttribute("aria-hidden", "true");
    observer.observe(select, {
        childList: true, subtree: true, characterData: true,
        attributes: true, attributeFilter: ["disabled", "required", "label", "aria-invalid", "aria-describedby"]
    });
    sync();

    const box = {
        input,
        open() {
            input.focus();
            open();
        },
        close,
        refresh() {
            sync();
            if (isOpen) search();
        },
        remove() {
            close();
            observer.disconnect();
            select.removeEventListener("focus", onSelectFocus);
            form?.removeEventListener("reset", onReset);
            root.remove();
            select.classList.remove("crootjs-combobox-hidden");
            for (const [name, value] of [["tabindex", had.tabindex], ["aria-hidden", had.hidden]]) {
                if (value === null) select.removeAttribute(name);
                else select.setAttribute(name, value);
            }
            boxes.delete(select);
        }
    };
    boxes.set(select, box);
    return box;
}
