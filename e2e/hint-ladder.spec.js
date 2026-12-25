// 第三轮：提示阶梯 + 错因链的端到端验证
// 断言：答错后不立刻见 why（先给第 1 级引导）、可逐级升级、第 5 级才揭示答案与解析、
//       错因链胶囊存在且可跳识网。
// 页面全局状态 S 只用 page.evaluate 内字符串引用，不在 Node 侧直接读
const { test, expect } = require("@playwright/test");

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

/** 走到今日任务并故意答错一题 */
async function answerWrong(page) {
  await page.click('#nav [data-p="today"]');
  await page.click("#btnLoadToday");
  await expect(page.locator("#todayList [data-start]").first()).toBeVisible({ timeout: 25_000 });
  await page.locator("#todayList [data-start]").first().click();
  await expect(page.locator("#quizBox [data-oi]").first()).toBeVisible({ timeout: 25_000 });
  const ci = await page.evaluate(() => (window._q ? (window._q.ci != null ? window._q.ci : window._q.correct_index) : 0));
  const pick = (ci + 1) % 4;
  await page.locator(`#quizBox [data-oi="${pick}"]`).first().click();
  await page.locator("#btnSub").click();
  await expect(page.locator("#fb")).toContainText("错误", { timeout: 15_000 });
}

test("答错：先给提示阶梯第 1 级，不直给 why", async ({ page }) => {
  await answerWrong(page);
  const fb = page.locator("#feedbackPanel");
  await expect(fb.locator(".hint-ladder")).toBeVisible({ timeout: 10_000 });
  // 第 1 级是引导语（问「这题在问什么 / 你先试哪条路」），不是答案
  const lvl1 = await fb.locator(".hint-ladder-txt").innerText();
  expect(lvl1).toContain("先试");
  // 反馈面板里不该出现答案解析（面板走 hideWhy）
  const panelText = await page.locator("#feedbackPanel").innerText();
  expect(panelText).not.toContain("教材正文/习题");
  expect(panelText).not.toContain("教材原文/课后题");
});

test("提示阶梯：可逐级升级，第 5 级才揭示答案", async ({ page }) => {
  await answerWrong(page);
  const fb = page.locator("#feedbackPanel");
  await expect(fb.locator(".hint-ladder")).toBeVisible({ timeout: 10_000 });

  // 一路点「再给点提示」，文本应逐级变化
  const seen = new Set();
  for (let i = 0; i < 3; i++) {
    const btn = fb.locator('[data-lad="hint"]');
    if ((await btn.count()) === 0) break;
    await btn.first().click();
    seen.add(await fb.locator(".hint-ladder-txt").innerText());
  }
  expect(seen.size).toBeGreaterThan(1);

  // 「直接看答案」进第 5 级：此时才出现「已到最后一级」并揭示答案与解析
  const giveup = fb.locator('[data-lad="giveup"]');
  await expect(giveup).toHaveCount(1, { timeout: 10_000 });
  await giveup.first().click();
  await expect(fb.locator(".hint-ladder")).toContainText("已到最后一级", { timeout: 10_000 });
  const finalText = await fb.locator(".hint-ladder-txt").innerText();
  expect(finalText.length).toBeGreaterThan(10);
  // 第 5 级带回述题（收束）
  expect(finalText).toContain("回述");
});

test("提示阶梯：1–4 级文本不含正确答案与选项字母", async ({ page }) => {
  await answerWrong(page);
  const leak = await page.evaluate(() => {
    const q = window._q;
    if (!q) return { skip: true };
    const H = window.APHintLadder;
    const levels = H.build(q, { kpTitle: "" });
    const bad = [];
    for (let i = 0; i < 4; i++) {
      const r = H.leakCheck(levels[i].text, q);
      if (r.leak) bad.push({ level: i + 1, reason: r.reason, text: levels[i].text });
    }
    return { skip: false, bad: bad };
  });
  expect(leak.skip).toBe(false);
  expect(leak.bad).toEqual([]);
});

test("错因链：答错后给出可点击的链并能跳识网", async ({ page }) => {
  await answerWrong(page);
  const fb = page.locator("#feedbackPanel");
  const chain = fb.locator("[data-chain-kp]");
  const n = await chain.count();
  // 错因链至少给出原题这一个节点
  expect(n).toBeGreaterThanOrEqual(1);
  await chain.first().click();
  // 点击后应切到识网页
  await expect(page.locator("#p-graph")).toBeVisible({ timeout: 10_000 });
});