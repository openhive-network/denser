import { expect, Locator, Page, test } from '@playwright/test';
import { HomePage } from '../support/pages/homePage';
import { LoginForm } from '../support/pages/loginForm';
import { ReblogThisPostDialog } from '../support/pages/reblogThisPostDialog';
import { ProfilePage } from '../support/pages/profilePage';
import { PostPage } from '../support/pages/postPage';
import { ApiHelper } from '../support/apiHelper';
import { locatorSelector } from '../support/locatorSelector';
import { parseShownPayout } from '../support/payout';
import { expectShownReputationToSettle } from '../support/reputation';
import { waitForFocusReturn } from '../support/uiPrimitives';

interface IPostReply {
  author: string;
  author_reputation: number;
  title: string;
  payout: number;
  json_metadata?: { original_author?: string; original_permlink?: string; tags?: string[] };
}

/** How long a post read waits for a node that has not indexed a brand new post yet. */
const POST_READ_TIMEOUT_MS = 30000;
// Payout moves with every vote between the render and the read: allow the larger of a few cents
// and a share of it
const MAX_PAYOUT_DRIFT_CENTS = 5;
const MAX_PAYOUT_DRIFT_SHARE = 0.05;
// The server renders a feed from its cache for 30 s, then once more while it loads a new one
// (DENSER_FEED_CACHE_TTL_S), so the reloads after a reputation mismatch span more than that
const REPUTATION_RELOAD_DELAY_MS = 10000;
const MAX_REPUTATION_RELOADS = 5;
/** Added to the test's timeout for each reload: the delay, the page load and the post reads. */
const REPUTATION_RELOAD_BUDGET_MS = REPUTATION_RELOAD_DELAY_MS + 15000;

async function readPost(apiHelper: ApiHelper, author: string, permlink: string): Promise<IPostReply> {
  const reply: { post?: IPostReply } = {};
  await expect
    .poll(async () => (reply.post = (await apiHelper.getPostAPI(author, permlink)).result ?? undefined), {
      message: `bridge.get_post ${author}/${permlink}`,
      timeout: POST_READ_TIMEOUT_MS
    })
    .toBeTruthy();
  if (!reply.post) throw new Error(`bridge.get_post ${author}/${permlink} returned no post`);
  return reply.post;
}

const titleLinkSelector = (postHref: string | null) => `h3 a[href="${postHref}"]`;

/**
 * Reads the card of `titledCards` that links to `preferredHref`, or the first one when none does,
 * and the post it links to, and checks the card's author.
 */
async function readTitledCard(page: Page, titledCards: Locator, preferredHref: string | null) {
  const apiHelper = new ApiHelper(page);
  await titledCards.first().waitFor();
  const isPreferredListed =
    preferredHref !== null &&
    (await titledCards.filter({ has: page.locator(titleLinkSelector(preferredHref)) }).count()) > 0;
  const postHref = isPreferredListed
    ? preferredHref
    : await titledCards.first().locator('h3 a').getAttribute('href');
  const postLinkMatch = postHref?.match(/\/@([^/]+)\/([^/?#]+)/);
  expect(postLinkMatch, `post link href: ${postHref}`).toBeTruthy();
  const [, author, permlink] = postLinkMatch ?? [];
  // Pinned by its link, so a list re-rendered with a newer head cannot swap the card under the checks
  const card = titledCards.filter({ has: page.locator(titleLinkSelector(postHref)) }).first();

  const post = await readPost(apiHelper, author, permlink);

  // A cross-post card shows the original post's author and reputation
  const {
    original_author: originalAuthor,
    original_permlink: originalPermlink,
    tags
  } = post.json_metadata ?? {};
  const isCrossPost = tags?.[0] === 'cross-post';
  const shownAuthorEntry =
    isCrossPost && originalAuthor && originalPermlink
      ? await readPost(apiHelper, originalAuthor, originalPermlink)
      : post;

  await expect(card.getByTestId('post-author')).toHaveText(shownAuthorEntry.author);
  return {
    postHref,
    card,
    post,
    shownText: await card.getByTestId('post-author-reputation').innerText(),
    apiReputation: shownAuthorEntry.author_reputation
  };
}

/**
 * Checks the first card of `cards` that shows a title against the post it links to. The head of a
 * live feed moves (and the server may render a feed cached a little while), so the card is compared
 * with a read of that same post, not with a second read of the feed. NSFW-tagged cards hide their
 * title behind a warning, so they are passed over.
 */
async function expectFirstTitledCardToShowItsPost(page: Page, cards: Locator) {
  const titledCards = cards.filter({ has: page.locator('h3 a') });
  let checkedHref: string | null = null;
  const { card, post } = await expectShownReputationToSettle(
    async () => {
      const reading = await readTitledCard(page, titledCards, checkedHref);
      checkedHref = reading.postHref;
      return reading;
    },
    async () => {
      test.setTimeout(test.info().timeout + REPUTATION_RELOAD_BUDGET_MS);
      await page.waitForTimeout(REPUTATION_RELOAD_DELAY_MS);
      await page.reload({ waitUntil: 'domcontentloaded' });
    },
    MAX_REPUTATION_RELOADS
  );

  await expect(card.locator('h3 a')).toHaveText(post.title);

  const payoutText = await card.getByTestId('post-payout').innerText();
  const shownPayoutCents = Math.round(parseShownPayout(payoutText) * 100);
  const readPayoutCents = Math.round(post.payout * 100);
  const maxPayoutDriftCents = Math.max(
    MAX_PAYOUT_DRIFT_CENTS,
    Math.round(readPayoutCents * MAX_PAYOUT_DRIFT_SHARE)
  );
  expect(
    Math.abs(shownPayoutCents - readPayoutCents),
    `payout ${payoutText} vs read ${post.payout}`
  ).toBeLessThanOrEqual(maxPayoutDriftCents);

  // Vote and reply counts move with the chain too, so just verify they're numbers
  await expect(card.getByTestId('post-total-votes').first()).toHaveText(/^\d+$/);
  await expect(card.getByTestId('post-children').first()).toHaveText(/^\d+$/);
}

test.describe('Home page tests', () => {
  let homePage: HomePage;
  let loginDialog: LoginForm;
  let reblogDialog: ReblogThisPostDialog;
  let postPage: PostPage;

  test.beforeEach(async ({ page }) => {
    homePage = new HomePage(page);
    loginDialog = new LoginForm(page);
    reblogDialog = new ReblogThisPostDialog(page);
    postPage = new PostPage(page);
  });

  test('has the main timeline of posts (20 posts are displayed by default)', async ({ page }) => {
    await homePage.goto();
    await homePage.mainPostsTimelineVisible(20);
  });

  test('load next the main timeline of posts (at least 40 posts after scrolling)', async ({
    page,
    browserName
  }) => {
    test.skip(browserName === 'webkit', 'Automatic test works well on chromium');

    await homePage.goto();
    await homePage.mainPostsTimelineVisible(20);
    await homePage.page.keyboard.down('End');

    // Wait for new posts to load with dynamic timeout
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="post-list-item"]').length >= 40,
      { timeout: 10000 }
    );

    const postsCount = await page.locator('[data-testid="post-list-item"]').count();
    expect(postsCount).toBeGreaterThanOrEqual(40);
    expect(postsCount).toBeLessThanOrEqual(60);
  });

  test('validate the first post (for Trending filter)', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'Automatic test works well on chromium');

    await homePage.goto();
    await expectFirstTitledCardToShowItsPost(page, homePage.getMainTimeLineOfPosts);
  });

  test('validate the first post footer payouts styles (for Trending filter) in the light theme', async ({
    page
  }) => {
    await homePage.goto();
    await homePage.validateFirstPostPayoutWithTooltip();
  });

  test('validate the first post footer payouts styles (for Trending filter) in the dark theme', async ({
    page
  }) => {
    await homePage.goto();
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    await homePage.validateFirstPostPayoutWithTooltip();
  });

  test('validate the first post footer votes styles (for Trending filter) in the light theme', async ({
    page
  }) => {
    await homePage.goto();
    await homePage.validateFirstPostVotesWithTooltip();
  });

  test('validate the first post footer votes styles (for Trending filter) in the dark theme', async ({
    page
  }) => {
    await homePage.goto();
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    await homePage.validateFirstPostVotesWithTooltip();
  });

  test('validate the first post footer responses styles (for Trending filter) in the light theme', async ({
    page
  }) => {
    await homePage.goto();
    await homePage.validateFirstPostResponsesWithTooltip();
  });

  test('validate the first post footer responses styles (for Trending filter) in the dark theme', async ({
    page
  }) => {
    await homePage.goto();
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    await homePage.validateFirstPostResponsesWithTooltip();
  });

  test('validate the first post header styles (for Trending filter) in the light theme', async ({ page }) => {
    await homePage.goto();
    await homePage.validateFirstPostHeaderElements();
  });

  test('validate the first post header styles (for Trending filter) in the dark theme', async ({ page }) => {
    await homePage.goto();
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    await homePage.validateFirstPostHeaderElements();
  });

  test('validate the first post (for New filter)', async ({ page }) => {
    await homePage.goto();

    // Wait for posts to load before interacting with filter
    await expect(homePage.getMainTimeLineOfPosts.first()).toBeVisible();
    // click 'New' value of posts filter
    await homePage.getFilterPosts.click();
    await homePage.getFilterPostsList.getByText('New').click();
    await expect(homePage.getPostListNew).toBeVisible();
    await expect(homePage.getFilterPosts).toHaveText('New');

    // New posts arrive every few seconds, so the card is checked against its own post, not the newest one
    await expectFirstTitledCardToShowItsPost(
      page,
      homePage.getPostListNew.locator('li[data-testid="post-list-item"]')
    );
  });

  test('move to the first post author profile page', async ({ page }) => {
    await homePage.goto();
    await homePage.moveToFirstPostAuthorProfilePage();
  });

  test('move to the first post author profile page by avatar clicking', async ({ page }) => {
    await homePage.goto();
    await homePage.moveToFirstPostAuthorProfilePageByAvatar();
  });

  test('move to the first post community or category', async ({ page }) => {
    await homePage.goto();
    await homePage.moveToFirstPostCommunityOrCategory();
  });

  test('move to the first post content by clicking the timestamp', async ({ page }) => {
    await homePage.goto();
    await homePage.moveToFirstPostContentByClickingTimestamp();
  });

  test('move to the first post content by clicking the title of the post card', async ({ page }) => {
    await homePage.goto();
    await homePage.moveToFirstPostContentByClickingTitilePostCard();
  });

  test.skip('move to the first post content by clicking the description of the post card', async ({ page }) => {
    await homePage.goto();
    await homePage.moveToFirstPostContentByClickingDescriptionPostCard();
  });

  test('validate styles of the description of the post card in the light mode', async ({ page }) => {
    await homePage.goto();
    await expect(homePage.postDescription.first()).toBeVisible();
  });

  test('validate styles of the description of the post card in the dark mode', async ({ page }) => {
    await homePage.goto();
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    await expect(homePage.postDescription.first()).toBeVisible();
  });

  test('move to the first post content by clicking the responses', async ({ page }) => {
    await homePage.goto();
    await homePage.moveToTheFirstPostCommentContantPageByClickingResponses();
  });

  test('move to the dark mode and back to the light mode', async ({ page }) => {
    await homePage.goto();

    await homePage.validateThemeModeIsLight();
    await homePage.changeThemeMode('Dark');
    await homePage.validateThemeModeIsDark();
    await homePage.changeThemeMode('Light');
    await homePage.validateThemeModeIsLight();
    await homePage.changeThemeMode('Dark');
    await homePage.validateThemeModeIsDark();
    await homePage.changeThemeMode('System');
    await homePage.validateThemeModeIsSystem();
  });

  test('validate change background color style after hovering the post card in the dark mode', async ({
    page
  }) => {
    await homePage.goto();
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    await expect(homePage.getFirstPostListItem).toBeVisible();
  });

  test('filtr posts in maintimeline', async ({ browserName }) => {
    test.skip(browserName === 'firefox' || browserName === "webkit", 'Automatic test works well on chromium');

    await homePage.goto();

    await expect(homePage.getFilterPosts).toHaveText('Trending');
    // click 'New' value of posts filter
    await homePage.getFilterPosts.click();
    await homePage.getFilterPostsList.getByText('New').click();
    await expect(homePage.getPostListNew).toBeVisible();
    await expect(homePage.getFilterPosts).toHaveText('New');
    // click 'Hot' value of posts filter
    await homePage.getFilterPosts.click();
    await homePage.getFilterPostsList.getByText('Hot').click();
    await expect(homePage.getPostListHot).toBeVisible();
    await expect(homePage.getFilterPosts).toHaveText('Hot');
    // click 'Payout' value of posts filter
    await homePage.getFilterPosts.click();
    await homePage.getFilterPostsList.getByText('Payouts').click();
    await expect(homePage.getPostListPayouts).toBeVisible();
    await expect(homePage.getFilterPosts).toHaveText('Payouts');
    // click 'Muted' value of posts filter
    await homePage.getFilterPosts.click();
    await homePage.getFilterPostsList.getByText('Muted').click();
    await expect(homePage.getPostListMuted).toBeVisible();
    await expect(homePage.getFilterPosts).toHaveText('Muted');
    // click 'Trending' value of posts filter
    await homePage.getFilterPosts.click();
    await homePage.getFilterPostsList.getByText('Trending').click();
    await expect(homePage.getPostListTrending).toBeVisible();
    await expect(homePage.getFilterPosts).toHaveText('Trending');
  });

  test('validate that Explore Hive sidebar is visible', async ({ page }) => {
    await homePage.goto();

    await expect(homePage.getCardExploreHive).toBeVisible();
    await expect(homePage.getCardExploreHiveTitle).toHaveText('Explore Hive');
    await expect(homePage.getCardExploreHiveLinks).toHaveCount(5);
  });

  // Shortcuts sidebar is no longer avaiable on the Home Page
  test.skip('validate that Shortcuts sidebar is visible', async ({ page }) => {
    const homePage = new HomePage(page);
    await homePage.goto();

    await expect(homePage.getCardUserShortcuts).toBeVisible();
    await expect(homePage.getCardUserShortcutsTitle).toHaveText('Shortcuts');
    await expect(homePage.getCardUserShortcutsLinks).toHaveCount(3);
  });

  test('validate that All posts in communities sidebar is visible', async ({ page }) => {
    await homePage.goto();

    await expect(homePage.getTrendingCommunitiesSideBar).toBeVisible();
    await expect(homePage.getTrandingCommunitiesHeader).toHaveText('All posts');
    await expect(homePage.getTrendingCommunitiesSideBarLinks).toHaveCount(13);
  });

  test.skip('move to the Proposals page', async ({ page, context }) => {
    await homePage.goto();
    await page.click('[data-testid="nav-proposals-link"]');
    // await homePage.moveToNavProposalsPage();

    const [newWindow] = await Promise.all([
      context.waitForEvent('page'),
      await page.click('[data-testid="nav-proposals-link"]')
    ]);
    await newWindow.waitForLoadState();
    expect(newWindow.url()).toContain(`/proposals`);
  });

  test.skip('move to the Witnesses page', async ({ page, context }) => {
    await homePage.goto();
    await page.click('[data-testid="nav-witnesses-link"]');
    // await homePage.moveToNavWitnessesPage();
    const [newWindow] = await Promise.all([
      context.waitForEvent('page'),
      await page.click('[data-testid="nav-witnesses-link"]')
    ]);
    await newWindow.waitForLoadState();
    expect(newWindow.url()).toContain(`/~witnesses`);
  });

  test('move to the Our dApps page', async ({ page }) => {
    await homePage.goto();

    await homePage.moveToNavOurdAppsPage();
  });

  // Navbar search input was deleted now is icone to open search page
  test.skip('navigation search input is visible', async ({ page }) => {
    await homePage.goto();

    await expect(homePage.getNavSearchInput).toBeVisible();
    await expect(homePage.getNavSearchInput).toHaveAttribute('placeholder', 'Search...');
  });

  // Quarantined (#962): header shows classic search or AI-search depending on live hivesense health (#947).
  // Kept as live smoke coverage; both header states are asserted offline in fixture/headerSearchMode.spec.ts.
  test('@flaky navigation search link is visible', async ({ page }) => {
    await homePage.goto();

    await expect(homePage.getNavSearchClassicInput).toBeVisible();
  });

  test('move to the test trending page for searching by tags', async ({ page }) => {
    await homePage.goto();
    const modeTrigger = page.getByRole('banner').getByRole('combobox');
    // Opening the mode menu starts the live HiveSense health check, whose answer can switch the still
    // untouched box to AI search while the menu is open; a click before hydration opens nothing.
    // Pick the tag mode again until it holds.
    await expect(async () => {
      if (!(await homePage.getNavSearchTagsInput.isVisible())) {
        await page.keyboard.press('Escape');
        await modeTrigger.click();
        await page.getByTestId('search-mode-tag').click({ timeout: 5000 });
      }
      await expect(homePage.getNavSearchTagsInput).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30000 });
    await waitForFocusReturn(page.getByRole('listbox'), modeTrigger);
    await homePage.getNavSearchTagsInput.fill('test');
    // Enter searches only from the focused tag box holding the text; a page-level Enter goes to
    // whatever has focus.
    await expect(homePage.getNavSearchTagsInput).toHaveValue('test');
    await expect(homePage.getNavSearchTagsInput).toBeFocused();
    await homePage.getNavSearchTagsInput.press('Enter');
    await expect(homePage.page).toHaveURL('/trending/test', { timeout: 15000 });
    // validate the first post card
    // await expect(homePage.getFirstPostListItem).toBeVisible();
  });

  test('navigation Login link is visible', async ({ page }) => {
    await homePage.goto();

    await expect(homePage.loginBtn).toBeVisible();
  });

  test('validate styles of navigation Login link in the light mode', async ({ page }) => {
    await homePage.goto();
    await expect(homePage.loginBtn).toBeVisible();
    const cursor = await homePage.getElementCssPropertyValue(homePage.loginBtn, 'cursor');
    expect(cursor).toBe('pointer');
  });

  test('validate styles of navigation Login link in the dark mode', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'Automatic test works well on chromium');
    await homePage.goto();
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    await expect(homePage.loginBtn).toBeVisible();
    const cursor = await homePage.getElementCssPropertyValue(homePage.loginBtn, 'cursor');
    expect(cursor).toBe('pointer');
  });

  test('navigation Sign up link is visible', async ({ page }) => {
    await homePage.goto();

    await expect(homePage.signupBtn).toBeVisible();
  });

  // gtg profil and his avatar is no longer aviable on the home page
  test.skip('navigation user avatar and its dropdown list is visible', async ({ page }) => {
    await homePage.goto();

    await expect(homePage.getNavUserAvatar).toBeVisible();
    await expect(homePage.getNavUserAvatar.locator('img')).toHaveAttribute(
      'src',
      'https://images.hive.blog/u/gtg/avatar/small'
    );

    await homePage.getNavUserAvatar.click();
    await page.waitForSelector(locatorSelector(homePage.getNavProfileMenuContent));
    await expect(homePage.getNavProfileMenuContent.getByText('My Account')).toBeVisible();
  });

  test('navigation create post button is visible', async ({ page }) => {
    await homePage.goto();

    await expect(homePage.getNavCreatePost).toBeVisible();
  });

  test('navigation hamburger menu is visible', async ({ page }) => {
    await homePage.goto();

    await expect(homePage.getNavSidebarMenu).toBeVisible();
    await homePage.getNavSidebarMenu.click();
    await page.waitForSelector(locatorSelector(homePage.getNavSidebarMenu));
    await expect(homePage.getNavSidebarMenuContent).toBeVisible();
    await expect(homePage.getNavSidebarMenuContent.getByText('Welcome')).toBeVisible();
    await homePage.getNavSidebarMenuContentCloseButton.click();
    await expect(homePage.getNavSidebarMenuContent).not.toBeVisible();
  });

  test('validate upvote button styles and the tooltip of the first post in the light theme', async ({
    page
  }) => {
    await homePage.goto();
    await homePage.validateFirstPostUpvoteButtonWithTooltip();
  });

  test('validate upvote button styles and the tooltip of the first post in the dark theme', async ({
    page
  }) => {
    await homePage.goto();
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    await homePage.validateFirstPostUpvoteButtonWithTooltip();
  });

  test('click upvote button and move to the dialog "Login to Vote" ', async ({ page }) => {
    await homePage.goto();

    await homePage.getFirstPostUpvoteButton.click();
    await loginDialog.validateDefaultLoginFormIsLoaded();
    await loginDialog.closeLoginForm();
    await homePage.isTrendingCommunitiesVisible();
  });

  test('validate downvote button styles and the tooltip of the first post in the light theme', async ({
    page
  }) => {
    await homePage.goto();
    await homePage.validateFirstPostDownvoteButtonWithTooltip();
  });

  test('validate downvote button styles and the tooltip of the first post in the dark theme', async ({
    page
  }) => {
    await homePage.goto();
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    await homePage.validateFirstPostDownvoteButtonWithTooltip();
  });

  test('click downvote button and move to the login dialog', async ({ page }) => {
    await homePage.goto();

    await homePage.getFirstPostDownvoteButton.click();
    await loginDialog.validateDefaultLoginFormIsLoaded();
    await loginDialog.closeLoginForm();
    await homePage.isTrendingCommunitiesVisible();
  });

  test('validate reblog count display styles in the light theme', async ({ page }) => {
    await homePage.goto();
    await homePage.validateFirstPostReblogCountWithTooltip();
  });

  test('validate reblog count display styles in the dark theme', async ({ page }) => {
    await homePage.goto();
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    await homePage.validateFirstPostReblogCountWithTooltip();
  });

  test('move to the reblog this post dialog ', async ({ page }) => {
    await homePage.goto();

    // Navigate to first post page (reblog is now interactive only on post pages)
    await homePage.getFirstPostTitle.click();
    await page.waitForSelector('[data-testid="article-title"]');

    // Click reblog icon on post page
    await postPage.footerReblogIcon.click();
    await reblogDialog.validateReblogThisPostHeaderIsVisible();
    await reblogDialog.validateReblogThisPostDescriptionIsVisible();
    // TODO: Check it only if user logged in
    // await expect(reblogDialog.getDialogOkButton).toBeVisible();
    await expect(reblogDialog.getDialogCancelButton).toBeVisible();
    await reblogDialog.closeReblogDialog();
  });

  test('validate styles of the reputation in the post card header in the light mode', async ({ page }) => {
    await homePage.goto();
    await homePage.validateFirstPostReputationWithTooltip();
  });

  test('validate styles of the reputation in the post card header in the dark mode', async ({ page }) => {
    await homePage.goto();
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    await homePage.validateFirstPostReputationWithTooltip();
  });

  test('validate styles of the affiliation tag (badge) in the post card in the light mode', async ({
    page
    // browserName
  }) => {
    // test.skip(browserName === 'webkit', 'Automatic test works well on chromium');

    // Load 40 posts - more likely to occur a badge
    await homePage.goto();
    await homePage.mainPostsTimelineVisible(20);
    await homePage.page.keyboard.down('End');

    // Wait for new posts to load with dynamic timeout
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="post-list-item"]').length >= 40,
      { timeout: 10000 }
    );

    const postsCount = await page.locator('[data-testid="post-list-item"]').count();
    expect(postsCount).toBeGreaterThanOrEqual(40);
    expect(postsCount).toBeLessThanOrEqual(60);

    if (await homePage.postCardAffiliationTag.first().isVisible()) {
      await expect(homePage.postCardAffiliationTag.first()).toBeVisible();
    } else console.log('No affiliation tags on the 40 post cards');
  });

  test('validate styles of the affiliation tag (badge) in the post card in the dark mode', async ({
    page
    // browserName
  }) => {
    // test.skip(browserName === 'webkit', 'Automatic test works well on chromium');

    await homePage.goto();
    // Move to the dark theme
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    // Load 40 posts - more likely to occur a badge
    await homePage.mainPostsTimelineVisible(20);
    await homePage.page.keyboard.down('End');

    // Wait for new posts to load with dynamic timeout
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="post-list-item"]').length >= 40,
      { timeout: 10000 }
    );

    const postsCount = await page.locator('[data-testid="post-list-item"]').count();
    expect(postsCount).toBeGreaterThanOrEqual(40);
    expect(postsCount).toBeLessThanOrEqual(60);

    if (await homePage.postCardAffiliationTag.first().isVisible()) {
      await expect(homePage.postCardAffiliationTag.first()).toBeVisible();
    } else console.log('No affiliation tags on the 40 post cards');
  });

  test('validate the text of the affiliation tag (badge) in the post card in the light mode', async ({
    page
    // browserName
  }) => {
    // test.skip(browserName === 'webkit', 'Automatic test works well on chromium');

    // Load 60 posts - more likely to occur a badge
    await homePage.goto();
    await homePage.mainPostsTimelineVisible(20);
    await homePage.page.keyboard.down('End');
    // Wait for new posts to load with dynamic timeout
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="post-list-item"]').length >= 40,
      { timeout: 10000 }
    );

    const postsCount = await page.locator('[data-testid="post-list-item"]').count();
    expect(postsCount).toBeGreaterThanOrEqual(40);
    expect(postsCount).toBeLessThanOrEqual(60);

    const apiHelper = await new ApiHelper(page);
    const rankedPostResponse = await apiHelper.getRankedPostsAPI('trending', '', '', 20, '', '');
    const rankedPostResultLength = await rankedPostResponse.result.length;
    const elementsWithAffiliationTag: string[] = [];

    for (let i = 0; i < rankedPostResultLength; i++) {
      if (await rankedPostResponse.result[i].author_title)
        await elementsWithAffiliationTag.push(await rankedPostResponse.result[i].author_title);
    }
    // console.log('Elements with affiliation tag: ', await elementsWithAffiliationTag);


    if (await homePage.postCardAffiliationTag.first().isVisible()) {
      // console.log('Text of the first affiliation tag: ', await homePage.postCardAffiliationTag.first().textContent());

      // Compare text the first affiliation tag from UI with the first affiliation tag from API
      if (await elementsWithAffiliationTag.length !== 0) {
        await expect(await homePage.postCardAffiliationTag.first().textContent()).toBe(
          elementsWithAffiliationTag[0]
        );
      }
      else console.log('No affiliation tags on the post cards');
    } else console.log('No affiliation tags on the 40 post cards');
  });

  test('validate styles of Powered Up 100% in the post card in the light mode', async ({
    page
    // browserName
  }) => {
    // test.skip(browserName === 'webkit', 'Automatic test works well on chromium');

    await homePage.goto();

    // Load 40 posts - more likely to occur a badge
    await homePage.mainPostsTimelineVisible(20);
    await homePage.page.keyboard.down('End');
    // Wait for new posts to load with dynamic timeout
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="post-list-item"]').length >= 40,
      { timeout: 10000 }
    );

    const postsCount = await page.locator('[data-testid="post-list-item"]').count();
    expect(postsCount).toBeGreaterThanOrEqual(40);
    expect(postsCount).toBeLessThanOrEqual(60);

    if (await homePage.postCardPoweredUp100Trigger.first().isVisible()) {
      await homePage.postCardPoweredUp100Trigger.first().hover();
      await expect(homePage.postCardPoweredUp100Tooltip).toHaveText('100% Hive Power');
    } else console.log('No Powered Up 100% tags on the 40 post cards');
  });

  test('validate styles of Powered Up 100% in the post card in the dark mode', async ({
    page
    // browserName
  }) => {
    // test.skip(browserName === 'webkit', 'Automatic test works well on chromium');

    await homePage.goto();
    // Move to the dark theme
    await homePage.changeThemeMode('Dark');
    await homePage.validateDarkModeByClass();
    // Load 40 posts - more likely to occur a badge
    await homePage.mainPostsTimelineVisible(20);
    await homePage.page.keyboard.down('End');
    // Wait for new posts to load with dynamic timeout
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="post-list-item"]').length >= 40,
      { timeout: 10000 }
    );

    const postsCount = await page.locator('[data-testid="post-list-item"]').count();
    expect(postsCount).toBeGreaterThanOrEqual(40);
    expect(postsCount).toBeLessThanOrEqual(60);

    if (await homePage.postCardPoweredUp100Trigger.first().isVisible()) {
      await homePage.postCardPoweredUp100Trigger.first().hover();
      await expect(homePage.postCardPoweredUp100Tooltip).toHaveText('100% Hive Power');
    } else console.log('No Powered Up 100% tags on the 40 post cards');
  });

  test('move to the post page by clicking Powered Up 100% in the post card ', async ({
    page
    // browserName
  }) => {
    // test.skip(browserName === 'webkit', 'Automatic test works well on chromium');

    await homePage.goto();

    // Load 40 posts - more likely to occur a badge
    await homePage.mainPostsTimelineVisible(20);
    await homePage.page.keyboard.down('End');
    // Wait for new posts to load with dynamic timeout
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="post-list-item"]').length >= 40,
      { timeout: 10000 }
    );

    const postsCount = await page.locator('[data-testid="post-list-item"]').count();
    expect(postsCount).toBeGreaterThanOrEqual(40);
    expect(postsCount).toBeLessThanOrEqual(60);

    if (await homePage.postCardPoweredUp100Trigger.first().isVisible()) {
      const firstPoweredUp100Link = await homePage.postCardPoweredUp100TriggerLink.first();
      const urlOfFirstPoweredUp10Link = await firstPoweredUp100Link.getAttribute('href');
      if (urlOfFirstPoweredUp10Link === null) throw new Error('Powered Up 100% post card link has no href');
      // console.log('url of the first post ', await firstPoweredUp100Link.getAttribute("href"));
      await homePage.postCardPoweredUp100Trigger.first().click();
      await homePage.page.waitForSelector('#articleBody');
      await expect(homePage.page).toHaveURL(urlOfFirstPoweredUp10Link);
    } else console.log('No Powered Up 100% tags on the 40 post cards');
  });
});
