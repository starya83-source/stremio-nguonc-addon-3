const { addonBuilder, serveHTTP } = require("stremio-addon-sdk");

const API_BASE = "https://phim.nguonc.com/api";
const ID_PREFIX = "nguonc:";

const manifest = {
  id: "community.nguonc.addon",
  version: "1.0.0",
  name: "NguonC Phim",
  description: "Xem phim lẻ, phim bộ, TV Shows từ nguồn NguonC API",
  resources: ["catalog", "meta", "stream"],
  types: ["movie", "series"],
  idPrefixes: [ID_PREFIX],
  catalogs: [
    {
      type: "movie",
      id: "nguonc-moi-cap-nhat",
      name: "NguonC - Mới cập nhật",
      extra: [{ name: "search" }, { name: "skip" }],
    },
    {
      type: "movie",
      id: "nguonc-phim-le",
      name: "NguonC - Phim lẻ",
      extra: [{ name: "skip" }],
    },
    {
      type: "series",
      id: "nguonc-phim-bo",
      name: "NguonC - Phim bộ",
      extra: [{ name: "search" }, { name: "skip" }],
    },
    {
      type: "series",
      id: "nguonc-tv-shows",
      name: "NguonC - TV Shows",
      extra: [{ name: "skip" }],
    },
  ],
};

const builder = new addonBuilder(manifest);

// Hàm gọi API an toàn có timeout
async function fetchJson(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.error("Lỗi fetch:", url, err.message);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

// Chuyển 1 item từ NguonC sang MetaPreview của Stremio
function toMetaPreview(item, defaultType) {
  return {
    id: `${ID_PREFIX}${item.slug}`,
    type: defaultType,
    name: item.name || item.original_name || item.slug,
    poster: item.thumb_url || item.poster_url || undefined,
    background: item.poster_url || item.thumb_url || undefined,
    description: item.description || item.original_name || "",
  };
}

// 1. CATALOG HANDLER
builder.defineCatalogHandler(async ({ type, id, extra }) => {
  const skip = parseInt(extra?.skip || "0", 10);
  const page = Math.floor(skip / 10) + 1;
  let url = "";

  if (extra?.search) {
    const keyword = encodeURIComponent(extra.search.trim());
    url = `${API_BASE}/films/search?keyword=${keyword}&page=${page}`;
  } else if (id === "nguonc-phim-le") {
    url = `${API_BASE}/films/danh-sach/phim-le?page=${page}`;
  } else if (id === "nguonc-phim-bo") {
    url = `${API_BASE}/films/danh-sach/phim-bo?page=${page}`;
  } else if (id === "nguonc-tv-shows") {
    url = `${API_BASE}/films/danh-sach/tv-shows?page=${page}`;
  } else {
    url = `${API_BASE}/films/phim-moi-cap-nhat?page=${page}`;
  }

  const data = await fetchJson(url);
  const items = Array.isArray(data?.items) ? data.items : [];

  return {
    metas: items.map((item) => toMetaPreview(item, type)),
  };
});

// 2. META HANDLER
builder.defineMetaHandler(async ({ type, id }) => {
  if (!id.startsWith(ID_PREFIX)) return { meta: null };
  const slug = id.replace(ID_PREFIX, "");

  const data = await fetchJson(`${API_BASE}/film/${encodeURIComponent(slug)}`);
  const movie = data?.movie;
  if (!movie) return { meta: null };

  const isSeries =
    type === "series" ||
    (Array.isArray(movie.episodes) &&
      movie.episodes.some((s) => (s.items || []).length > 1));

  const meta = {
    id,
    type: isSeries ? "series" : "movie",
    name: movie.name || movie.original_name || slug,
    poster: movie.thumb_url || movie.poster_url || undefined,
    background: movie.poster_url || movie.thumb_url || undefined,
    description: movie.description || "",
    releaseInfo: movie.category?.["3"]?.list?.[0]?.name || undefined,
    imdb_id: movie.imdb?.id || undefined,
  };

  if (isSeries) {
    // Gom danh sách tập duy nhất từ server đầu tiên có dữ liệu
    const firstServer = (movie.episodes || []).find(
      (s) => Array.isArray(s.items) && s.items.length > 0
    );
    const episodes = firstServer?.items || [];

    meta.videos = episodes.map((ep, idx) => ({
      id: `${ID_PREFIX}${slug}:${ep.slug}`,
      title: ep.name ? `Tập ${ep.name}` : `Tập ${idx + 1}`,
      season: 1,
      episode: idx + 1,
    }));
  }

  return { meta };
});

// 3. STREAM HANDLER
builder.defineStreamHandler(async ({ type, id }) => {
  if (!id.startsWith(ID_PREFIX)) return { streams: [] };

  const raw = id.replace(ID_PREFIX, "");
  const [slug, epSlug] = raw.split(":");

  const data = await fetchJson(`${API_BASE}/film/${encodeURIComponent(slug)}`);
  const movie = data?.movie;
  if (!movie || !Array.isArray(movie.episodes)) return { streams: [] };

  const streams = [];

  for (const server of movie.episodes) {
    const serverName = server.server_name || "Server";
    const items = Array.isArray(server.items) ? server.items : [];

    // Nếu là series và có epSlug -> tìm đúng tập; nếu là movie -> lấy tập đầu
    const target = epSlug
      ? items.find((ep) => ep.slug === epSlug)
      : items[0];

    if (target?.embed) {
      streams.push({
        name: "NguonC",
        title: `${serverName}${target.name ? ` - Tập ${target.name}` : ""}`,
        externalUrl: target.embed,
      });
    }
  }

  return { streams };
});

const port = process.env.PORT || 7000;
serveHTTP(builder.getInterface(), { port });
console.log(`NguonC Add-on đang chạy tại: http://127.0.0.1:${port}/manifest.json`);