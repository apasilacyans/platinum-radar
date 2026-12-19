// e2e/ui.spec.ts
import { expect, test } from "@playwright/test";

test("the owner sets up, adds a site, and sees the install snippet", async ({ page }) => {
  await page.goto("http://localhost:3110/");
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByLabel("Email").fill("owner@example.com");
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create owner" }).click();
  await expect(page).toHaveURL(/\/sites\/new$/);

  await page.getByLabel("Domain").fill("localhost");
  await page.getByRole("button", { name: "Add site" }).click();
  await expect(page.getByTestId("snippet-tag")).toContainText('data-site="pk_');
  await expect(page.getByText("Paste this tag on every page of")).toBeVisible();
  await expect(page.getByTestId("secret-key")).toHaveCount(0);

  await page.getByRole("link", { name: "Open site" }).click();
  // The overview shows this sentence under both Top agents and Verification, so take the first match.
  await expect(page.getByText("No agents in this range.").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Add this to your website" })).toHaveCount(0);

  await page.getByRole("link", { name: "Install" }).click();
  await expect(page.getByTestId("snippet-tag")).toContainText('data-site="pk_');
});
