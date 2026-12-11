import { expect, test } from "@playwright/test";

// Long timeout for the dev server's first compile.
test.setTimeout(180_000);

test("Continue with Google redirects to the Mockatoo provider", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page).toHaveURL(
    /^https:\/\/app\.mockatoo\.globalunderdog\.com\//,
  );
  await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
});

test("full sign-in through Mockatoo", async ({ page }) => {
  const email = process.env.MOCKATOO_TEST_EMAIL;
  const password = process.env.MOCKATOO_TEST_PASSWORD;
  test.skip(
    !email || !password,
    "MOCKATOO_TEST_EMAIL and MOCKATOO_TEST_PASSWORD env vars are required",
  );

  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page).toHaveURL(
    /^https:\/\/app\.mockatoo\.globalunderdog\.com\//,
  );
  await page.getByLabel("Email", { exact: true }).fill(email!);
  await page.getByLabel("Password", { exact: true }).fill(password!);
  await page.getByRole("button", { name: "Log in with password" }).click();
  await page.getByRole("button", { name: "Authorize", exact: true }).click();

  // Back on the app root (not /login), ignoring query params.
  await expect
    .poll(() => new URL(page.url()).origin + new URL(page.url()).pathname, {
      timeout: 30_000,
    })
    .toBe("http://localhost:3000/");

  await page.goto("/settings");
  await expect(page.getByText(email!).first()).toBeVisible({ timeout: 30_000 });
});
