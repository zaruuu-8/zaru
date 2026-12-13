/* global document, window, console */
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const appDirectory = path.resolve(testDirectory, "..");
const outputDirectory = path.join(appDirectory, "test-results");
const executablePath = process.env.ZARU_EXECUTABLE_PATH;
await fs.mkdir(outputDirectory, { recursive: true });

const results = [];
let application;

try {
  const launchApplication = () =>
    electron.launch(
      executablePath ? { executablePath } : { args: [appDirectory], cwd: appDirectory }
    );
  application = await launchApplication();
  const page = await application.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByText("Good evening, Zaru is standing by.").waitFor();
  results.push("launch:ok");
  await page.screenshot({ path: path.join(outputDirectory, "home.png"), fullPage: true });

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("heading", { name: "System configuration" }).waitFor();
  await page.getByText(/notes indexed/).waitFor();
  results.push("settings-and-vault:ok");
  await page.screenshot({ path: path.join(outputDirectory, "settings.png"), fullPage: true });

  await page.getByRole("button", { name: "Brain", exact: true }).click();
  await page.getByRole("heading", { name: "User-owned memory" }).waitFor();
  const marker = `Zaru loop test ${Date.now()}`;
  await page.getByLabel("New Brain note text").fill(`${marker}. Persistence verification.`);
  await page.getByRole("button", { name: "Create local note" }).click();
  await page.getByRole("heading", { name: /Local note/ }).waitFor();
  results.push("memory-capture:ok");

  await page.getByRole("button", { name: "Operations" }).click();
  await page.getByRole("heading", { name: "Skills and controlled actions" }).waitFor();
  await page.getByLabel("Computer action goal").fill("Open Calculator");
  await page.getByRole("button", { name: "Prepare plan" }).click();
  await page.getByText("1. Open Calculator").waitFor();
  await page.getByRole("button", { name: "Deny" }).first().click();
  results.push("computer-plan-confirmation:ok");
  await page.getByRole("button", { name: "Prepare plan" }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByText("1. Open Calculator").waitFor();
  results.push("computer-action-approved:ok");
  await page.getByRole("button", { name: "Morning Brief" }).click();
  await page.getByText(/Morning Brief for/).waitFor();
  await page.getByRole("button", { name: "Plan Today" }).click();
  await page.getByText(/Created today.s plan at/).waitFor();
  await page.getByRole("button", { name: "Close Day" }).click();
  await page.getByText(/Saved the day review at/).waitFor();
  results.push("daily-routines:ok");
  await page.screenshot({ path: path.join(outputDirectory, "operations.png"), fullPage: true });

  await application.close();
  application = await launchApplication();
  const restarted = await application.firstWindow();
  await restarted.getByText("Good evening, Zaru is standing by.").waitFor();
  await restarted.getByRole("button", { name: "Brain", exact: true }).click();
  await restarted.getByPlaceholder("Search your Brain...").fill(marker);
  await restarted.getByRole("button", { name: "Search" }).click();
  await restarted.getByText(marker, { exact: false }).first().waitFor();
  results.push("restart-persistence:ok");

  await restarted.getByRole("button", { name: "Conversations", exact: true }).click();
  await restarted
    .getByPlaceholder("Message Zaru...")
    .fill(`What does my Second Brain say about ${marker}?`);
  await restarted.getByRole("button", { name: "Send" }).click();
  await restarted.waitForFunction(
    () => {
      const messages = [...document.querySelectorAll("article.message.assistant")];
      const status = messages.at(-1)?.querySelector("small")?.textContent?.trim();
      return status === "completed" || status === "failed";
    },
    undefined,
    { timeout: 120_000 }
  );
  await restarted
    .locator("article.message.assistant")
    .last()
    .getByText("Sources from Second Brain")
    .waitFor({ timeout: 120_000 });
  const providerStatus = await restarted
    .locator("article.message.assistant")
    .last()
    .locator("header > small")
    .textContent();
  if (providerStatus === "completed") {
    results.push("openai-vault-citation:ok");
  } else {
    const failure = await restarted.locator("article.message.assistant").last().textContent();
    if (!/quota|billing/i.test(failure ?? ""))
      throw new Error(`Unexpected OpenAI failure: ${failure}`);
    results.push("openai-vault-source-mapping:ok");
    results.push("openai-live:quota-blocked");
  }

  await restarted.getByRole("button", { name: "Home", exact: true }).click();
  await restarted.setViewportSize({ width: 1120, height: 760 });
  const hasHorizontalOverflow = await restarted.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  );
  if (hasHorizontalOverflow) throw new Error("Minimum window layout has horizontal overflow.");
  await restarted.screenshot({
    path: path.join(outputDirectory, "home-minimum.png"),
    fullPage: true
  });
  results.push("minimum-window:ok");

  console.log(results.join("\n"));
} finally {
  await application?.close().catch(() => undefined);
}
