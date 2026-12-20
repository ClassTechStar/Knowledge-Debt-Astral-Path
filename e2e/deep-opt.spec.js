// 深度优化链路（duoduo 映射）：激励 / 星穹挑战 / 路径视图 / 候选题 / 多厂商 / 题型判题
const { test, expect } = require("@playwright/test");

/* global S -- 页面全局状态（只在 page.evaluate 内引用） */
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
  await page.click("#btnSeed");
  await expect(page.locator("#homeBook")).toContainText("节点", { timeout: 25_000 });
});

test("激励：首页模式切换 + 每日目标进度 + 学途里程", async ({ page }) => {
  await expect(page.locator("#homeMode .seg button")).toHaveCount(2);
  await expect(page.locator("#goalPanelHome")).toContainText("每日目标");
  await expect(page.locator("#goalPanelHome")).toContainText("学途里程");
  const goal = await page.evaluate(() => window.APSelectors.dailyGoal(S));
  expect(goal).toBe(20);
});

test("六类题型判题：fill_blank 规范化 / 多选集合 / 排序", async ({ page }) => {
  const r = await page.evaluate(() => ({
    fill: window.APQuestionJudge.judge({ answer_kind: "fill_blank", answers: ["借贷"] }, " 借贷。"),
    multi: window.APQuestionJudge.judge({ answer_kind: "multiple_choice", options: ["A", "B", "C", "D"], correct: [0, 1] }, [1, 0]),
    order: window.APQuestionJudge.judge({ answer_kind: "ordering", items: ["甲", "乙", "丙"] }, [0, 1, 2]),
    bad: window.APQuestionJudge.judge({ answer_kind: "essay" }, "x")
  }));
  expect(r).toEqual({ fill: true, multi: true, order: true, bad: false });
});

test("星穹挑战：练习轨不进销账公式，记录进 practiceLogs", async ({ page }) => {
  await page.click('#nav [data-p="home"]');
  await page.click('#homeMode [data-mode="challenge"]');
  await expect(page.locator("#p-today")).toBeVisible();
  await expect(page.locator("#challengePanel")).toBeVisible();
  await page.click("#btnChallengeStart");
  await expect(page.locator("#quizBox [data-oi]").first()).toBeVisible({ timeout: 15_000 });
  const ci = await page.evaluate(() => (window._q ? (window._q.ci != null ? window._q.ci : window._q.correct_index) : 0));
  await page.locator(`#quizBox [data-oi="${ci}"]`).first().click();
  await page.click("#btnSub");
  const st = await page.evaluate(() => ({
    practice: (S.practiceLogs || []).length,
    sale: Object.keys(S.sale || {}).length,
    logs: (S.logs || []).length,
    checkins: Object.keys(S.checkins || {}).length
  }));
  expect(st.practice).toBe(1);
  expect(st.sale).toBe(0);
  expect(st.logs).toBe(0);
  expect(st.checkins).toBeGreaterThanOrEqual(1);
  await expect(page.locator("#feedbackPanel")).toBeVisible();
});

test("计划路径视图：14 个节点，点击切换日期", async ({ page }) => {
  await page.click('#nav [data-p="debt"]');
  await page.locator('[data-debtact="demo"]').click();
  await expect(page.locator("#debtMsg")).toContainText("已载入演示诊断", { timeout: 20_000 });
  await page.click("#btnPlan");
  await page.waitForFunction(() => (S.plan || []).length > 0, null, { timeout: 60_000 });
  await page.click("#btnPlanPath");
  await expect(page.locator("#planPathBox .path-node")).toHaveCount(14);
  await page.locator('#planPathBox .path-node[data-path-day="5"]').click();
  expect(await page.evaluate(() => S.day)).toBe(5);
  await page.click("#btnPlanList");
  await expect(page.locator("#planBox")).toBeVisible();
});

test("画像：打卡月历 + 12 项成就徽章墙", async ({ page }) => {
  await page.click('#nav [data-p="profile"]');
  await expect(page.locator("#badgeWall .badge-card")).toHaveCount(12);
  await expect(page.locator("#checkinCal .cal-grid")).toBeVisible();
  await expect(page.locator("#badgeSummary")).toContainText("项成就");
});

test("候选题：AI 出题（演示）→ 预览编辑 → 一键全收入库", async ({ page }) => {
  const before = await page.evaluate(() => (S.books.find((b) => b.id === S.activeBookId).qs || []).length);
  await page.click('#nav [data-p="today"]');
  await page.click("#btnAiQuiz");
  await expect(page.locator("#candModal")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#candModal .cand-card")).toHaveCount(1);
  const st1 = await page.evaluate(() => ({ pending: window.APCandidates.list(S, "pending").length, qs: (S.books.find((b) => b.id === S.activeBookId).qs || []).length }));
  expect(st1.pending).toBe(1);
  expect(st1.qs).toBe(before); // pending 不入题库
  await page.locator("#candModal .cand-card [data-cact='save']").click();
  await page.click("#btnCandAcceptAll");
  const st2 = await page.evaluate(() => ({
    pending: window.APCandidates.list(S, "pending").length,
    accepted: window.APCandidates.list(S, "accepted").length,
    qs: (S.books.find((b) => b.id === S.activeBookId).qs || []).length
  }));
  expect(st2.pending).toBe(0);
  expect(st2.accepted).toBe(1);
  expect(st2.qs).toBe(before + 1);
  await page.click("#btnCandClose");
});

test("多厂商预设与长辈模式", async ({ page }) => {
  await page.click('#nav [data-p="agent"]');
  const sel = page.locator("#mimoProvider");
  await expect(sel).toBeVisible();
  await sel.selectOption("deepseek");
  await expect(page.locator("#mimoBase")).toHaveValue("https://api.deepseek.com/v1");
  await expect(page.locator("#mimoModel")).toHaveValue("deepseek-chat");
  await expect(page.locator("#mimoKeyHelp")).toContainText("DeepSeek");
  await page.click('#nav [data-p="account"]');
  await page.locator("#chkSenior").check();
  await expect(page.locator("body")).toHaveClass(/senior/);
  await page.locator("#chkSenior").uncheck();
  await expect(page.locator("body")).not.toHaveClass(/senior/);
});
