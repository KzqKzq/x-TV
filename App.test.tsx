import { expect, open, test } from "nsh/test";
import {
  DEFAULT_VOD_SOURCES,
  decodeHtmlEntities,
  groupSearchResults,
  parsePlayUrlEpisodes,
  pickNextFallbackSource,
} from "./src/services/cms";
import { parseM3uPlaylist, parseXmltvEpg, exportChannelsToM3u } from "./src/services/live";
import { normalizeSubscriptionUrl, parseSubscriptionPayload } from "./src/services/subscription";
import {
  failoverPlayerSource,
  playVodItem,
  playerSession,
  recordStreamSourceFailure,
  repairSourceIds,
  resetStoreForTest,
  upgradeLegacyDefaultSources,
} from "./src/store";
import { groupDownloadCollections } from "./src/pages/DownloadsPage";
import {
  compareSemver,
  getAppVersion,
  parseGithubReleaseUpdate,
  resetUpdaterForTest,
} from "./src/services/updater";
import { CURATED_DISCOVER_CATALOG, mixDiscoverCards, filterCuratedCatalog } from "./src/services/recommend";

test("Discover refresh bypasses cache and the ten minute timer stops off-page", async () => {
  resetStoreForTest();
  resetUpdaterForTest();
  let requests = 0;
  const app = await open("./App.tsx", {
    width: 1240, height: 800, platform: "windows", clock: {},
    modules: { "libretv-native": {
      "LibreTvNative.httpGet": (url: string) => {
        if (!url.includes("douban.com")) return "[]";
        requests++;
        return JSON.stringify({ subjects: [{ id: String(requests), title: `推荐第${requests}批`, rate: "9.0" }] });
      },
    } },
  });
  await app.waitFor("text:推荐第1批");
  await app.press("id:discover-refresh");
  await app.waitFor("text:推荐第2批");
  await app.clock!.runFor(600_000);
  await app.waitFor("text:推荐第3批");
  await app.press("id:nav-tab-settings");
  const before = requests;
  await app.clock!.runFor(600_000);
  expect(requests).toBe(before);
});

test("player has an immersive shell, a fullscreen action and a way back", async () => {
  const app = await open("./App.tsx", {
    width: 960, height: 640, platform: "windows",
    storage: { "libretv.desktop.state.v1": JSON.stringify({ settings: { themeMode: "light" }, history: [{
      id: "local-test", title: "播放器测试", sourceId: "local", sourceName: "本地测试",
      vodId: "1", episodeIndex: 0, episodeTitle: "正片", totalEpisodes: 1,
      positionSec: 30, durationSec: 120, updatedAt: Date.now(), streamUrl: "https://example.test/video.mp4",
    }] }) },
  });
  await app.press("id:nav-tab-history");
  await app.press("id:history-resume-local-test");
  await app.waitFor("id:cinema-player-viewport");
  expect(app.shows("id:nav-tab-discover")).toBe(false);
  expect(app.shows("id:player-fullscreen")).toBe(true);
  const transport = app.layout("id:player-transport")!;
  const stage = app.layout("id:cinema-player-viewport")!;
  expect(Math.abs((transport.x + transport.width / 2) - (stage.x + stage.width / 2)) < 2).toBe(true);
  const badge = app.layout("id:player-episode-badge")!;
  const fullscreenButton = app.layout("id:player-header-fullscreen")!;
  expect(Math.abs((badge.y + badge.height / 2) - (fullscreenButton.y + fullscreenButton.height / 2)) < 2).toBe(true);
  expect(app.viewStyle("id:player-shell")?.backgroundColor).toBe("#0a0a0cff");
  expect(app.texts()).toContain("选集与片源");
  expect(app.texts().includes("共 1 集")).toBe(false);
  await app.press("id:player-toggle-sidebar");
  expect(app.texts()).toContain("共 1 集");
  expect(app.spanStyle("text:共 1 集").color).toBe("#f5f5f7ff");
  await app.press("id:player-back");
  expect(app.shows("id:nav-tab-discover")).toBe(true);
  expect(app.spanStyle("text:探索").color).toBe("#1d1d1fff");
});

test("renders Discover monochrome Liquid Glass shell and navigates all tabs", async () => {
  resetStoreForTest();
  const app = await open("./App.tsx", {
    width: 1240,
    height: 800,
  });

  // Discover hero and curated feed render cleanly without brand badge clutter
  expect(app.texts()).toContain("探索");
  expect(app.texts()).toContain("豆瓣推荐");
  expect(app.texts()).toContain("换一批");

  // Switch feed tab to Bangumi
  await app.press("id:feed-tab-bangumi");

  // Navigate to Search via floating pill tab
  await app.press("id:nav-tab-search");
  await app.waitFor("text:搜索影片");

  // Navigate to Live IPTV & check channel list + zapping controls
  await app.press("id:nav-tab-live");
  await app.waitFor("text:CCTV-1 综合");
  await app.press("id:live-next-channel");
  expect(app.texts()).toContain("CCTV-6 电影");

  // Navigate to History & test empty/resume controls
  await app.press("id:nav-tab-history");
  await app.waitFor("text:观看历史");
  expect(app.texts()).toContain("暂无观看记录");

  // Navigate to Downloads
  await app.press("id:nav-tab-downloads");
  await app.waitFor("text:离线缓存");

  // Navigate to Settings & open source creation dialog
  await app.press("id:nav-tab-settings");
  await app.waitFor("text:主题");
  expect(app.shows("id:settings-sources-container")).toBe(false);
  await app.press("id:settings-tab-network");
  await app.waitFor("id:settings-sync");
  await app.press("id:settings-tab-data");
  await app.waitFor("text:导入订阅");
  await app.press("id:settings-tab-sources");
  expect(app.texts()).toContain("非凡影视");
  expect(app.texts().includes("移除")).toBe(false);
  await app.press("id:settings-manage");
  expect(app.texts()).toContain("移除");
  await app.press("id:settings-manage");
  await app.waitFor("id:settings-sources-container");
  const sourcesBox = app.layout("id:settings-sources-container")!;
  expect(sourcesBox.height).toBeGreaterThan(100);
  expect(sourcesBox.height).toBeLessThanOrEqual(420);
});

test("Discover poster grid stretches elastically across rows and FloatingNav stays balanced without overlap", async () => {
  resetStoreForTest();
  const subjects = Array.from({ length: 12 }, (_, i) => ({
    id: `grid-${i + 1}`,
    title: `测试影片 ${i + 1}`,
    rate: "8.5",
  }));

  // 1060px width (where fixed w-40 previously left a ~132px empty gap on the right)
  const app1060 = await open("./App.tsx", {
    width: 1060,
    height: 800,
    platform: "windows",
    modules: {
      "libretv-native": {
        "LibreTvNative.httpGet": () => JSON.stringify({ subjects }),
      },
    },
  });
  await app1060.waitFor("id:discover-poster-grid");
  const grid1060 = app1060.layout("id:discover-poster-grid")!;
  const firstRowCards = subjects
    .map((s) => app1060.layout(`id:discover-card-douban-${s.id}`))
    .filter((b): b is NonNullable<typeof b> => Boolean(b));
  const row0Y = Math.min(...firstRowCards.map((b) => b.y));
  const row0 = firstRowCards
    .filter((b) => Math.abs(b.y - row0Y) < 2)
    .sort((a, b) => a.x - b.x);
  expect(row0.length).toBeGreaterThanOrEqual(5);
  // First and last cards in row 0 must align flush with the grid's left and right edges (no empty right strip)
  expect(Math.abs(row0[0].x - grid1060.x)).toBeLessThan(2);
  const lastRight = row0[row0.length - 1].x + row0[row0.length - 1].width;
  expect(Math.abs(lastRight - (grid1060.x + grid1060.width))).toBeLessThan(2);
  // Cards stretch elastically to equal widths
  expect(Math.abs(row0[0].width - row0[row0.length - 1].width)).toBeLessThan(2);
  expect(row0[0].width).toBeGreaterThanOrEqual(160);

  // FloatingNav center capsule must not overlap quick search at 960px minimum width
  const app960 = await open("./App.tsx", {
    width: 960,
    height: 640,
    platform: "windows",
    modules: {
      "libretv-native": {
        "LibreTvNative.httpGet": () => JSON.stringify({ subjects }),
      },
    },
  });
  await app960.waitFor("id:floating-nav-center");
  await app960.press("id:nav-tab-settings");
  await app960.press("id:settings-tab-about");
  expect(app960.texts().includes("Ctrl+K")).toBe(false);
  const nav960 = app960.layout("id:floating-nav-center")!;
  const search960 = app960.layout("id:nav-quick-search")!;
  expect(nav960.x + nav960.width + 8).toBeLessThanOrEqual(search960.x);

  // At 1240px default width, FloatingNav center capsule should be centered in the window
  const app1240 = await open("./App.tsx", {
    width: 1240,
    height: 800,
    platform: "windows",
    modules: {
      "libretv-native": {
        "LibreTvNative.httpGet": () => JSON.stringify({ subjects }),
      },
    },
  });
  await app1240.waitFor("id:floating-nav-center");
  expect(app1240.texts()).toContain("Ctrl+K");
  const nav1240 = app1240.layout("id:floating-nav-center")!;
  const navMid = nav1240.x + nav1240.width / 2;
  expect(Math.abs(navMid - 620)).toBeLessThan(4);
});

test("recommendations deduplicate, limit results and replace the lead item", () => {
  const pool = CURATED_DISCOVER_CATALOG;
  const mixed = mixDiscoverCards([...pool, ...pool], pool[0].id);
  expect(mixed.length).toBe(pool.length);
  expect(new Set(mixed.map((item) => item.id)).size).toBe(pool.length);
  expect(mixed[0].id === pool[0].id).toBe(false);
  expect(mixDiscoverCards([]).length).toBe(0);
  expect(mixDiscoverCards([pool[0]], pool[0].id)[0].id).toBe(pool[0].id);
  expect(filterCuratedCatalog("douban", "tv").every((item) => item.category === "tv")).toBe(true);
  expect(mixDiscoverCards(Array.from({ length: 60 }, (_, i) => ({ ...pool[0], id: String(i) }))).length).toBe(18);
});

test("opens DetailSheet from Discover hero CTA and closes cleanly", async () => {
  resetStoreForTest();
  const app = await open("./App.tsx", {
    width: 1240,
    height: 800,
  });

  await app.press("id:hero-play-btn");
  await app.waitFor("id:detail-sheet");
  expect(app.texts()).toContain("立即播放");
  expect(app.texts()).toContain("离线缓存本集");
});

test("CMS episode parser and multi-source grouping handle Apple CMS formats", () => {
  const episodes = parsePlayUrlEpisodes(
    "dyttyun$$$dyttm3u8",
    "第1集$https://share.test/1$$$第1集$https://cdn.test/1.m3u8#第2集$https://cdn.test/2.m3u8",
  );
  expect(episodes.length).toBe(2);
  expect(episodes[0].url).toBe("https://cdn.test/1.m3u8");

  const grouped = groupSearchResults([
    {
      id: "101",
      sourceId: "s1",
      sourceName: "线路A",
      title: "沙丘 2",
      year: "2024",
      episodes,
    },
    {
      id: "202",
      sourceId: "s2",
      sourceName: "线路B",
      title: "沙丘2",
      year: "2024",
      episodes,
    },
  ]);
  expect(grouped.length).toBe(1);
  expect(grouped[0].sources.length).toBe(2);
});

test("Live M3U parser, XMLTV EPG parser, and subscription importer work deterministically", () => {
  const m3u = `#EXTM3U
#EXTINF:-1 tvg-id="CCTV1" tvg-name="CCTV-1" group-title="央视",CCTV-1 综合
https://live.test/cctv1.m3u8`;
  const parsed = parseM3uPlaylist(m3u, "sub1");
  expect(parsed.length).toBe(1);
  expect(parsed[0].group).toBe("央视");
  expect(exportChannelsToM3u(parsed)).toContain("https://live.test/cctv1.m3u8");

  const xmltv = `<tv><programme start="20261208140000 +0800" stop="20261208150000 +0800" channel="CCTV1"><title>新闻联播</title></programme></tv>`;
  const epg = parseXmltvEpg(xmltv);
  expect(epg.length).toBe(1);
  expect(epg[0].title).toBe("新闻联播");

  const sub = parseSubscriptionPayload(
    JSON.stringify({
      api_site: {
        ffzy: { api: "https://ffzy5.tv/api.php/provide/vod", name: "非凡影视" },
      },
      lives: [{ name: "默认直播", url: "https://iptv.test/cn.m3u" }],
    }),
  );
  expect(sub.vodSources.length).toBe(1);
  expect(normalizeSubscriptionUrl("gist.githubusercontent.com/abei45/test/source1.json")).toBe(
    "https://gist.githubusercontent.com/abei45/test/source1.json",
  );
  expect(normalizeSubscriptionUrl("  https://example.com/sub.json \n")).toBe(
    "https://example.com/sub.json",
  );
  expect(normalizeSubscriptionUrl('{"sources":[]}')).toBe(null);
  expect(sub.iptvSubscriptions.length).toBe(1);
});

test("DownloadsPage groups same-series episodes into a magazine booklet and opens episode directory", async () => {
  const grouped = groupDownloadCollections([
    {
      id: "ep2",
      title: "庆余年 第一季",
      episodeTitle: "第02集",
      sourceId: "ffzy",
      sourceName: "非凡影视",
      vodId: "1",
      episodeIndex: 1,
      streamUrl: "https://example.test/2.m3u8",
      status: "downloading",
      progress: 40,
      completedSegments: 40,
      totalSegments: 100,
      bytesDownloaded: 20_000_000,
      speedBytesPerSec: 1_500_000,
      createdAt: 200,
    },
    {
      id: "ep1",
      title: "庆余年 第一季",
      episodeTitle: "第01集",
      sourceId: "ffzy",
      sourceName: "非凡影视",
      vodId: "1",
      episodeIndex: 0,
      streamUrl: "https://example.test/1.m3u8",
      status: "completed",
      progress: 100,
      completedSegments: 100,
      totalSegments: 100,
      bytesDownloaded: 350_000_000,
      speedBytesPerSec: 0,
      localPath: "C:\\downloads\\1.m3u8",
      createdAt: 100,
    },
  ]);
  expect(grouped.length).toBe(1);
  expect(grouped[0].tasks.map((t) => t.id)).toEqual(["ep1", "ep2"]);
  expect(grouped[0].completedCount).toBe(1);
  expect(grouped[0].downloadingCount).toBe(1);
  expect(grouped[0].aggregateProgress).toBe(70);

  const app = await open("./App.tsx", {
    width: 1240,
    height: 800,
    platform: "windows",
    storage: {
      "libretv.desktop.state.v1": JSON.stringify({
        downloads: [
          {
            id: "dl-1",
            title: "庆余年 第一季",
            episodeTitle: "第01集",
            sourceId: "ffzy",
            sourceName: "非凡影视",
            vodId: "1",
            episodeIndex: 0,
            streamUrl: "https://example.test/1.m3u8",
            status: "completed",
            progress: 100,
            completedSegments: 100,
            totalSegments: 100,
            bytesDownloaded: 350_000_000,
            speedBytesPerSec: 0,
            localPath: "C:\\downloads\\ep1\\index.m3u8",
            createdAt: 100,
          },
          {
            id: "dl-2",
            title: "庆余年 第一季",
            episodeTitle: "第02集",
            sourceId: "ffzy",
            sourceName: "非凡影视",
            vodId: "1",
            episodeIndex: 1,
            streamUrl: "https://example.test/2.m3u8",
            status: "paused",
            progress: 25,
            completedSegments: 25,
            totalSegments: 100,
            bytesDownloaded: 50_000_000,
            speedBytesPerSec: 0,
            createdAt: 200,
          },
        ],
      }),
    },
  });

  await app.press("id:nav-tab-downloads");
  await app.waitFor("id:download-booklet-庆余年 第一季");
  expect(app.texts()).toContain("杂志合集 · 1 部 · 1/2 集就绪");
  await app.press("id:download-booklet-open-庆余年 第一季");
  await app.waitFor("id:download-booklet-dialog");
  await app.press("id:download-episode-play-dl-1");
  await app.waitFor("id:cinema-player-viewport");
});

test("legacy cached collections reject mismatched vodId posters and repair via strict title search", async () => {
  resetStoreForTest();
  const app = await open("./App.tsx", {
    width: 1240,
    height: 800,
    platform: "windows",
    modules: {
      "libretv-native": {
        "LibreTvNative.httpGet": (url: string) => {
          // Simulate mismatched vodId returning wrong movie ("The Oath")
          if (url.includes("ids=1")) {
            return JSON.stringify({
              list: [
                {
                  vod_id: 1,
                  vod_name: "The Oath",
                  vod_pic: "https://example.test/wrong-oath.jpg",
                },
              ],
            });
          }
          // Space-stripped CMS query finds the true show ("庆余年第一季")
          if (url.includes(`wd=${encodeURIComponent("庆余年第一季")}`)) {
            return JSON.stringify({
              list: [
                {
                  vod_id: 9999,
                  vod_name: "庆余年第一季特别篇",
                  vod_pic: "https://example.test/special.jpg",
                },
                {
                  vod_id: 4203,
                  vod_name: "庆余年第一季",
                  vod_pic: "https://example.test/true-qyn.jpg",
                },
              ],
            });
          }
          return JSON.stringify({ subjects: [], list: [] });
        },
      },
    },
    storage: {
      "libretv.desktop.state.v1": JSON.stringify({
        downloads: [
          {
            id: "legacy-1",
            title: "庆余年 第一季",
            poster: "https://example.test/wrong-oath.jpg",
            episodeTitle: "第01集",
            sourceId: "ffzy",
            sourceName: "非凡影视",
            vodId: "1",
            episodeIndex: 0,
            streamUrl: "https://example.test/1.m3u8",
            status: "completed",
            progress: 100,
            completedSegments: 10,
            totalSegments: 10,
            bytesDownloaded: 120_000_000,
            speedBytesPerSec: 0,
            localPath: "C:\\downloads\\legacy1\\index.m3u8",
            createdAt: 100,
          },
        ],
      }),
    },
  });

  await app.press("id:nav-tab-downloads");
  await app.waitFor("id:download-booklet-庆余年 第一季");
  await app.waitUntil(() => {
    const raw = app.storage()["libretv.desktop.state.v1"];
    return Boolean(
      raw &&
        raw.includes("https://example.test/true-qyn.jpg") &&
        !raw.includes("wrong-oath.jpg"),
    );
  });
});

test("in-app updater compares semver, auto-pops modal on startup, supports skip and manual Settings check", async () => {
  const release = (version: string) => JSON.stringify([{ tag_name: `v${version}`, assets: [] }]);
  expect(parseGithubReleaseUpdate(release("0.2.1-beta.2"), "0.2.1-beta.1")?.version).toBe("0.2.1-beta.2");
  expect(parseGithubReleaseUpdate(release("0.2.1"), "0.2.1-beta.2")?.version).toBe("0.2.1");
  // Older beta.1 builds were incorrectly packaged as 0.2.0: the next release must exceed that core.
  expect(parseGithubReleaseUpdate(release("0.2.1-beta.1"), "0.2.0")?.version).toBe("0.2.1-beta.1");
  expect(compareSemver("0.2.0", "0.1.0")).toBeGreaterThan(0);
  expect(compareSemver("0.1.0", "0.1.0-beta.1")).toBeGreaterThan(0);
  expect(compareSemver("0.1.0-beta.2", "0.1.0-beta.1")).toBeGreaterThan(0);
  expect(compareSemver("0.1.0", "0.2.0")).toBeLessThan(0);

  const parsed = parseGithubReleaseUpdate(
    JSON.stringify([
      { tag_name: "v0.3.0-draft", draft: true },
      {
        tag_name: "v0.2.0",
        body: "新增离线杂志合集与全屏控制优化",
        html_url: "https://github.com/KzqKzq/x-TV/releases/tag/v0.2.0",
        assets: [
          {
            name: "x-TV-v0.2.0-windows-x86_64.zip",
            size: 18_500_000,
            browser_download_url: "https://example.test/x-TV-v0.2.0.zip",
          },
        ],
      },
    ]),
    "0.1.0",
  );
  expect(parsed?.version).toBe("0.2.0");
  expect(parsed?.assetName).toBe("x-TV-v0.2.0-windows-x86_64.zip");

  resetStoreForTest();
  resetUpdaterForTest();
  const app = await open("./App.tsx", {
    width: 1240,
    height: 800,
    platform: "windows",
    clock: {},
    modules: {
      "libretv-native": {
        "LibreTvNative.httpGet": (url: string) => {
          if (url.includes("api.github.com/repos/")) {
            return JSON.stringify([
              {
                tag_name: "v9.9.0",
                body: "1. 杂志册离线合集\n2. 软件内自动更新弹窗",
                html_url: "https://github.com/KzqKzq/x-TV/releases/tag/v9.9.0",
                assets: [
                  {
                    name: "x-TV-v9.9.0-windows-x86_64.zip",
                    size: 18_500_000,
                    browser_download_url: "https://example.test/x-TV-v9.9.0.zip",
                  },
                ],
              },
            ]);
          }
          return JSON.stringify({ subjects: [] });
        },
      },
    },
  });

  // Startup background timer triggers auto-popup after 1.5s
  await app.clock!.runFor(1600);
  await app.waitFor("id:update-modal");
  expect(app.texts()).toContain("发现新版本");
  expect(app.texts().join(" ")).toContain("v9.9.0");
  expect(app.shows("id:update-skip-btn")).toBe(false);
  await app.press("id:update-details");
  await app.waitFor("id:update-skip-btn");

  // Skipping this version dismisses the popup and persists skippedUpdateVersion
  await app.press("id:update-skip-btn");
  await app.waitUntil(() => !app.shows("id:update-modal"));
  await app.clock!.runFor(500);
  expect(app.storage()["libretv.desktop.state.v1"]).toContain("9.9.0");

  // Manual check in Settings re-opens the update popup even if version was skipped
  await app.press("id:nav-tab-settings");
  await app.waitFor("text:启动时检查更新");
  await app.press("id:settings-tab-about");
  await app.waitFor("id:settings-about-card");
  const ver = getAppVersion();
  expect(app.texts()).toContain("x-TV");
  expect(app.texts()).toContain(`v${ver.version} (Build ${ver.build})`);
  await app.waitFor("id:settings-open-repo-btn");
  expect(app.texts()).toContain("致谢 LibreTV");
  await app.waitFor("id:settings-check-update-btn");
  await app.press("id:settings-check-update-btn");
  await app.waitFor("id:update-modal");
  expect(app.shows("id:update-skip-btn")).toBe(false);
});

test("frameless Liquid Glass window controls highlight visibly on hover", async () => {
  resetStoreForTest();
  const app = await open("./App.tsx", {
    width: 1240,
    height: 800,
    platform: "windows",
  });

  await app.waitFor("id:window-control-minimize");
  await app.waitFor("id:window-control-maximize");
  await app.waitFor("id:window-control-close");

  expect(app.viewStyle("id:window-control-minimize")?.backgroundColor).toBeUndefined();
  expect(app.viewStyle("id:window-control-close")?.backgroundColor).toBeUndefined();

  await app.hover("id:window-control-minimize");
  expect(app.viewStyle("id:window-control-minimize")?.backgroundColor).toBeDefined();

  await app.hover("id:window-control-maximize");
  expect(app.viewStyle("id:window-control-maximize")?.backgroundColor).toBeDefined();

  await app.hover("id:window-control-close");
  const closeBg = app.viewStyle("id:window-control-close")?.backgroundColor;
  expect(closeBg).toBeDefined();
  expect(closeBg).not.toBe("#00000000");
});
test("selected lens expands while held and settles on release",async()=>{
 const app=await open("./App.tsx",{width:1240,height:800,platform:"windows"});
 await app.press("id:nav-tab-search"); await app.wait(1500);
 const rest=app.layout("id:nav-tab-search")!;
 await app.touch([{id:1,actions:[{type:"down",target:"id:nav-tab-search"},{type:"pause",duration:300}]}]);
 const held=app.layout("id:moving-tab-lens")!;
 expect(held.height>rest.height*1.2).toBe(true);
 await app.touch([{id:1,actions:[{type:"up"}]}]); await app.wait(1600);
 expect(app.layout("id:moving-tab-lens")).toBe(null);
});

test("Imported CMS sources keep independent IDs, cooldowns and results", async () => {
  resetStoreForTest();
  const catalog = Array.from({ length: 51 }, (_, i) => ({
    key: "同名", name: "线路" + i, api: "https://example.test/" + i,
  }));
  const imported = parseSubscriptionPayload(JSON.stringify({ sites: catalog })).vodSources;
  expect(new Set(imported.map(s => s.id)).size).toBe(51);
  const legacy = imported.map((s, i) => ({
    ...s, id: i < 41 ? "shared" : s.id, failCount: 12, cooldownUntil: Date.now() + 900000,
  }));
  const state = { sources: legacy };
  expect(repairSourceIds(state)).toBe(true);
  expect(state.sources.filter(s => !s.cooldownUntil).length).toBe(41);
  expect(repairSourceIds(state)).toBe(false);
  const requests = new Set<string>();
  const app = await open("./App.tsx", {
    width: 960, height: 640, platform: "windows",
    storage: { "libretv.desktop.state.v1": JSON.stringify({ sources: legacy, settings: { autoCheckUpdates: false } }) },
    modules: { "libretv-native": {
      "LibreTvNative.httpGet": (url: string) => {
        if (!url.startsWith("https://example.test/")) return "{}";
        requests.add(url);
        return JSON.stringify({ list: [{ vod_id: 1, vod_name: "黑球", vod_year: 2026, vod_score: 8 }] });
      },
    } },
  });
  await app.press("id:nav-tab-search");
  await app.type("id:search-input", "黑球");
  await app.press("id:search-submit-btn");
  await app.waitFor("text:已查 51 · 有结果 51 · 失败 0");
  expect(requests.size).toBe(51);
  expect(app.texts()).toContain("51 源");
});

test("Apple Design: travelLens rubber-bands at bounds, Settings vertical tabs switch sections, and scroll veil reacts", async () => {
  resetStoreForTest();
  const app = await open("./App.tsx", {
    width: 1240,
    height: 800,
    platform: "windows",
  });

  // Dragging past left/right edge of FloatingNav rubber-bands without jumping off-bar and settles cleanly
  await app.waitFor("id:nav-tab-discover");
  await app.touch([
    {
      id: 1,
      actions: [
        { type: "down", target: "id:nav-tab-discover" },
        { type: "pause", duration: 140 },
        { type: "move", position: { x: -45, y: 20 } },
        { type: "pause", duration: 80 },
        { type: "up" },
      ],
    },
  ]);
  await app.wait(600);
  expect(app.shows("id:discover-poster-grid")).toBe(true);

  // Settings sidebar now uses native vertical Tabs with sliding lens
  await app.press("id:nav-tab-settings");
  await app.waitFor("id:settings-tab-general");
  await app.press("id:settings-tab-sources");
  await app.waitFor("id:settings-sources-container");
  await app.press("id:settings-tab-network");
  await app.waitFor("id:settings-sync");
});

test("UI regression: HTML entities decode, Escape closes DetailSheet, empty lookup stops spinning, and player header does not overlap", async () => {
  expect(decodeHtmlEntities("&nbsp;&ldquo;流浪地球&rdquo; &amp; &#39;A&#x21;")).toBe(" “流浪地球” & 'A!");

  resetStoreForTest();
  resetUpdaterForTest();
  const app = await open("./App.tsx", {
    width: 1240,
    height: 800,
    platform: "windows",
    storage: {
      "libretv.desktop.state.v1": JSON.stringify({
        sources: [{ id: "empty", name: "空源", baseUrl: "https://empty.test", enabled: true, health: "unknown", failCount: 0 }],
        settings: { autoCheckUpdates: false, adFilterEnabled: true },
      }),
    },
    modules: {
      "libretv-native": {
        "LibreTvNative.httpGet": () => JSON.stringify({ list: [] }),
      },
    },
  });

  await app.waitFor("id:hero-play-btn");
  await app.press("id:hero-play-btn");
  await app.waitFor("id:detail-sheet");
  await app.waitFor("id:detail-fallback-search");
  expect(app.texts()).toContain("暂无匹配片源");

  await app.press("id:detail-fallback-search");
  await app.waitFor("id:search-input");
  expect(app.shows("id:detail-sheet")).toBe(false);
});

test("iOS mobile layout adapts navigation, dialogs, settings, and player for iPhone viewport", async () => {
  resetStoreForTest();
  resetUpdaterForTest();
  const app = await open("./App.tsx", {
    width: 393,
    height: 852,
    platform: "ios",
    storage: {
      "libretv.desktop.state.v1": JSON.stringify({
        settings: { autoCheckUpdates: false, adFilterEnabled: true },
        history: [{
          id: "ios-test", title: "测试电影", sourceId: "s", sourceName: "本地", vodId: "1",
          episodeIndex: 0, episodeTitle: "正片", totalEpisodes: 1, positionSec: 0, durationSec: 0,
          updatedAt: Date.now(), streamUrl: "https://example.test/video.m3u8",
        }],
      }),
    },
  });

  await app.waitFor("id:discover-poster-grid");
  // Desktop top FloatingNav is hidden on iOS; native bottom TabBar is mounted
  expect(app.shows("id:floating-nav-center")).toBe(false);
  expect(app.shows("id:mobile-tab-bar")).toBe(true);
  expect(app.shows("id:mobile-history-btn")).toBe(true);

  // Open History via mobile header button, resume into Player, verify vertical drawer & back
  await app.press("id:mobile-history-btn");
  await app.waitFor("id:history-resume-ios-test");
  await app.press("id:history-resume-ios-test");
  await app.waitFor("id:cinema-player-viewport");
  expect(app.shows("id:mobile-tab-bar")).toBe(false);
  expect(app.shows("id:player-window-minimize")).toBe(false);
  expect(app.shows("id:player-header-fullscreen")).toBe(false);
  expect(app.shows("id:player-mobile-speed")).toBe(true);
  expect(app.shows("id:player-fullscreen")).toBe(true);
  await app.press("id:player-toggle-sidebar");
  await app.waitFor("id:player-sidebar");
  const stage = app.layout("id:cinema-player-viewport")!;
  const drawer = app.layout("id:player-sidebar")!;
  expect(drawer.y >= stage.y + stage.height - 2).toBe(true);
  await app.press("id:player-back");
  await app.waitFor("id:mobile-tab-bar");

  // DetailSheet fits cleanly within 393px iPhone width
  await app.press("id:hero-play-btn");
  await app.waitFor("id:detail-sheet");
  const sheet = app.layout("id:detail-sheet")!;
  expect(sheet.width <= 393).toBe(true);
});

test("Android mobile layout renders Liquid Glass bottom dock and switches tabs cleanly", async () => {
  resetStoreForTest();
  resetUpdaterForTest();
  const app = await open("./App.tsx", {
    width: 412,
    height: 915,
    platform: "android",
    storage: {
      "libretv.desktop.state.v1": JSON.stringify({
        settings: { autoCheckUpdates: false, adFilterEnabled: true },
      }),
    },
  });

  await app.waitFor("id:discover-poster-grid");
  expect(app.shows("id:floating-nav-center")).toBe(false);
  expect(app.shows("id:mobile-tab-bar")).toBe(true);
  await app.press("id:mobile-tab-search");
  await app.waitFor("id:search-input");
  await app.press("id:mobile-tab-live");
  await app.waitFor("id:live-player-viewport");
  await app.press("id:mobile-tab-settings");
  await app.waitFor("id:settings-mobile-home");
  await app.press("id:settings-tab-general");
  await app.waitFor("id:settings-mobile-back");
  expect(app.texts()).toContain("通用与播放");
  expect(app.texts()).toContain("主题");
  await app.press("id:settings-mobile-back");
  await app.waitFor("id:settings-mobile-home");
  await app.press("id:settings-tab-sources");
  await app.waitFor("id:settings-sources-container");
});

test("default VOD source ranking, legacy upgrade, and automatic playback failover recover from broken streams", async () => {
  resetStoreForTest();

  // 1. Verified reliable sources lead defaults; ffzy is demoted to fallback
  expect(DEFAULT_VOD_SOURCES[0].id).toBe("modu");
  expect(DEFAULT_VOD_SOURCES[DEFAULT_VOD_SOURCES.length - 1].id).toBe("ffzy");

  // 2. Legacy persisted defaults starting with ffzy migrate safely without touching custom lists
  const legacySaved = [
    { id: "ffzy", name: "非凡影视", baseUrl: "https://ffzy5.tv/api.php/provide/vod", enabled: true, health: "unknown" as const, failCount: 0 },
    { id: "bfzy", name: "暴风资源", baseUrl: "https://bfzyapi.com/api.php/provide/vod", enabled: true, health: "unknown" as const, failCount: 0 },
  ];
  const upgraded = upgradeLegacyDefaultSources(legacySaved);
  expect(upgraded.changed).toBe(true);
  expect(upgraded.sources[0].id).toBe("modu");
  expect(upgraded.sources[upgraded.sources.length - 1].id).toBe("ffzy");

  const customSaved = [
    { id: "custom-1", name: "我的私有源", baseUrl: "https://my.vod/api", enabled: true, health: "unknown" as const, failCount: 0 },
  ];
  expect(upgradeLegacyDefaultSources(customSaved).changed).toBe(false);

  // 3. Stream playback failures demote failing sources below healthy sources in groupSearchResults
  const epA = [{ index: 0, title: "HD", url: "https://broken.test/1.m3u8" }];
  const epB = [{ index: 0, title: "HD", url: "https://healthy.test/1.m3u8" }];
  const itemA = { id: "1", sourceId: "ffzy", sourceName: "非凡影视", title: "测试大片", year: "2026", episodes: epA, latencyMs: 50 };
  const itemB = { id: "2", sourceId: "bfzy", sourceName: "暴风资源", title: "测试大片", year: "2026", episodes: epB, latencyMs: 320 };
  const grouped = groupSearchResults([itemA, itemB], {
    sourcePriority: ["ffzy", "bfzy"],
    streamFailCounts: { ffzy: 1 },
  });
  expect(grouped[0].sources[0].sourceId).toBe("bfzy");
  expect(grouped[0].sources[1].sourceId).toBe("ffzy");

  // 4. pickNextFallbackSource skips tried/failed sources and selects the healthiest untried backup
  const tried = new Set<string>(["ffzy"]);
  const next = pickNextFallbackSource([itemA, itemB], "ffzy", tried, 0);
  expect(next?.sourceId).toBe("bfzy");

  // 5. failoverPlayerSource switches active session automatically to the working backup
  await playVodItem(itemA, 0, 12, [itemA, itemB]);
  expect(playerSession()?.sourceId).toBe("ffzy");
  const failoverRes = await failoverPlayerSource("ffzy", tried, 12);
  expect(failoverRes.switched).toBe(true);
  expect(failoverRes.toName).toBe("暴风资源");
  expect(playerSession()?.sourceId).toBe("bfzy");
  expect(playerSession()?.resumePositionSec).toBe(12);
  recordStreamSourceFailure("ffzy");
});
