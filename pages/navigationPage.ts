import { expect, Page } from "@playwright/test";
import { TIMEOUT_MS } from "../utils/helpers";

export class NavigationPage {
  constructor(readonly page: Page) {}

  async navigateToHomePage() {
    await this.page.locator('[aria-label="Home"]').click();
  }
  async expectPageLoaded(text: string) {
    await expect(this.page.locator(".title").first()).toContainText(text, { timeout: TIMEOUT_MS });
    await this.page.waitForLoadState("networkidle", { timeout: TIMEOUT_MS });
  }

  async openNavItem(menu: string, item: string) {
    const trigger = this.page.getByRole("menuitem", { name: menu, exact: true });
    await trigger.hover();
    await trigger.locator("..").getByRole("menuitem", { name: item, exact: true }).click();
  }

  async goToPopularMovies() {
    await this.openNavItem("Movies", "Popular");
  }

  async goToPopularAwards() {
    await this.openNavItem("Awards", "Popular");
  }

  async switchLanguage(language: string) {
    const languageDropdown = this.page.locator('[aria-labelledby="default_language_popup_label"]').first();
    // The popup's script loads lazily, so an early click can open nothing; retry until the dropdown shows.
    await expect(async () => {
      if (!(await languageDropdown.isVisible())) await this.page.locator("li[class='translate'] div").click();
      await expect(languageDropdown).toBeVisible({ timeout: 5000 });
    }).toPass({ timeout: TIMEOUT_MS });
    await languageDropdown.click();
    await this.page.getByRole("searchbox", { name: "Filter" }).pressSequentially(language, { delay: 100 });
    await this.page.locator("li.k-list-item:visible").filter({ hasText: language }).first().click();
    // "Reload Page" posts /set_i18n and then reloads; wait for the new document, not the old page's idle network.
    await Promise.all([
      this.page.waitForEvent("load", { timeout: TIMEOUT_MS }),
      this.page.locator("a.no_click.button.upcase").click(),
    ]);
    await this.page.waitForLoadState("networkidle", { timeout: TIMEOUT_MS });
  }

  async navigateToPage(button: "Next" | "Previous") {
    // Search keeps a pager in every hidden category panel; getByRole skips hidden ones, so this hits the active panel's pager.
    await this.page.getByRole("link", { name: button, exact: true }).click();
  }

  async expectPageChanged(pageNumber: number) {
    await expect(this.page).toHaveURL(new RegExp(`page=${pageNumber}`, "i"));
  }

  async languageChanged(expectedLanguageText: string) {
    await expect(this.page.getByLabel(expectedLanguageText, { exact: true })).toBeVisible({
      timeout: TIMEOUT_MS,
    });
  }
}
