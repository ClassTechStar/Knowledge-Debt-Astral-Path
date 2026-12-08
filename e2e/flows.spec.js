/* global S -- 页面全局状态（只在 page.evaluate 内引用） */
// 核心闭环链路（审计 P2-5）：三条产品主线 + 返回键，逐条断言而不是只冒烟。
// ① 作答（2 对 1 错）→ 销账状态推进；② 计划 → 今日任务完成 → 快进一天；
// ③ 导出 → 清空 → 导入恢复一致；④ 三步导航后返回键逐级回退（不退出应用）。
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const os = require("os");
const path = require("path");

function pathOf(name) {
  return path.join(os.tmpdir(), name);
}

const EXTERNAL = /^https?:\/\/(api\.xiaomimimo\.com|cdn\.jsdelivr\.net|api\.duckduckgo\.com|api\.github\.com|zh\.wikipedia\.org)/;

test.beforeEach(async ({ page }) => {
  await page.route(EXTERNAL, (r) => r.abort());
  await page.goto("/astralpath-monolith.html");
  await expect(page.locator("#btnSeed")).toBeVisible();
  await page.waitForFunction(() => window.APDiag !== undefined);
  try {
    await page.waitForSelector("#helpModal", { state: "visible", timeout: 8000 });
    await page.click("#helpClose");
    await page.waitForSelector("#helpModal", { state: "hidden", timeout: 5000 });
  } catch (e) {
    /* 没出现就算了 */
  }
  await page.evaluate(() => window.APDiag && window.APDiag.clear());
  // 统一从示例教材起步：题库与图谱都是确定性的
  await page.click("#btnSeed");
  await expect(page.locator("#homeBook")).toContainText("节点", { timeout: 25_000 });
});

async function answerOne(page, correct) {
  await page.locator("#todayList [data-start]").first().click();
  await expect(page.locator("#quizBox [data-oi]").first()).toBeVisible({ timeout: 25_000 });
  const ci = await page.evaluate(() => (window._q ? window._q.ci : 0));
  const pick = correct ? ci : (ci + 1) % 4;
  await page.locator(`#quizBox [data-oi="${pick}"]`).click();
  await page.locator("#btnSub").click();
  await expect(page.locator("#fb")).toContainText("销账", { timeout: 15_000 });
}

test("闭环①：作答 2 对 1 错 → sale 状态与债务页联动", async ({ page }) => {
  const before = await page.evaluate(() => (S.logs || []).length);
  await page.click('#nav [data-p="today"]');
  await page.click("#btnLoadToday");
  await expect(page.locator("#todayList [data-start]").first()).toBeVisible({ timeout: 25_000 });

  await answerOne(page, true);
  await page.locator("#btnNextQ").click();
  await answerOne(page, true);
  await page.locator("#btnNextQ").click();
  await answerOne(page, false);

  const state = await page.evaluate(() => {
    const logs = (S.logs || []).length;
    const sales = Object.values(S.sale || {});
    return {
      logs,
      saleCount: sales.length,
      maxAtt: sales.reduce((m, x) => Math.max(m, (x && x.att) || 0), 0),
      statuses: sales.map((x) => x && x.status),
    };
  });
  expect(state.logs - before).toBeGreaterThanOrEqual(3);
  expect(state.saleCount).toBeGreaterThan(0);
  expect(state.maxAtt).toBeGreaterThanOrEqual(3);
  expect(state.statuses.some((s) => s === "repairing" || s === "cleared")).toBe(true);

  // 债务页能渲染（红边清单或明确的空态，不是白屏）
  await page.click('#nav [data-p="debt"]');
  await expect(page.locator("#p-debt")).toBeVisible({ timeout: 20_000 });
  expect((await page.locator("#debtList").innerHTML()).length).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.APDiag.count())).toBe(0);
});

test("闭环②：生成计划 → 作答完成今日任务 → 快进一天", async ({ page }) => {
  await page.click('#nav [data-p="debt"]');
  await page.click("#btnPlan");
  await page.waitForFunction(() => (S.plan || []).length > 0, null, { timeout: 60_000 });

  const dayBefore = await page.evaluate(() => S.day || 1);
  const kp = await page.evaluate(() => {
    const d = S.day || 1;
    const it = (S.plan || []).filter((x) => x.day === d)[0];
    return it ? it.kp : null;
  });
  expect(kp).toBeTruthy();

  await page.click('#nav [data-p="today"]');
  await page.click("#btnLoadToday");
  await answerOne(page, true);

  const done = await page.evaluate(() => {
    const d = S.day || 1;
    const it = (S.plan || []).filter((x) => x.day === d)[0];
    return it ? it.st : null;
  });
  expect(done).toBe("done");

  await page.click("#btnDay");
  const after = await page.evaluate(() => ({
    day: S.day,
    snap: window.__AP_LINK__.todaySnapshot(),
  }));
  expect(after.day).toBe(dayBefore + 1);
  expect(Array.isArray(after.snap.items)).toBe(true);
  expect(await page.evaluate(() => window.APDiag.count())).toBe(0);
});

test("闭环③：导出 JSON → 清空 → 导入恢复一致", async ({ page }) => {
  // 先制造一点可识别状态：作答一题
  await page.click('#nav [data-p="today"]');
  await page.click("#btnLoadToday");
  await answerOne(page, true);

  const exported = await page.evaluate(() => JSON.stringify(S));
  const before = JSON.parse(exported);

  await page.click('#nav [data-p="account"]');
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.click("#btnExport"),
  ]);
  const path = await download.path();
  const fileText = fs.readFileSync(path, "utf8");
  expect(JSON.parse(fileText).books.length).toBe(before.books.length);

  page.once("dialog", (d) => d.accept());
  await page.click("#btnWipe");
  await expect(page.locator("#dataLine")).toBeHidden();

  await page.click('#nav [data-p="account"]');
  page.once("dialog", (d) => d.accept());
  await page.setInputFiles("#dataFileInput", path);
  await expect(page.locator("#dataLine")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#dataLine")).toContainText("已导入");

  const restored = await page.evaluate(() => ({
    books: (S.books || []).length,
    plan: (S.plan || []).length,
    logs: (S.logs || []).length,
  }));
  expect(restored.books).toBe(before.books.length);
  expect(restored.plan).toBe((before.plan || []).length);
  expect(restored.logs).toBe((before.logs || []).length);
  expect(await page.evaluate(() => window.APDiag.count())).toBe(0);
});

test("课程包导入：模板 → 导入 → 切为当前教材", async ({ page }) => {
  const before = await page.evaluate(() => (S.books || []).length);
  const tpl = await page.evaluate(() => window.APCourseImport.template());
  const p = pathOf("ap-course-pack.json");
  fs.writeFileSync(p, tpl, "utf8");

  await page.click('#nav [data-p="materials"]');
  await page.setInputFiles("#coursePackFile", p);
  await page.waitForFunction((n) => (S.books || []).length === n + 1, before, { timeout: 15_000 });
  await expect(page.locator("#matStatus")).toContainText("已切为当前教材", { timeout: 15_000 });
  const after = await page.evaluate(() => ({
    books: (S.books || []).length,
    active: S.activeBookId,
    nodes: (S.books || []).find((b) => b.id === S.activeBookId).nodes.length,
  }));
  expect(after.books).toBe(before + 1);
  expect(after.active).toMatch(/^import-/);
  expect(after.nodes).toBe(3);
  expect(await page.evaluate(() => window.APDiag.count())).toBe(0);
});

test("返回键：三步导航后逐级回退，不退出应用", async ({ page }) => {
  await page.click('#nav [data-p="debt"]');
  await expect(page.locator("#p-debt")).toBeVisible();
  await page.click('#nav [data-p="today"]');
  await expect(page.locator("#p-today")).toBeVisible();
  await page.click('#nav [data-p="profile"]');
  await expect(page.locator("#p-profile")).toBeVisible();

  await page.goBack();
  await expect(page.locator("#p-today")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#p-debt")).toBeVisible();
  expect(await page.evaluate(() => window.APDiag.count())).toBe(0);
});
