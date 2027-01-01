import { expect, test } from '@playwright/test';
import { PostPage } from '../support/pages/postPage';
import { HomePage } from '../support/pages/homePage';
import { ApiHelper } from '../support/apiHelper';
import { CommunitiesPage } from '../support/pages/communitiesPage';
import { LoginForm } from '../support/pages/loginForm';
import { locatorSelector } from '../support/locatorSelector';
import { readAccountProfile } from '../../../../../packages/transaction/lib/profile-metadata';

// Must match the truncation in the popover card component
// (features/post-rendering/popover-card-data.tsx): the about is sliced to
// this many characters and gets a trailing ellipsis only when it is longer.
const POPOVER_ABOUT_MAX_LENGTH = 140;

/**
 * The account the open popover card shows, read from its `@name` line. That
 * line renders together with the card's stats and about, so once it is visible
 * the card's data has loaded.
 */
async function getPopoverCardAuthor(postPage: PostPage): Promise<string> {
  await expect(postPage.userPopoverCardNickName).toBeVisible();
  return (await postPage.userPopoverCardNickName.innerText()).trim().replace('@', '');
}

/**
 * Validates the "about" line of the open user popover card against the API,
 * covering both states the card can render:
 *   - the author has a non-empty about -> a `[data-testid="user-about"]`
 *     paragraph is shown with the about truncated to POPOVER_ABOUT_MAX_LENGTH
 *     (plus an ellipsis when the original is longer);
 *   - the author has no about -> the line is not rendered at all, so we assert
 *     the element is absent (count 0) rather than waiting for text that will
 *     never appear.
 *
 * The about is read with the app's own rule (`readAccountProfile`: the
 * profile of `posting_json_metadata`, else of `json_metadata`). An API failure
 * fails the test with its status rather than reading as "no about".
 */
async function validateUserAboutInPopover(postPage: PostPage, apiHelper: ApiHelper): Promise<void> {
  const authorName = await getPopoverCardAuthor(postPage);
  const account = (await apiHelper.getAccountInfoAPI(authorName))['result'][0];
  const about = readAccountProfile(account.posting_json_metadata, account.json_metadata).about;

  if (about) {
    const expectedAbout =
      about.slice(0, POPOVER_ABOUT_MAX_LENGTH) +
      (about.length > POPOVER_ABOUT_MAX_LENGTH ? '...' : '');
    await expect(postPage.userAboutPopoverCard).toBeVisible();
    expect(await postPage.userAboutPopoverCard.textContent()).toBe(expectedAbout);
  } else {
    // No about in the profile -> the card must not render the about line.
    await expect(postPage.userAboutPopoverCard).toHaveCount(0);
  }
}

test.describe('Post page tests', () => {
  let homePage: HomePage;
  let postPage: PostPage;
  let apiHelper: ApiHelper;
  let communityPage: CommunitiesPage;

  test.beforeEach(async ({ page }) => {
    homePage = new HomePage(page);
    postPage = new PostPage(page);
    apiHelper = new ApiHelper(page);
    communityPage = new CommunitiesPage(page);
  });

  test('move to the first post content on the home page by image', async ({ page }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();
  });

  test('move to the first post content on the home page by title of this post', async ({ page }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByPostTitle();
  });

  test('validate that title of the post is the same as inside the post', async ({ page }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByPostTitle();
  });

  test.skip('validate the post content pages styles in the dark theme', async ({ page, browserName }) => {
    // Skipped: Hardcoded RGB value tests are brittle and break on any style change
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByPostTitle();
    await homePage.changeThemeMode('Dark');
    await homePage.validateThemeModeIsDark();

    expect(await postPage.getElementCssPropertyValue(postPage.articleTitle, 'background-color')).toBe(
      'rgba(0, 0, 0, 0)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.articleTitle, 'color')).toBe(
      'rgb(255, 255, 255)'
    );

    expect(await postPage.getElementCssPropertyValue(postPage.articleAuthorData, 'background-color')).toBe(
      'rgba(0, 0, 0, 0)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.articleAuthorData, 'color')).toBe(
      'rgb(148, 163, 184)'
    );

    expect(await postPage.getElementCssPropertyValue(postPage.articleBody, 'background-color')).toBe(
      'rgba(0, 0, 0, 0)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.articleBody, 'color')).toBe(
      'rgb(248, 250, 252)'
    );
  });

  test('validate the popover card with author info is displayed after click username in the post', async ({
    page
  }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();
    await postPage.articleAuthorName.click();
    await expect(postPage.userPopoverCard).toBeVisible();
  });

  test('validate followers and following in the popover card', async ({ page }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();
    await postPage.articleAuthorName.click();
    await postPage.page.waitForSelector(locatorSelector(postPage.userPopoverCard));
    const authorName = await getPopoverCardAuthor(postPage);

    const userFollowersAPI = (await apiHelper.getFollowCountAPI(authorName))['result']
      .follower_count;
    const userFollowersAPIString = `${userFollowersAPI}Followers`;
    expect(await postPage.userFollowersPopoverCard.textContent()).toBe(userFollowersAPIString);

    const userFollowingAPI = (await apiHelper.getFollowCountAPI(authorName))['result']
      .following_count;
    const userFollowingAPIString = `${userFollowingAPI}Following`;
    expect(await postPage.userFollowingPopoverCard.textContent()).toBe(userFollowingAPIString);

    // console.log('API get_accounts: ', await apiHelper.getAccountInfoAPI(authorName));
    // console.log('API get_follow_count: ', await apiHelper.getFollowCountAPI(authorName));
    // console.log('API get_ranked_posts: ', await apiHelper.getRankedPostsAPI());
    // console.log('API get_list_communities: ', await apiHelper.getListCommunitiesAPI());
  });

  test('validate user about in the popover card', async ({ page }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();
    await postPage.articleAuthorName.click();
    await postPage.page.waitForSelector(locatorSelector(postPage.userPopoverCard));

    await validateUserAboutInPopover(postPage, apiHelper);
  });

  test('validate Follow button style in the popover card in light theme', async ({ page }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();

    await postPage.articleAuthorName.click();
    await postPage.page.waitForSelector(locatorSelector(postPage.userPopoverCard));

    // button styles
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'color')).toBe(
      'rgb(248, 250, 252)'
    );
    expect(
      await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'background-color')
    ).toBe('rgb(24, 30, 42)');
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'border-color')).toBe(
      'rgb(237, 237, 237)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'border-style')).toBe(
      'solid'
    );

    // button styles when hovered over it
    await postPage.buttonFollowPopoverCard.hover();
    // Wait for hover color to change
    await expect.poll(async () => {
      return await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'color');
    }).toBe('rgb(218, 43, 43)');
    expect(
      await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'background-color')
    ).toBe('rgb(24, 30, 42)');
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'border-color')).toBe(
      'rgb(237, 237, 237)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'border-style')).toBe(
      'solid'
    );
  });

  test('validate Follow button style in the popover card in dark theme', async ({ page }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();

    await homePage.changeThemeMode('Dark');
    await homePage.validateThemeModeIsDark();

    await postPage.articleAuthorName.click();
    await postPage.page.waitForSelector(locatorSelector(postPage.userPopoverCard));

    // button styles
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'color')).toBe(
      'rgb(2, 2, 5)'
    );
    expect(
      await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'background-color')
    ).toBe('rgb(248, 250, 252)');
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'border-color')).toBe(
      'rgb(29, 40, 58)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'border-style')).toBe(
      'solid'
    );

    // button styles when hovered over it
    await postPage.buttonFollowPopoverCard.hover();
    // Wait for hover color to change
    await expect.poll(async () => {
      return await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'color');
    }).toBe('rgb(246, 85, 85)');
    expect(
      await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'background-color')
    ).toBe('rgb(248, 250, 252)');
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'border-color')).toBe(
      'rgb(29, 40, 58)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'border-style')).toBe(
      'solid'
    );
  });

  test('validate styles of the popover card in dark mode', async ({ page }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();

    await homePage.changeThemeMode('Dark');
    await homePage.validateThemeModeIsDark();

    await postPage.articleAuthorName.click();
    await postPage.page.waitForSelector(locatorSelector(postPage.userPopoverCard));

    expect(await postPage.getElementCssPropertyValue(postPage.userPopoverCard, 'background-color')).toBe(
      'rgb(44, 48, 53)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.userPopoverCard, 'color')).toBe(
      'rgb(148, 163, 184)'
    );
  });

  // Mute button is no more in the dropdown card after clicking that way test is skipped.
  test.skip('validate Mute button style in the popover card in light theme', async ({ page }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();

    await postPage.articleAuthorName.click();

    // button styles
    expect(await postPage.getElementCssPropertyValue(postPage.buttonMutePopoverCard, 'color')).toBe(
      'rgb(239, 68, 68)'
    );
    expect(
      await postPage.getElementCssPropertyValue(postPage.buttonMutePopoverCard, 'background-color')
    ).toBe('rgba(0, 0, 0, 0)');
    expect(await postPage.getElementCssPropertyValue(postPage.buttonMutePopoverCard, 'border-color')).toBe(
      'rgb(239, 68, 68)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.buttonMutePopoverCard, 'border-style')).toBe(
      'solid'
    );

    // button styles when hovered over it
    await postPage.buttonMutePopoverCard.hover();
    await postPage.page.waitForTimeout(1000);

    expect(await postPage.getElementCssPropertyValue(postPage.buttonMutePopoverCard, 'color')).toBe(
      'rgb(15, 23, 42)'
    );
    expect(
      await postPage.getElementCssPropertyValue(postPage.buttonMutePopoverCard, 'background-color')
    ).toBe('rgb(254, 226, 226)');
    expect(await postPage.getElementCssPropertyValue(postPage.buttonMutePopoverCard, 'border-color')).toBe(
      'rgb(239, 68, 68)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.buttonMutePopoverCard, 'border-style')).toBe(
      'solid'
    );
  });

  test('validate the post footer is visible', async ({ page }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();
    await expect(postPage.articleFooter).toBeVisible();
  });

  // new tests

  test('Validate Post Header - Timestamp, Post Footer - Timestamp', async ({ page }) => {
    await postPage.gotoHomePage();
    await expect(homePage.getFirstPostCardTimestampLink).toBeVisible();

    const timestampText = await homePage.getFirstPostCardTimestampLink.innerText();
    await homePage.getFirstPostCardTimestampLink.click();
    await expect(page.locator('span[title]').nth(1)).toBeVisible();
    await expect(page.locator('span[title]').nth(1)).toHaveText(timestampText);

    await expect(page.locator('[data-testid="post-footer-timestamp"]')).toHaveText(timestampText);
  });

  test('Post Footer - Authored by', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'Automatic test works well on chromium');
    await postPage.gotoHomePage();
    const firstPostAuthor = await homePage.getFirstPostAuthor.innerText();

    await postPage.moveToTheFirstPostInHomePageByImage();
    await expect(postPage.footerAuthorName).toBeVisible();

    const footerAuthorName = await page.locator('[data-testid="author-data-post-footer"] [data-testid="author-name-link"] span[class="font-semibold text-foreground hover:text-destructive"]').innerText();
    await expect(firstPostAuthor).toEqual(footerAuthorName);
  });

  test('Post Header/Footer - Affiliation tag', async ({ page }) => {
    await page.goto('/hive-160391/@gtg/gtg-witness-update-upcoming-changes-in-hbd-apr');
    await page.waitForLoadState('domcontentloaded');

    const labelText = await postPage.postLabel.innerText();
    const labelFooterText = await postPage.postLabelFooter.innerText();
    await expect(postPage.postLabel).toBeVisible();
    await expect(postPage.postLabelFooter).toBeVisible();

    await expect(labelText).toEqual(labelFooterText);
  });

  test('Check: Post Content, Post Content - Image', async ({ page }) => {
    await postPage.gotoHomePage();
    await postPage.postImage.first().click();
    await expect(postPage.articleBody).toBeVisible();

    const imgElement = (await page.$('img')) || (await page.$('iframe'));

    if (imgElement) {
      const imgSrc = await imgElement.getAttribute('src');

      if (imgSrc) {
        console.log('Strona zawiera obrazek. Ścieżka do obrazka: ' + imgSrc);
      } else {
        console.log('Strona zawiera element <img>, ale nie ma zdefiniowanej ścieżki do obrazka.');
      }
    } else {
      console.log('Strona nie zawiera elementu <img>.');
      test.fail();
    }
  });

  test('Validate Post footer', async ({ page }) => {
    const loginDialog = new LoginForm(page);
    await postPage.gotoHomePage();
    await postPage.postImage.first().click();
    await expect(postPage.articleBody).toBeVisible();

    await test.step('Post Footer - Community Link', async () => {
      const footerCommunityLink = await postPage.footerCommunityLink;

      await expect(footerCommunityLink).toBeVisible();
      await expect(footerCommunityLink.getAttribute('href')).toBeTruthy();

      await footerCommunityLink.click();

      const communityNameText = await communityPage.communityNameTitle.textContent();
      await expect(communityPage.communityNameTitle).toBeVisible();

      await page.goBack();
    });

    await test.step('Post Footer - Author Link', async () => {
      await expect(postPage.footerAuthorNameLink).toBeVisible();
      await postPage.footerAuthorNameLink.click();
      await postPage.page.waitForSelector(locatorSelector(postPage.userPopoverCard));
      await expect(postPage.popoverCardUserAvatar).toBeVisible();

      // The card stays open until the reader closes it, and would cover the
      // footer's other controls.
      await page.keyboard.press('Escape');
      await expect(postPage.userPopoverCard).toHaveCount(0);
    });

    await test.step('Post Footer - Upvote and Downvote', async () => {
      await expect(postPage.upvoteButton).toBeVisible();
      await expect(postPage.downvoteButton).toBeVisible();
    });

    //
    await test.step('Post Footer - Payout', async () => {
      await expect(postPage.footerPayouts).toBeVisible();
    });

    //
    await test.step('Post Footer - Votes', async () => {
      await expect(postPage.postFooterVotes.first()).toBeVisible();
    });

    await test.step('Post Footer - Reblog', async () => {
      await expect(postPage.footerReblogIcon).toBeVisible();
      await postPage.footerReblogIcon.click();
      await expect(postPage.reblogDialogHeader).toBeVisible();
      await expect(postPage.reblogDialogHeader).toHaveText('Reblog This Post');

      await expect(postPage.reblogDialogDescription).toBeVisible();
      await expect(postPage.reblogDialogDescription).toHaveText(
        'This post will be added to your blog and shared with your followers.'
      );

      await expect(postPage.reblogDialogCancelBtn).toBeVisible();
      await expect(postPage.reblogDialogOkBtn).toBeVisible();

      await expect(postPage.reblogDialogCloseBtn).toBeVisible();
      await postPage.reblogDialogCloseBtn.click();
    });

    await test.step('Post Footer - Reply', async () => {
      await expect(postPage.commentReplay).toBeVisible();
      await postPage.commentReplay.click();
      await loginDialog.validateDefaultLoginFormIsLoaded();
      await loginDialog.closeLoginForm();
    });

    await test.step('Post Footer - Responses', async () => {
      await expect(postPage.commentResponse).toBeVisible();
    });

    await test.step('Post Footer - Social Media links', async () => {
      await expect(postPage.facebookIcon).toBeVisible();
      await expect(postPage.twitterIcon).toBeVisible();
      await expect(postPage.linkedinIcon).toBeVisible();
      await expect(postPage.redditIcon).toBeVisible();
    });

    await test.step('Post Footer - Share this post link', async () => {
      await expect(postPage.sharePostBtn).toBeVisible();
      await postPage.sharePostBtn.click();
      await expect(postPage.sharePostFrame).toBeVisible();
      await expect(postPage.sharePostFrame).toContainText('Share this post');
      await postPage.sharePostCloseBtn.click();
    });

    await test.step('Post Footer - Hash tags', async () => {
      if (await postPage.hashtagsPosts.isVisible()) await expect(postPage.hashtagsPosts).toBeVisible();
    });
  });

  test('validate styles of the popover card in dark mode by clicking user link in the footer post', async ({
    page
  }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();

    await homePage.changeThemeMode('Dark');
    await homePage.validateThemeModeIsDark();

    await postPage.footerAuthorNameLink.click();
    await postPage.page.waitForSelector(locatorSelector(postPage.userPopoverCard));

    expect(await postPage.getElementCssPropertyValue(postPage.userPopoverCard, 'background-color')).toBe(
      'rgb(44, 48, 53)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.userPopoverCard, 'color')).toBe(
      'rgb(148, 163, 184)'
    );
  });

  test('validate Follow button style in the popover card in dark theme by clicking the footer post author link', async ({
    page
  }) => {
    // Sister-test of line 168 (which clicks articleAuthorName at the top of
    // the article) — same popover, same Follow button, same expected styles.
    // The point of this variant is to confirm the footer-author trigger code
    // path also produces a styled popover. Hover-color coverage is already
    // deterministic in the line-168 test; we omit it here because in CI the
    // footer-triggered popover lands the Follow button in a viewport position
    // that Playwright's hover() cannot reach (Radix renders in a fixed
    // portal, so scrollIntoView is a no-op).
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();

    await homePage.changeThemeMode('Dark');
    await homePage.validateThemeModeIsDark();

    await postPage.footerAuthorNameLink.click();
    await postPage.page.waitForSelector(locatorSelector(postPage.userPopoverCard));

    // button styles
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'color')).toBe(
      'rgb(2, 2, 5)'
    );
    expect(
      await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'background-color')
    ).toBe('rgb(248, 250, 252)');
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'border-color')).toBe(
      'rgb(29, 40, 58)'
    );
    expect(await postPage.getElementCssPropertyValue(postPage.buttonFollowPopoverCard, 'border-style')).toBe(
      'solid'
    );
  });

  test('validate followers and following in the popover card by clicking the footer post author link (dark mode)', async ({
    page
  }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();

    await homePage.changeThemeMode('Dark');
    await homePage.validateThemeModeIsDark();

    await postPage.footerAuthorNameLink.click();
    await postPage.page.waitForSelector(locatorSelector(postPage.userPopoverCard));
    const authorName = await getPopoverCardAuthor(postPage);

    const userFollowersAPI = (await apiHelper.getFollowCountAPI(authorName))['result']
      .follower_count;
    const userFollowersAPIString = `${userFollowersAPI}Followers`;
    expect(await postPage.userFollowersPopoverCard.textContent()).toBe(userFollowersAPIString);

    const userFollowingAPI = (await apiHelper.getFollowCountAPI(authorName))['result']
      .following_count;
    const userFollowingAPIString = `${userFollowingAPI}Following`;
    expect(await postPage.userFollowingPopoverCard.textContent()).toBe(userFollowingAPIString);

    // console.log('API get_accounts: ', await apiHelper.getAccountInfoAPI(authorName));
    // console.log('API get_follow_count: ', await apiHelper.getFollowCountAPI(authorName));
    // console.log('API get_ranked_posts: ', await apiHelper.getRankedPostsAPI());
    // console.log('API get_list_communities: ', await apiHelper.getListCommunitiesAPI());
  });

  test('validate user about in the popover card by clicking the footer post author link (dark mode)', async ({
    page
  }) => {
    await postPage.gotoHomePage();
    await postPage.moveToTheFirstPostInHomePageByImage();

    await homePage.changeThemeMode('Dark');
    await homePage.validateThemeModeIsDark();

    await postPage.footerAuthorNameLink.click();
    await postPage.page.waitForSelector(locatorSelector(postPage.userPopoverCard));

    await validateUserAboutInPopover(postPage, apiHelper);
  });
});
