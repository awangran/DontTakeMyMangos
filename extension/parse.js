// Page parsers. They take a parsed Document, so they work on any fetched page.
const clean = s => (s || "").replace(/\s+/g, " ").trim();
const slugOf = url => url.replace(/\/+$/, "").split("/").pop();
const pageCount = doc => Number(doc.querySelector(".pagination[total]")?.getAttribute("total")) || 1;
const coverOf = el => {
  const img = el.querySelector(".cover img");
  return img ? img.getAttribute("data-src") || img.getAttribute("src") : "";
};
const widthPx = el => Number(/width:\s*([\d.]+)px/.exec(el?.getAttribute("style") || "")?.[1]) || 0;

// Want / Reading / Already-read shelves
function parseShelf(doc) {
  const entries = [];
  for (const m of doc.querySelectorAll("div.manga")) {
    const a = m.querySelector("h3.title a");
    if (!a) continue;
    const info = m.querySelector(".comment > div > div");
    const parts = (info?.textContent || "").split("|").map(clean);
    const rate = m.querySelector(".status-rate");
    const stars = rate?.querySelector(".stars9");
    entries.push({
      slug: slugOf(a.getAttribute("href")), url: a.href || a.getAttribute("href"), title: clean(a.textContent),
      cover_url: coverOf(m),
      status: clean(info?.querySelector("span")?.textContent),
      authors: parts[1] || "",
      year: /\d{4}/.exec(parts[2] || "")?.[0] || "",
      my_rating: Math.round(widthPx(stars?.querySelector("div")) / 11) || "",
      date_marked: /(\d{4}-\d\d-\d\d \d\d:\d\d)\s*marked/.exec(clean(rate?.textContent))?.[1] || "",
      my_tags: [...(rate?.querySelectorAll("a.tag") || [])].map(t => clean(t.textContent)).join("; "),
      my_comment: clean(m.querySelector(".short-note")?.textContent),
    });
  }
  return { entries, pages: pageCount(doc) };
}

// Index of the lists a user created
function parseListIndex(doc) {
  const seen = new Map();
  for (const a of doc.querySelectorAll('.article a[href*="/home/mangalist/"]')) {
    const id = /mangalist\/(\d+)/.exec(a.getAttribute("href"))?.[1];
    if (!id || seen.has(id)) continue;
    const count = /\((\d+)\)/.exec(a.querySelector("font")?.textContent || "")?.[1] || "";
    const name = clean([...a.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(""));
    seen.set(id, { id, name: name || `List ${id}`, count });
  }
  return [...seen.values()];
}

// One custom list
function parseCustomList(doc) {
  const entries = [];
  for (const m of doc.querySelectorAll("div.manga")) {
    const a = m.querySelector("h3.title a");
    if (!a) continue;
    const e = { slug: slugOf(a.getAttribute("href")), url: a.href || a.getAttribute("href"),
                title: clean(a.textContent), cover_url: coverOf(m) };
    for (const div of m.querySelectorAll(".info")) {
      const t = clean(div.textContent);
      if (t.startsWith("Author")) e.authors = t.replace(/^Author\(s\):\s*/, "");
      else if (t.startsWith("Genre")) e.genres = t.replace(/^Genre\(s\):\s*/, "").split("/").map(clean).join("; ");
      else if (/^(Ongoing|Complete)/.test(t)) e.status = t;
    }
    entries.push(e);
  }
  return { entries, pages: pageCount(doc) };
}

// A manga's own page
function parseDetail(doc) {
  const d = {};
  const info = {};
  for (const td of doc.querySelectorAll(".manga_right table.left td")) {
    const label = td.querySelector("label");
    if (label) info[clean(label.textContent).replace(/:$/, "").trim()] = td;
  }
  const value = key => {
    if (!info[key]) return "";
    const copy = info[key].cloneNode(true);
    copy.querySelector("label").remove();
    return clean(copy.textContent);
  };
  const links = key => [...(info[key]?.querySelectorAll("a") || [])].map(a => clean(a.textContent)).join("; ");
  d.status = clean(info.Status?.querySelector("span")?.textContent);
  d.authors = links("Author");
  d.year = /(\d{4})\s*released/.exec(value("Author"))?.[1] || "";
  d.genres = links(Object.keys(info).find(k => k.startsWith("Genre")));
  d.alt_titles = value("Alternative");
  d.cover_url = doc.querySelector('meta[property="og:image"]')?.getAttribute("content") || "";

  const summary = doc.querySelector(".manga_summary")?.cloneNode(true);
  summary?.querySelectorAll("font").forEach(f => f.remove()); // mature-content warning
  d.summary = clean(summary?.textContent);

  const box = doc.querySelector(".rating_wrap");
  if (box) {
    d.site_rating = Number(clean(box.querySelector(".rating_num")?.textContent)) || "";
    // read the vote link alone: in the box's full text the rating runs into it ("8.9" + "221 voted")
    const voteLink = [...box.querySelectorAll("a")].find(a => /voted/.test(a.textContent));
    d.votes = /([\d,]+)\s*voted/.exec(voteLink?.textContent || "")?.[1].replace(/,/g, "") || "";
    const labels = [...box.querySelectorAll(".stars9")].map(s => s.getAttribute("title")).filter(Boolean);
    const pcts = box.textContent.match(/[\d.]+%/g) || [];
    d.rating_breakdown = labels.map((l, i) => `${l}: ${pcts[i] || "?"}`).join("; ");
  }

  d.top_tags = [...doc.querySelectorAll("a.tag")]
    .map(a => /^(.*?)\s*\((\d+)\)$/.exec(clean(a.textContent))).filter(Boolean)
    .sort((a, b) => b[2] - a[2]).map(m => `${m[1]} (${m[2]})`).join("; ");

  const chapters = [...doc.querySelectorAll("#chapter_table tr")].filter(tr => tr.querySelector("a.chico"));
  d.chapter_count = chapters.length;
  d.latest_chapter = clean(chapters[0]?.querySelector("a.chico").textContent);
  d.last_update = clean(chapters[0]?.querySelectorAll("td")[2]?.textContent);
  return d;
}
