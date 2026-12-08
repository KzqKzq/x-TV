import type { DiscoverCard, DiscoverCategory, RecommendationSource } from "../types";
import { nativeHttpGet } from "./nativeBridge";

/** Curated offline-resilient spotlight + catalog ensures instant rich Discover on first launch. */
export const CURATED_DISCOVER_CATALOG: DiscoverCard[] = [
  {
    id: "douban-dune2",
    title: "沙丘 2 · Dune: Part Two",
    subtitle: "科幻 · 史诗 · 2024",
    year: "2024",
    category: "movie",
    rating: "9.1",
    poster: "https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2905327559.jpg",
    backdrop: "https://img9.doubanio.com/view/photo/l/public/p2904493124.jpg",
    overview: "保罗·厄崔迪与契妮及弗雷曼人联手，在厄拉科斯星海掀起反抗风暴，在复仇与命运抉择间迈向宇宙中心。",
    sourceFeed: "douban",
    remarks: "4K HDR",
  },
  {
    id: "douban-qingyunian2",
    title: "庆余年 第二季",
    subtitle: "古装 · 权谋 · 2024",
    year: "2024",
    category: "tv",
    rating: "8.3",
    poster: "https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2907693884.jpg",
    overview: "范闲假死归京后面对朝堂暗流与内库风波，在棋局深处逐一破局。",
    sourceFeed: "douban",
    remarks: "36集全",
  },
  {
    id: "bangumi-frieren",
    title: "葬送的芙莉莲",
    subtitle: "奇幻 · 冒险 · 2023",
    year: "2023",
    category: "anime",
    rating: "9.4",
    poster: "https://lain.bgm.tv/r/400/pic/cover/l/13/c5/400602_ZI8Y9.jpg",
    overview: "勇者一行人打倒魔王后，长寿精灵魔法使芙莉莲踏上重新理解人心与时间重量的旅途。",
    sourceFeed: "bangumi",
    remarks: "28话全",
  },
  {
    id: "hot-wanderingearth2",
    title: "流浪地球 2",
    subtitle: "科幻 · 灾难 · 2023",
    year: "2023",
    category: "movie",
    rating: "8.7",
    poster: "https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2885955777.jpg",
    overview: "太阳危机迫在眉睫，人类联合政府开启移山计划与数字生命之争。",
    sourceFeed: "hotlist",
    remarks: "HD",
  },
  {
    id: "douban-oppenheimer",
    title: "奥本海默",
    subtitle: "传记 · 历史 · 2023",
    year: "2023",
    category: "movie",
    rating: "9.1",
    poster: "https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2895524897.jpg",
    overview: "理论物理学家罗伯特·奥本海默主导曼哈顿计划，改写现代科学史与人类文明。",
    sourceFeed: "douban",
    remarks: "HDR",
  },
  {
    id: "hot-zhouchu",
    title: "周处除三害",
    subtitle: "动作 · 犯罪 · 2023",
    year: "2023",
    category: "movie",
    rating: "8.5",
    poster: "https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2904799866.jpg",
    overview: "通缉犯陈桂林在得知生命所剩无几后，决心仿效古人除掉榜单前两号通缉犯。",
    sourceFeed: "hotlist",
    remarks: "国语",
  },
  {
    id: "douban-changan",
    title: "长安三万里",
    subtitle: "动画 · 历史 · 2023",
    year: "2023",
    category: "anime",
    rating: "8.9",
    poster: "https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2892607250.jpg",
    overview: "安史之乱后吐蕃侵扰西南，老年高适回忆起自己与李白横跨半生的诗意羁绊。",
    sourceFeed: "douban",
    remarks: "168分钟",
  },
  {
    id: "hot-kowloon",
    title: "九龙城寨之围城",
    subtitle: "动作 · 港片 · 2024",
    year: "2024",
    category: "movie",
    rating: "8.3",
    poster: "https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2907271603.jpg",
    overview: "落难青年陈洛军误闯八十年代九龙城寨，结识挚友并共同守护城寨安宁。",
    sourceFeed: "hotlist",
    remarks: "粤语/国语",
  },
  {
    id: "douban-blossoms",
    title: "繁花",
    subtitle: "剧情 · 商战 · 2023",
    year: "2023",
    category: "tv",
    rating: "8.8",
    poster: "https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2902495233.jpg",
    overview: "九十年代初上海黄河路风云际会，阿宝在时代浪潮中历经浮沉完成蜕变。",
    sourceFeed: "douban",
    remarks: "30集全",
  },
  {
    id: "bangumi-dandadan",
    title: "胆大党 · DAN DA DAN",
    subtitle: "热血 · 奇幻 · 2024",
    year: "2024",
    category: "anime",
    rating: "8.6",
    poster: "https://lain.bgm.tv/r/400/pic/cover/l/4c/2f/467461_hZ6P9.jpg",
    overview: "相信幽灵的少女与迷信外星人的少年意外卷入都市传说与超自然对决。",
    sourceFeed: "bangumi",
    remarks: "更新中",
  },
  {
    id: "douban-singer",
    title: "歌手 2024 · 现场版",
    subtitle: "音乐 · 综艺 · 2024",
    year: "2024",
    category: "variety",
    rating: "7.9",
    poster: "https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2908378621.jpg",
    overview: "全程直播无修音音乐竞演舞台，中外实力唱将同台献声。",
    sourceFeed: "douban",
    remarks: "12期全",
  },
];

export interface DiscoverFeedResult {
  items: DiscoverCard[];
  origin: "remote" | "cached" | "fallback";
  updatedAt: number;
}
const cache = new Map<string, DiscoverFeedResult>();
export const DISCOVER_REFRESH_MS = 1000 * 60 * 10;

/** Mix the full pool and avoid repeating the previous lead item on a refresh. */
export function mixDiscoverCards(items: DiscoverCard[], previousId?: string): DiscoverCard[] {
  const mixed = Array.from(new Map(items.map((item) => [item.id, item])).values());
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
  }
  if (mixed.length > 1 && mixed[0].id === previousId) mixed.push(mixed.shift()!);
  return mixed.slice(0, 18);
}

interface DoubanSubject {
  id: string;
  title: string;
  rate?: string;
  cover?: string;
}

interface BangumiCalendarDay {
  items?: Array<{
    id: number;
    name: string;
    name_cn?: string;
    rating?: { score?: number };
    images?: { large?: string; common?: string };
    air_date?: string;
  }>;
}

/** Loads Douban / Bangumi / Hot recommendations with fallback to curated catalog on network failures. */
export async function fetchDiscoverFeed(
  feed: RecommendationSource,
  category: DiscoverCategory,
  force = false,
): Promise<DiscoverFeedResult> {
  const key = `${feed}:${category}`;
  const cached = cache.get(key);
  if (!force && cached && Date.now() - cached.updatedAt < DISCOVER_REFRESH_MS) {
    return cached;
  }

  try {
    let remote: DiscoverCard[] = [];
    if (feed === "douban" || feed === "hotlist") {
      const type = category === "tv" || category === "variety" || category === "anime" ? "tv" : "movie";
      const tag =
        category === "anime"
          ? "日本动画"
          : category === "variety"
            ? "综艺"
            : category === "tv"
              ? "热门"
              : "热门";
      const url = `https://movie.douban.com/j/search_subjects?type=${type}&tag=${encodeURIComponent(
        tag,
      )}&sort=${feed === "hotlist" ? "rank" : "recommend"}&page_limit=54&page_start=0`;
      const raw = await nativeHttpGet(url, { Referer: "https://movie.douban.com/" }, 7000);
      const parsed = JSON.parse(raw) as { subjects?: DoubanSubject[] };
      remote = (parsed.subjects ?? []).map((s) => ({
        id: `douban-${s.id}`,
        title: s.title,
        subtitle: `豆瓣 · ${category === "all" ? "精选" : tag}`,
        year: "",
        category: category === "all" ? "movie" : category,
        rating: s.rate || "暂无",
        poster: s.cover || "",
        overview: "",
        sourceFeed: feed,
      }));
    } else if (feed === "bangumi") {
      const raw = await nativeHttpGet("https://api.bgm.tv/calendar", {}, 7000);
      const days = JSON.parse(raw) as BangumiCalendarDay[];
      const seen = new Set<number>();
      for (const d of days) {
        for (const it of d.items ?? []) {
          if (seen.has(it.id)) continue;
          seen.add(it.id);
          remote.push({
            id: `bgm-${it.id}`,
            title: it.name_cn || it.name,
            subtitle: `Bangumi · ${(it.air_date ?? "").slice(0, 4) || "新番"}`,
            year: (it.air_date ?? "").slice(0, 4),
            category: "anime",
            rating: it.rating?.score ? it.rating.score.toFixed(1) : "暂无",
            poster: it.images?.large || it.images?.common || "",
            overview: it.name_cn && it.name_cn !== it.name ? `原名：${it.name}` : "Bangumi 每日放送新番。",
            sourceFeed: "bangumi",
          });
        }
      }
    }

    if (remote.length > 0) {
      const result: DiscoverFeedResult = {
        items: mixDiscoverCards(remote, cached?.items[0]?.id),
        origin: "remote",
        updatedAt: Date.now(),
      };
      cache.set(key, result);
      return result;
    }
  } catch {
    // Graceful fallback to offline-resilient curated catalog
  }

  if (cached && cached.origin !== "fallback") {
    const result: DiscoverFeedResult = { ...cached, items: mixDiscoverCards(cached.items, cached.items[0]?.id), origin: "cached" };
    cache.set(key, result);
    return result;
  }
  const result: DiscoverFeedResult = {
    items: mixDiscoverCards(filterCuratedCatalog(feed, category), cached?.items[0]?.id),
    origin: "fallback",
    updatedAt: 0,
  };
  cache.set(key, result);
  return result;
}

export function filterCuratedCatalog(
  feed: RecommendationSource,
  category: DiscoverCategory,
): DiscoverCard[] {
  const byCategory =
    category === "all"
      ? CURATED_DISCOVER_CATALOG
      : CURATED_DISCOVER_CATALOG.filter((c) => c.category === category);
  const byFeed = byCategory.filter((c) => c.sourceFeed === feed);
  return byFeed.length > 0 ? byFeed : byCategory;
}
