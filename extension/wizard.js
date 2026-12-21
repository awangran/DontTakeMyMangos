const SHELVES = [["1", "Want to read"], ["2", "Reading"], ["3", "Already read"]];
// [key, label, needs the manga's own page, checked by default]
const FIELDS = [
  ["my_rating", "My rating (stars)", false, false], ["date_marked", "Date marked", false, false],
  ["my_tags", "My tags", false, false], ["my_comment", "My comment / review", false, false],
  ["status", "Ongoing / Complete", false, false], ["authors", "Authors", false, false],
  ["year", "Release year", false, false], ["genres", "Genres", true, false],
  ["alt_titles", "Alternative titles", true, false], ["summary", "Description", true, false],
  ["site_rating", "Site rating (out of 10)", true, false], ["votes", "Number of votes", true, false],
  ["rating_breakdown", "Rating breakdown", true, false], ["top_tags", "Top tags", true, false],
  ["chapter_count", "Chapter count", true, false], ["latest_chapter", "Latest chapter", true, false],
  ["last_update", "Last update date", true, false],
];

const $ = id => document.getElementById(id);
const say = text => { $("status").textContent = text; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const between = (a, b) => a + Math.random() * (b - a);
const checked = id => [...$(id).querySelectorAll("input:checked")].map(i => i.value);

let account = "", tabId = null, stopped = false, running = false;
let requests = 0, nextBreak = Math.round(between(40, 70));

// ---------- fetching: always from inside a real site tab, one page at a time ----------
class Paused extends Error {}

async function siteTab() {
  if (tabId !== null) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (/^https:\/\/(www\.)?mangago\.me\//.test(tab?.url || "")) return tabId;
  }
  const tab = await chrome.tabs.create({ url: "https://www.mangago.me/", active: false });
  tabId = tab.id;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    if ((await chrome.tabs.get(tabId)).status === "complete") break;
  }
  return tabId;
}

async function fetchInTab(path) {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId: await siteTab() },
    args: [path],
    func: async p => {
      try {
        const r = await fetch(p, { credentials: "include" });
        return { status: r.status, html: await r.text() };
      } catch (e) {
        return { status: 0, html: String(e) };
      }
    },
  });
  return res.result;
}

async function getDoc(path) {
  for (const wait of [60, 180, 600, null]) {
    if (stopped) throw new Paused();
    if (++requests >= nextBreak) {
      say("Taking a short break so the site doesn't block you…");
      await sleep(between(45000, 90000));
      requests = 0;
      nextBreak = Math.round(between(40, 70));
    } else {
      await sleep(between(3000, 6000));
    }
    const { status, html } = await fetchInTab(path);
    const challenged = html.slice(0, 2000).includes("Just a moment");
    if (status === 200 && !challenged) return new DOMParser().parseFromString(html, "text/html");
    if (status === 404) return null;
    if (challenged) {
      await chrome.tabs.update(tabId, { active: true, url: "https://www.mangago.me" + path });
      throw new Paused("The site wants to check you're human. Pass the check in that tab, then come back and press Resume.");
    }
    if (wait === null) break;
    say(`The site refused a request (${status}). Waiting ${wait / 60} min before trying again…`);
    await sleep(wait * 1000);
  }
  throw new Paused("The site keeps refusing requests. Your progress is saved; try again in an hour.");
}

// Parsed pages are remembered, so pausing or closing the tab loses nothing.
async function cached(key, hours, make) {
  const hit = (await chrome.storage.local.get(key))[key];
  if (hit && Date.now() - hit.at < hours * 3600e3) return hit.data;
  const data = await make();
  if (data) await chrome.storage.local.set({ [key]: { at: Date.now(), data } });
  return data;
}

// ---------- wizard ----------
function addBox(parent, value, label, on) {
  const el = document.createElement("label");
  const box = Object.assign(document.createElement("input"), { type: "checkbox", value, checked: on });
  el.append(box, " " + label);
  $(parent).append(el);
  return box;
}

document.addEventListener("change", e => {
  const group = e.target.dataset?.all;
  if (group) $(group).querySelectorAll("input").forEach(i => { i.checked = e.target.checked; });
  estimate();
});

FIELDS.forEach(([key, label, deep, on]) => addBox("fields", key, (deep ? "● " : "") + label, on));

$("find").onclick = async () => {
  const text = $("account").value.trim();
  account = /people\/(\d+)/.exec(text)?.[1] || (/^\d+$/.test(text) ? text : "");
  if (!account) return say("That doesn't look like an account number.");
  $("find").disabled = true;
  stopped = false;
  try {
    say("Looking up your shelves and lists…");
    const home = await getDoc(`/home/people/${account}/manga/1/`);
    const lists = await getDoc(`/home/people/${account}/list/create/`);
    if (!home) throw new Paused("No account with that number.");
    $("sources").replaceChildren();
    for (const [n, label] of SHELVES) {
      const link = [...home.querySelectorAll(`a[href*="/people/${account}/manga/${n}/"]`)]
        .map(a => /\((\d+)\)/.exec(a.textContent)?.[1]).find(Boolean);
      addBox("sources", "shelf:" + n, label + (link ? ` (${link})` : ""), true).dataset.count = link || 0;
    }
    for (const l of lists ? parseListIndex(lists) : []) {
      const box = addBox("sources", "list:" + l.id, `List: ${l.name}${l.count ? ` (${l.count})` : ""}`, true);
      box.dataset.count = l.count || 0;
      box.dataset.name = l.name;
    }
    ["s2", "s3", "s4"].forEach(id => { $(id).hidden = false; });
    estimate();
    say("");
  } catch (e) {
    say(e.message);
  } finally {
    $("find").disabled = false;
  }
};

function estimate() {
  const boxes = [...$("sources").querySelectorAll("input:checked")];
  const titles = boxes.reduce((n, b) => n + Number(b.dataset.count), 0);
  const deep = checked("fields").some(k => FIELDS.find(f => f[0] === k)[2]);
  const seconds = (titles / 10 + (deep ? titles : 0)) * 6;
  $("estimate").textContent = titles
    ? `About ${titles} entries, roughly ${seconds < 5400 ? Math.ceil(seconds / 60) + " minutes" : (seconds / 3600).toFixed(1) + " hours"}. Keep this tab open.`
    : "";
}

$("stop").onclick = () => { stopped = true; say("Pausing after the current page…"); };

$("start").onclick = async () => {
  if (running) return;
  const sources = [...$("sources").querySelectorAll("input:checked")];
  if (!sources.length) return say("Pick at least one thing to export.");
  const fields = FIELDS.filter(f => checked("fields").includes(f[0]));
  const format = document.querySelector("input[name=format]:checked").value;
  running = true;
  stopped = false;
  $("start").disabled = true;
  $("stop").hidden = false;
  $("bar").hidden = false;
  try {
    await run(sources, fields, format, $("covers").checked);
    $("start").textContent = "Export again";
  } catch (e) {
    say(e instanceof Paused ? e.message || "Paused. Your progress is saved." : "Something went wrong: " + e.message);
    $("start").textContent = "Resume";
  } finally {
    running = false;
    $("start").disabled = false;
    $("stop").hidden = true;
  }
};

async function run(sources, fields, format, wantCovers) {
  const manga = new Map();
  // 1. shelves and lists
  for (const box of sources) {
    const [kind, id] = box.value.split(":");
    const shelf = kind === "shelf";
    const name = shelf ? SHELVES.find(s => s[0] === id)[1] : box.dataset.name;
    for (let page = 1, pages = 1; page <= pages; page++) {
      say(`Reading ${name}, page ${page}${pages > 1 ? " of " + pages : ""}…`);
      const path = shelf ? `/home/people/${account}/manga/${id}/?page=${page}` : `/home/mangalist/${id}/?page=${page}`;
      const result = await cached("p:" + path, 24, async () => {
        const doc = await getDoc(path);
        return doc && (shelf ? parseShelf(doc) : parseCustomList(doc));
      });
      if (!result?.entries.length) break;
      pages = result.pages;
      $("bar").value = page / pages;
      for (const e of result.entries) {
        const m = manga.get(e.slug) || { shelf: "", lists: [] };
        for (const [k, v] of Object.entries(e)) if (v && !m[k]) m[k] = v;
        if (shelf) m.shelf = name; else m.lists.push(name);
        manga.set(e.slug, m);
      }
    }
  }
  // List pages don't show your rating, date, tags or comment; only your shelves do.
  // So look up list titles there too (this fills columns, it never adds rows).
  const personal = ["my_rating", "date_marked", "my_tags", "my_comment"];
  const wanted = fields.filter(f => personal.includes(f[0])).map(f => f[1]).join(", ");
  const missing = new Set([...manga].filter(([, m]) => !m.shelf).map(([slug]) => slug));
  if (missing.size && fields.some(f => personal.includes(f[0]))) {
    const picked = sources.map(b => b.value);
    for (const [id, name] of SHELVES.filter(s => !picked.includes("shelf:" + s[0]))) {
      for (let page = 1, pages = 1; page <= pages && missing.size; page++) {
        say(`Looking up "${wanted}" on ${name}, page ${page}${pages > 1 ? " of " + pages : ""}…`);
        const path = `/home/people/${account}/manga/${id}/?page=${page}`;
        const result = await cached("p:" + path, 24, async () => {
          const doc = await getDoc(path);
          return doc && parseShelf(doc);
        });
        if (!result?.entries.length) break;
        pages = result.pages;
        $("bar").value = page / pages;
        for (const e of result.entries) {
          if (!missing.delete(e.slug)) continue;
          const m = manga.get(e.slug);
          for (const [k, v] of Object.entries(e)) if (v && !m[k]) m[k] = v;
          m.shelf = name;
        }
      }
    }
  }
  const all = [...manga.entries()];
  // 2. each manga's page, only if a chosen column needs it
  if (fields.some(f => f[2])) {
    for (const [i, [slug, m]] of all.entries()) {
      say(`Getting details ${i + 1} of ${all.length}: ${m.title}`);
      $("bar").value = (i + 1) / all.length;
      const detail = await cached("d:" + slug, 24 * 7, async () => {
        const doc = await getDoc(`/read-manga/${encodeURIComponent(slug)}/`);
        return doc && parseDetail(doc);
      });
      for (const [k, v] of Object.entries(detail || {})) if (v !== "" && !m[k]) m[k] = v;
    }
  }
  // 3. covers
  const covers = [];
  let missed = 0;
  if (wantCovers) {
    for (const [i, [slug, m]] of all.entries()) {
      if (stopped) throw new Paused();
      say(`Saving cover ${i + 1} of ${all.length}…`);
      $("bar").value = (i + 1) / all.length;
      try {
        const r = await fetch(m.cover_url);
        const type = r.headers.get("content-type") || "";
        if (!r.ok || !type.startsWith("image/")) throw new Error("not an image");
        const ext = type.split("/")[1].split(";")[0].replace("jpeg", "jpg");
        const base = slug.replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 80);
        m.cover_file = `${String(i + 1).padStart(4, "0")}_${base}.${ext}`;
        covers.push({ name: "covers/" + m.cover_file, data: new Uint8Array(await r.arrayBuffer()) });
      } catch {
        missed++;
      }
      await sleep(between(500, 1200));
    }
  }
  // 4. write the file
  const columns = [["title", "Title"], ["shelf", "Shelf"], ["lists", "In lists"], ["url", "Link"],
    ...fields.map(f => [f[0], f[1]]), ...(wantCovers ? [["cover_file", "Cover file"]] : [])];
  const numeric = new Set(["my_rating", "year", "site_rating", "votes", "chapter_count"]);
  const rows = [columns.map(c => c[1]), ...all.map(([, m]) => columns.map(([k]) => {
    const v = Array.isArray(m[k]) ? m[k].join("; ") : m[k] ?? "";
    return numeric.has(k) && v !== "" ? Number(v) : v;
  }))];
  const sheet = format === "csv" ? new Blob([toCSV(rows)], { type: "text/csv" }) : toXLSX(rows);
  let blob = sheet, filename = `manga-library.${format}`;
  if (wantCovers) {
    blob = zip([{ name: filename, data: new Uint8Array(await sheet.arrayBuffer()) }, ...covers]);
    filename = "manga-library.zip";
  }
  await chrome.downloads.download({ url: URL.createObjectURL(blob), filename });
  say(`Done: ${all.length} titles saved to ${filename} in your Downloads.` + (missed ? ` ${missed} covers couldn't be saved.` : ""));
}
