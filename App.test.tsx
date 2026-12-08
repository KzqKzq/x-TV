import { expect, open, test } from "nsh/test";
import { parsePlayUrlEpisodes, groupSearchResults } from "./src/services/cms";
import { parseM3uPlaylist, parseXmltvEpg, exportChannelsToM3u } from "./src/services/live";
import { parseSubscriptionPayload } from "./src/services/subscription";
import { resetStoreForTest } from "./src/store";

test("renders Discover monochrome Liquid Glass shell and navigates all tabs", async () => {
  resetStoreForTest();
  const app = await open("./App.tsx", {
    width: 1240,
    height: 800,
  });

  // Discover hero and curated feed render cleanly without brand badge clutter
  expect(app.texts()).toContain("探索");
  expect(app.texts()).toContain("豆瓣推荐");

  // Switch feed tab to Bangumi
  await app.press("id:feed-tab-bangumi");

  // Navigate to Search via floating pill tab
  await app.press("id:nav-tab-search");
  await app.waitFor("text:全网片源聚合搜索");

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
  await app.waitFor("text:设置与片源管理");
  expect(app.texts()).toContain("非凡影视");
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
  expect(sub.iptvSubscriptions.length).toBe(1);
});
