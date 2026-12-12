import { defineConfig, type Plugin } from "vite";
import { writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const buildId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const SITE = "https://zoobastik.me/Music_Z";

type TrackRow = {
  id: string;
  title: string;
  artist: string;
  description?: string;
  cover?: string;
  src: string;
  tags?: string[];
  durationSec?: number;
  bpm?: number;
};

function esc(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Strip em/en dashes from user-facing copy. */
function cleanCopy(s: string): string {
  return s
    .replace(/[—–‒―]/g, ":")
    .replace(/\s*:\s*/g, ": ")
    .replace(/\s+/g, " ")
    .trim();
}

function loadTracks(): TrackRow[] {
  const catalogPath = resolve(process.cwd(), "public/data/tracks.json");
  if (!existsSync(catalogPath)) return [];
  try {
    const rows = JSON.parse(readFileSync(catalogPath, "utf8")) as TrackRow[];
    return Array.isArray(rows) ? rows.filter((t) => t?.id && t?.title) : [];
  } catch {
    return [];
  }
}

function isSafeTrackId(id: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,80}$/i.test(id);
}

function homeJsonLd(tracks: TrackRow[]): string {
  const originals = tracks.filter((t) => !/-v\d+$/i.test(t.id));
  const sample = (originals.length ? originals : tracks).slice(-40).reverse();

  const graph = [
    {
      "@type": "WebSite",
      "@id": `${SITE}/#website`,
      url: `${SITE}/`,
      name: "Music_Z",
      alternateName: [
        "зуубфонотека",
        "музыкзетклуб",
        "zoobmuziket",
        "зуубрейвволт",
        "mzredvault",
        "Music_Z Red Vault",
        "DJЗууббастик МузыкЗет",
        "Music Z",
        "MusicZ",
        "music z",
        "music_Z",
        "музыка З",
        "музыка Зет",
        "музыка зэт",
        "сайт музыка З",
        "музика Зет",
        "сайт музика З",
        "Zoobastiks music online",
        "Music_Z EDM library",
        "Music_Z音乐",
        "Zoobastiks Music",
        "Zoobastik Music_Z",
      ],
      description:
        "зуубфонотека / музыкзетклуб / zoobmuziket: Music_Z by Zoobastiks. Multilingual RU UA BY EN KK HY ZH. EDM, rave, bass house, dark deep.",
      inLanguage: ["ru-RU", "uk-UA", "be-BY", "en-US", "kk-KZ", "hy-AM", "zh-CN"],
      publisher: { "@id": `${SITE}/#artist` },
      sameAs: ["https://github.com/Z-oobastik-s/Music_Z"],
    },
    {
      "@type": "MusicGroup",
      "@id": `${SITE}/#artist`,
      name: "Zoobastiks",
      alternateName: [
        "Zoobastik",
        "DJ Zoobastiks",
        "Зуубастик",
        "Зубастикс",
        "Зубастик",
        "зубастик музыка",
        "музыка зубастик",
        "зуубастик музыка",
        "музика зубастик",
        "слухати Zoobastiks",
        "Զուբաստիկս",
        "Zoobastiks音乐",
        "Zoobastiks әндері",
        "зубастик без рекламы",
        "музыка без рекламы",
        "Zoobastiks no ads",
        "Music_Z no ads",
      ],
      url: `${SITE}/`,
      genre: ["EDM", "Rave", "Bass house", "Dark deep", "Electronic", "Club"],
      sameAs: ["https://github.com/Z-oobastik-s/Music_Z"],
    },
    {
      "@type": "MusicPlaylist",
      "@id": `${SITE}/#playlist`,
      name: "Music_Z catalog",
      numTracks: tracks.length,
      creator: { "@id": `${SITE}/#artist` },
      track: sample.map((t, i) => ({
        "@type": "MusicRecording",
        position: i + 1,
        name: t.title,
        byArtist: t.artist || "Zoobastiks",
        url: `${SITE}/t/${encodeURIComponent(t.id)}.html`,
        genre: Array.isArray(t.tags) ? t.tags.slice(0, 8) : undefined,
      })),
    },
  ];

  return `<script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@graph": graph,
  })}</script>`;
}

function sharePageHtml(t: TrackRow): string {
  const title = `${t.artist}: ${t.title}`;
  const tagLine = Array.isArray(t.tags) && t.tags.length
    ? cleanCopy(t.tags.slice(0, 10).join(", "))
    : "EDM, rave, club";
  const desc = cleanCopy(
    t.description?.slice(0, 150) ||
      `Слушай «${t.title}» от ${t.artist} на Music_Z. ${tagLine}.`,
  );
  const pageUrl = `${SITE}/t/${encodeURIComponent(t.id)}.html`;
  const appUrl = `${SITE}/?track=${encodeURIComponent(t.id)}&play=1`;
  const audioUrl = `${SITE}/${t.src.replace(/^\/+/, "")}`;
  const imageUrl = `${SITE}/og-default.png`;
  const keywords = cleanCopy(
    ["Music_Z", t.artist, t.title, ...(t.tags || []), "EDM", "rave", "слушать онлайн"].join(", "),
  );

  const songLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "MusicRecording",
    name: t.title,
    byArtist: {
      "@type": "MusicGroup",
      name: t.artist || "Zoobastiks",
    },
    url: pageUrl,
    image: imageUrl,
    description: desc,
    genre: t.tags?.length ? t.tags : ["EDM", "Electronic"],
    inAlbum: {
      "@type": "MusicAlbum",
      name: "Music_Z",
      byArtist: "Zoobastiks",
    },
    encoding: {
      "@type": "AudioObject",
      contentUrl: audioUrl,
      encodingFormat: "audio/mpeg",
    },
  };
  if (typeof t.durationSec === "number" && t.durationSec > 0) {
    songLd.duration = `PT${Math.round(t.durationSec)}S`;
  }

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(title)} | Music_Z</title>
  <meta name="description" content="${esc(desc)}" />
  <meta name="keywords" content="${esc(keywords)}" />
  <meta name="author" content="${esc(t.artist || "Zoobastiks")}" />
  <meta name="robots" content="index, follow, max-image-preview:large" />
  <meta name="yandex" content="index, follow" />
  <link rel="canonical" href="${esc(pageUrl)}" />
  <meta property="og:locale" content="ru_RU" />
  <meta property="og:type" content="music.song" />
  <meta property="og:site_name" content="Music_Z" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:url" content="${esc(pageUrl)}" />
  <meta property="og:image" content="${esc(imageUrl)}" />
  <meta property="og:image:secure_url" content="${esc(imageUrl)}" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:audio" content="${esc(audioUrl)}" />
  <meta property="og:audio:secure_url" content="${esc(audioUrl)}" />
  <meta property="og:audio:type" content="audio/mpeg" />
  <meta property="music:musician" content="${esc(t.artist)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(desc)}" />
  <meta name="twitter:image" content="${esc(imageUrl)}" />
  <script type="application/ld+json">${JSON.stringify(songLd)}</script>
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#f0f0f0;
      font-family:system-ui,sans-serif;padding:1.5rem;text-align:center}
    a.cta{display:inline-block;margin-top:1rem;padding:.75rem 1.25rem;background:#e10600;color:#fff;
      text-decoration:none;font-weight:700;letter-spacing:.04em}
    .muted{color:#8a8a8a;font-size:.9rem;margin:.4rem 0 0}
    audio{width:min(100%,420px);margin-top:1.25rem}
  </style>
</head>
<body>
  <main>
    <h1>${esc(title)}</h1>
    <p class="muted">Music_Z · ${esc(tagLine)}</p>
    <p>${esc(desc)}</p>
    <p><a class="cta" href="${esc(appUrl)}">Слушать на Music_Z</a></p>
    <audio controls preload="none" src="${esc(audioUrl)}"></audio>
    <p class="muted"><a href="${esc(SITE)}/" style="color:#8a8a8a">Все треки Zoobastiks</a></p>
  </main>
</body>
</html>
`;
}

function buildSitemap(tracks: TrackRow[]): string {
  const today = new Date().toISOString().slice(0, 10);
  const urls: { loc: string; priority: string; changefreq: string }[] = [
    { loc: `${SITE}/`, priority: "1.0", changefreq: "daily" },
  ];
  for (const t of tracks) {
    if (!isSafeTrackId(t.id)) continue;
    urls.push({
      loc: `${SITE}/t/${encodeURIComponent(t.id)}.html`,
      priority: "0.7",
      changefreq: "weekly",
    });
  }
  const body = urls
    .map(
      (u) => `  <url>
    <loc>${esc(u.loc)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>
`;
}

function seoPlugin(): Plugin {
  return {
    name: "music-z-seo",
    transformIndexHtml(html) {
      const tracks = loadTracks();
      return html.replace("<!--SEO_JSON_LD-->", homeJsonLd(tracks));
    },
    closeBundle() {
      const dir = resolve(process.cwd(), "dist");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        resolve(dir, "version.json"),
        JSON.stringify({ buildId, builtAt: new Date().toISOString() }),
      );

      const tracks = loadTracks();
      const outDir = resolve(dir, "t");
      mkdirSync(outDir, { recursive: true });
      let pages = 0;
      for (const t of tracks) {
        if (!isSafeTrackId(t.id)) continue;
        writeFileSync(resolve(outDir, `${t.id}.html`), sharePageHtml(t), "utf8");
        pages += 1;
      }
      writeFileSync(resolve(dir, "sitemap.xml"), buildSitemap(tracks), "utf8");
      console.log(`[music-z] share pages: ${pages} → dist/t/`);
      console.log(`[music-z] sitemap: ${pages + 1} urls → dist/sitemap.xml`);
    },
  };
}

export default defineConfig({
  base: "/Music_Z/",
  define: {
    __BUILD_ID__: JSON.stringify(buildId),
  },
  server: {
    port: 5173,
    open: true,
  },
  build: {
    target: "es2022",
    sourcemap: false,
    cssCodeSplit: false,
    cssMinify: true,
  },
  plugins: [seoPlugin()],
});
